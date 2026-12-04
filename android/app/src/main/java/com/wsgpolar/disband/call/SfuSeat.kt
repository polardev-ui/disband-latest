package com.wsgpolar.disband.call

import com.wsgpolar.disband.core.ApiHttp
import com.wsgpolar.disband.core.AppConfig
import com.wsgpolar.disband.core.DisbandSupabase
import io.github.jan.supabase.auth.auth
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** What someone can send through the voice server. Same names as the web. */
enum class SfuTrackName(val wire: String, val lane: MeshLane) {
    Audio("audio", MeshLane.Audio),
    Camera("camera", MeshLane.Camera),
    Screen("screen", MeshLane.Screen),
    ScreenAudio("screenaudio", MeshLane.ScreenAudio);

    companion object {
        fun of(wire: String?): SfuTrackName? = entries.firstOrNull { it.wire == wire }
    }
}

/** Someone else on the voice server, and what they're sending. */
data class SfuRemote(val userId: String, val sessionId: String, val tracks: List<String>)

/**
 * This phone's seat on the voice server (Cloudflare Realtime); the port of
 * the web's `src/lib/voice-sfu.ts` and iOS `SfuSeat`.
 *
 * One connection carries the whole room: our mic goes up once and everyone
 * else comes down the same link. Joining used to mean building a separate
 * connection to each person, so people became audible one at a time.
 *
 * Every change is an SDP exchange through `/api/voice/sfu`, and two must never
 * overlap, so they run one at a time. Call only from the main thread.
 */
class SfuSeat(
    private val channelId: String,
    private val factory: PeerConnectionFactory,
    private val scope: CoroutineScope,
) {
    var onTrack: (String, SfuTrackName, MediaStreamTrack) -> Unit = { _, _, _ -> }
    var onTrackGone: (String, SfuTrackName) -> Unit = { _, _ -> }
    var onState: (PeerConnection.PeerConnectionState) -> Unit = {}

    private data class Pull(val userId: String, val sessionId: String, val name: SfuTrackName)

    private val exchange = Mutex()
    private var pc: PeerConnection? = null
    private val senders = mutableMapOf<SfuTrackName, RtpTransceiver>()
    private val sending = mutableSetOf<SfuTrackName>()
    /** What we receive, and the mid the server put it on. */
    private val pulled = mutableMapOf<Pull, String>()
    private var lastRemotes = emptyList<SfuRemote>()
    private var retry: Job? = null
    private var retryDelay = 1_500L
    private var closed = false

    val isSendingMic: Boolean get() = SfuTrackName.Audio in sending
    val isConnected: Boolean
        get() = runCatching { pc?.connectionState() == PeerConnection.PeerConnectionState.CONNECTED }.getOrDefault(false)

    private val observer = object : PeerConnection.Observer {
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
            scope.launch { if (!closed) onState(state) }
        }
        override fun onIceCandidate(candidate: IceCandidate) {}
        override fun onSignalingChange(state: PeerConnection.SignalingState) {}
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {}
        override fun onIceCandidatesRemoved(candidates: Array<IceCandidate>) {}
        override fun onAddStream(stream: MediaStream) {}
        override fun onRemoveStream(stream: MediaStream) {}
        override fun onDataChannel(channel: DataChannel) {}
        override fun onRenegotiationNeeded() {}
    }

    /** Open the session and start sending the microphone. */
    suspend fun start(mic: AudioTrack, iceServers: List<PeerConnection.IceServer>) = exchange.withLock {
        api(Request("session", channelId))
        check(!closed)
        val config = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
        }
        pc = factory.createPeerConnection(config, observer) ?: error("Couldn't open the voice connection")
        push(SfuTrackName.Audio, mic)
    }

    /** Send, swap or stop one of our tracks. Returns what we send now. */
    suspend fun setTrack(name: SfuTrackName, track: MediaStreamTrack?): List<String> = exchange.withLock {
        val existing = senders[name]
        if (existing != null) {
            // It stays published; an empty sender goes quiet, and others stop
            // pulling it once it leaves our `sfu_tracks`.
            existing.sender.setTrack(track, false)
            if (track == null) sending -= name else sending += name
        } else if (track != null) {
            push(name, track)
        }
        SfuTrackName.entries.filter { it in sending }.map { it.wire }
    }

    /** Let go of a track at once, before it is disposed of. */
    fun silence(name: SfuTrackName) {
        runCatching { senders[name]?.sender?.setTrack(null, false) }
        sending -= name
    }

    /** Receive exactly what the room is sending, and let go of what stopped. */
    suspend fun sync(remotes: List<SfuRemote>) {
        lastRemotes = remotes
        exchange.withLock {
            if (pc == null || closed) return
            val want = remotes.flatMap { r ->
                r.tracks.mapNotNull { t -> SfuTrackName.of(t)?.let { Pull(r.userId, r.sessionId, it) } }
            }.toSet()
            val gone = pulled.filterKeys { it !in want }
            if (gone.isNotEmpty()) stopPulling(gone)
            val fresh = want.filter { it !in pulled }
            if (fresh.isEmpty()) return
            try {
                pull(fresh)
            } catch (e: Exception) {
                // One that failed half way must not stay marked as received.
                for (item in fresh) if (pulled.remove(item) != null) onTrackGone(item.userId, item.name)
                retrySoon()
                throw e
            }
        }
    }

    fun close() {
        closed = true
        retry?.cancel()
        pulled.clear()
        senders.clear()
        sending.clear()
        val old = pc
        pc = null
        runCatching { old?.dispose() }
    }

    /** Our mic's level and everyone else's (0..1), from one stats read. */
    suspend fun audioLevels(): Pair<Double, Map<String, Double>> {
        val pc = pc ?: return 0.0 to emptyMap()
        val micMids = pulled.entries.filter { it.key.name == SfuTrackName.Audio }.associate { it.value to it.key.userId }
        return suspendCancellableCoroutine { cont ->
            pc.getStats { report ->
                var mine = 0.0
                val others = mutableMapOf<String, Double>()
                for (stat in report.statsMap.values) {
                    if (stat.members["kind"] != "audio") continue
                    val level = (stat.members["audioLevel"] as? Number)?.toDouble() ?: continue
                    if (stat.type == "media-source") mine = maxOf(mine, level)
                    else if (stat.type == "inbound-rtp") {
                        micMids[stat.members["mid"] as? String]?.let { others[it] = maxOf(others[it] ?: 0.0, level) }
                    }
                }
                if (cont.isActive) cont.resume(mine to others)
            }
        }
    }

    // MARK: - Exchanges (only ever called holding the lock)

    private suspend fun push(name: SfuTrackName, track: MediaStreamTrack) {
        val pc = pc ?: return
        val transceiver = pc.addTransceiver(
            track, RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY))
        if (track.kind() == MediaStreamTrack.VIDEO_TRACK_KIND) preferVp8(transceiver)
        senders[name] = transceiver
        val offer = create(pc, offer = true)
        apply(pc, offer, local = true)
        val reply = api(Request("push", channelId,
            offer = CallSdp("offer", pc.localDescription?.description ?: offer.description),
            tracks = listOf(Track(mid = transceiver.mid, trackName = name.wire))))
        reply.sessionDescription?.let { apply(pc, it.rtc(), local = false) }
        sending += name
    }

    private suspend fun pull(fresh: List<Pull>) {
        val pc = pc ?: return
        val reply = api(Request("pull", channelId, tracks = fresh.map { Track(trackName = it.name.wire, userId = it.userId) }))
        val arrived = mutableListOf<Pair<Pull, String>>()
        var failed = false
        for (track in reply.tracks.orEmpty()) {
            val item = fresh.firstOrNull { it.sessionId == track.sessionId && it.name.wire == track.trackName } ?: continue
            // Its owner hasn't finished publishing yet: ask again shortly.
            if (track.errorCode != null || track.mid == null) { failed = true; continue }
            pulled[item] = track.mid
            arrived += item to track.mid
        }
        if (reply.requiresImmediateRenegotiation == true && reply.sessionDescription != null) {
            apply(pc, reply.sessionDescription.rtc(), local = false)
            val answer = create(pc, offer = false)
            apply(pc, answer, local = true)
            api(Request("renegotiate", channelId,
                answer = CallSdp("answer", pc.localDescription?.description ?: answer.description)))
        }
        // Handed over from here rather than the observer, so a track can't
        // arrive before we know whose it is.
        for ((item, mid) in arrived) {
            pc.transceivers.firstOrNull { it.mid == mid }?.receiver?.track()?.let { onTrack(item.userId, item.name, it) }
        }
        if (failed) retrySoon() else retryDelay = 1_500L
    }

    private suspend fun stopPulling(gone: Map<Pull, String>) {
        val pc = pc ?: return
        for ((item, mid) in gone) {
            pulled.remove(item)
            onTrackGone(item.userId, item.name)
            runCatching { pc.transceivers.firstOrNull { it.mid == mid }?.stop() }
        }
        try {
            val offer = create(pc, offer = true)
            apply(pc, offer, local = true)
            val reply = api(Request("close", channelId,
                offer = CallSdp("offer", pc.localDescription?.description ?: offer.description), mids = gone.values.toList()))
            reply.sessionDescription?.let { apply(pc, it.rtc(), local = false) }
        } catch (_: Exception) {
            // They left and their session went with them: nothing to undo.
            if (!closed && pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
                runCatching { apply(pc, SessionDescription(SessionDescription.Type.ROLLBACK, ""), local = true) }
            }
        }
    }

    /** Backs off while it keeps failing, so someone who left isn't asked for over and over. */
    private fun retrySoon() {
        if (retry?.isActive == true || closed) return
        val wait = retryDelay
        retryDelay = (wait * 2).coerceAtMost(20_000L)
        retry = scope.launch {
            delay(wait)
            retry = null
            runCatching { sync(lastRemotes) }
        }
    }

    /** One stream serves the whole room, and every device can decode VP8. */
    private fun preferVp8(transceiver: RtpTransceiver) {
        runCatching {
            val codecs = factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs
            val (vp8, others) = codecs.partition { it.name.equals("VP8", ignoreCase = true) }
            if (vp8.isNotEmpty()) transceiver.setCodecPreferences(vp8 + others)
        }
    }

    // MARK: - Plumbing

    @Serializable
    private data class Track(val mid: String? = null, val trackName: String, val userId: String? = null)

    @Serializable
    private data class Request(
        val action: String,
        val channelId: String,
        val offer: CallSdp? = null,
        val answer: CallSdp? = null,
        val tracks: List<Track>? = null,
        val mids: List<String>? = null,
    )

    @Serializable
    private data class ReplyTrack(
        val mid: String? = null,
        val trackName: String? = null,
        val sessionId: String? = null,
        val errorCode: String? = null,
    )

    @Serializable
    private data class Reply(
        val error: String? = null,
        val errorDescription: String? = null,
        val sessionDescription: CallSdp? = null,
        val requiresImmediateRenegotiation: Boolean? = null,
        val tracks: List<ReplyTrack>? = null,
    )

    private fun CallSdp.rtc() = SessionDescription(
        if (type == "offer") SessionDescription.Type.OFFER else SessionDescription.Type.ANSWER, sdp)

    private suspend fun api(request: Request): Reply {
        val token = DisbandSupabase.client.auth.currentSessionOrNull()?.accessToken ?: error("Signed out")
        val (ok, text) = withTimeoutOrNull(10_000) {
            val response = ApiHttp.client.post(ENDPOINT) {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(ApiHttp.json.encodeToString(Request.serializer(), request))
            }
            response.status.isSuccess() to response.bodyAsText()
        } ?: error("Voice server took too long")
        val reply = runCatching { ApiHttp.json.decodeFromString(Reply.serializer(), text) }.getOrNull()
        if (!ok || reply == null) error(reply?.error ?: reply?.errorDescription ?: "Voice server error")
        return reply
    }

    private suspend fun create(pc: PeerConnection, offer: Boolean): SessionDescription = suspendCancellableCoroutine { cont ->
        val done = observer(cont)
        if (offer) pc.createOffer(done, MediaConstraints()) else pc.createAnswer(done, MediaConstraints())
    }

    private suspend fun apply(pc: PeerConnection, description: SessionDescription, local: Boolean) {
        check(!closed)
        suspendCancellableCoroutine<Unit> { cont ->
            if (local) pc.setLocalDescription(observer(cont), description) else pc.setRemoteDescription(observer(cont), description)
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun <T> observer(cont: kotlinx.coroutines.CancellableContinuation<T>) = object : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) { if (cont.isActive) cont.resume(description as T) }
        override fun onSetSuccess() { if (cont.isActive) cont.resume(Unit as T) }
        override fun onCreateFailure(error: String) { if (cont.isActive) cont.resumeWithException(RuntimeException(error)) }
        override fun onSetFailure(error: String) { if (cont.isActive) cont.resumeWithException(RuntimeException(error)) }
    }

    companion object {
        private const val ENDPOINT = "${AppConfig.WEB_APP_URL}/api/voice/sfu"
        private var enabled: Boolean? = null

        @Serializable
        private data class Availability(val enabled: Boolean = false)

        /** Whether the server has the voice relay set up. Asked once per launch. */
        suspend fun available(): Boolean {
            enabled?.let { return it }
            val answer = withTimeoutOrNull(4_000) {
                runCatching {
                    val response = ApiHttp.client.get(ENDPOINT)
                    if (response.status.isSuccess()) {
                        ApiHttp.json.decodeFromString(Availability.serializer(), response.bodyAsText()).enabled
                    } else null
                }.getOrNull()
            }
            if (answer != null) enabled = answer
            return answer == true
        }
    }
}
