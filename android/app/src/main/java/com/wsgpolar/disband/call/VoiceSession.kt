package com.wsgpolar.disband.call

import kotlinx.coroutines.sync.withLock
import android.content.Context
import android.media.AudioManager
import com.wsgpolar.disband.core.ApiHttp
import com.wsgpolar.disband.core.AppConfig
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import com.wsgpolar.disband.core.DisbandSupabase
import com.wsgpolar.disband.core.leave
import com.wsgpolar.disband.data.Database
import com.wsgpolar.disband.data.Profile
import com.wsgpolar.disband.data.RealtimeService
import com.wsgpolar.disband.data.TurnService
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.broadcast
import io.github.jan.supabase.realtime.broadcastFlow
import io.github.jan.supabase.realtime.channel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.MediaStreamTrack
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * Sharing this phone's screen. Off until Play Console has the
 * media-projection foreground-service declaration: turning it on also needs
 * FOREGROUND_SERVICE_MEDIA_PROJECTION and the mediaProjection service type
 * back in AndroidManifest.xml. Watching other people's shares still works.
 */
const val SCREEN_SHARE_ENABLED = false

/** The voice channel this device is in. */
data class VoiceRoom(
    /** The voice channel id, or the group chat id for a group call. */
    val channelId: String,
    val name: String,
    val serverId: String,
    val serverName: String,
    val isGroup: Boolean = false,
    val iconUrl: String? = null,
) {
    /** Mirrors the web and iOS: `voice:<id>`/`signal` and `group-call:<id>`/`group-call`. */
    val signalTopic: String get() = if (isGroup) "group-call:$channelId" else "voice:$channelId"
    val signalEvent: String get() = if (isGroup) "group-call" else "signal"

    companion object {
        fun group(id: String, name: String, iconUrl: String?) =
            VoiceRoom(channelId = id, name = name, serverId = "", serverName = "Group call", isGroup = true, iconUrl = iconUrl)
    }
}

/** Someone started a call in one of your group chats (`ring` on `call-user:<me>`). */
data class GroupRing(
    val groupId: String,
    val groupName: String,
    val callerName: String,
    val fromId: String,
    /** The group's picture, looked up once the ring arrives. */
    val iconUrl: String? = null,
)

/** Someone in a voice channel, as `voice_presence_live` reports them. */
data class VoiceMember(
    val userId: String,
    val profile: Profile? = null,
    val muted: Boolean = false,
    val deafened: Boolean = false,
    /** Stage channels: on stage (heard), invited up, or asking to speak. */
    val stageSpeaker: Boolean = false,
    val stageInvited: Boolean = false,
    val handRaisedAt: String? = null,
    /** Oldest first is the room's order everywhere (see `VoiceSession.ordered`). */
    val joinedAt: String = "",
    /** "sfu" when they're on the voice server, with what they send through it. */
    val transport: String? = null,
    val sfuSessionId: String? = null,
    val sfuTracks: List<String> = emptyList(),
) {
    val name: String get() = profile?.name ?: "Someone"
    val handRaised: Boolean get() = handRaisedAt != null
}

/** A stage channel's own state (migration 0212). */
data class StageInfo(
    val topic: String? = null,
    val startedAt: String? = null,
    val requestsEnabled: Boolean = true,
    /** Owner, admins and anyone with Manage Channels run the stage. */
    val isModerator: Boolean = false,
) {
    val isLive: Boolean get() = startedAt != null
}

enum class VoicePhase { Idle, Connecting, Connected }

/**
 * One message on a voice channel's `voice:<id>` signalling topic (event
 * `signal`), wire-compatible with the web's `SignalPayload` and iOS
 * `MeshSignal`.
 */
@Serializable
data class MeshSignal(
    val type: String,
    val from: String,
    val to: String? = null,
    val sdp: CallSdp? = null,
    val candidate: CallIceCandidate? = null,
    /** Marks the native apps; the web ignores it. See [VoiceSession.handleOffer]. */
    val client: String? = null,
    // "ring" only (group calls).
    val groupId: String? = null,
    val groupName: String? = null,
    val callerName: String? = null,
    /** "screen" only: whether the sender is now sharing. */
    val sharing: Boolean? = null,
    /** "soundboard" only: the clip, from the space-sounds bucket. */
    val url: String? = null,
) {
    companion object {
        /** Shared with iOS so the two break an offer collision the same way. */
        const val NATIVE = "ios"
    }
}

@Serializable
private data class PresenceRow(
    @SerialName("channel_id") val channelId: String,
    @SerialName("user_id") val userId: String,
    val muted: Boolean? = null,
    val deafened: Boolean? = null,
    @SerialName("stage_speaker") val stageSpeaker: Boolean? = null,
    @SerialName("stage_invited") val stageInvited: Boolean? = null,
    @SerialName("stage_hand_raised_at") val handRaisedAt: String? = null,
    @SerialName("joined_at") val joinedAt: String? = null,
    val transport: String? = null,
    @SerialName("sfu_session_id") val sfuSessionId: String? = null,
    @SerialName("sfu_tracks") val sfuTracks: List<String>? = null,
) {
    fun member(profile: Profile?) = VoiceMember(
        userId = userId, profile = profile,
        muted = muted ?: false, deafened = deafened ?: false,
        stageSpeaker = stageSpeaker ?: false, stageInvited = stageInvited ?: false,
        handRaisedAt = handRaisedAt, joinedAt = joinedAt.orEmpty(),
        transport = transport, sfuSessionId = sfuSessionId, sfuTracks = sfuTracks.orEmpty(),
    )
}

@Serializable
private data class PresenceWrite(
    @SerialName("channel_id") val channelId: String,
    @SerialName("user_id") val userId: String,
    val muted: Boolean,
    val deafened: Boolean,
    /**
     * "sfu" or "mesh": how others reach this phone. Written on every join, or
     * a row left by another of your devices would say the wrong thing.
     */
    val transport: String,
    @SerialName("sfu_tracks") val sfuTracks: List<String>,
)

@Serializable
private data class GroupPresenceRow(
    @SerialName("group_id") val groupId: String,
    @SerialName("user_id") val userId: String,
)

@Serializable
private data class GroupPushRequest(
    val calleeId: String,
    val callId: String,
    val callerName: String,
    val groupId: String,
    val groupName: String,
)

@Serializable
private data class StageRow(
    @SerialName("is_stage") val isStage: Boolean? = null,
    @SerialName("stage_topic") val topic: String? = null,
    @SerialName("stage_started_at") val startedAt: String? = null,
    @SerialName("stage_requests_enabled") val requestsEnabled: Boolean? = null,
)

/**
 * Server voice channels on Android; the port of iOS `VoiceSession`.
 *
 * **Server voice goes through the voice server** ([SfuSeat]), like the web:
 * one connection carries the whole room, so everyone is audible as soon as
 * this phone connects. Direct connections (one per person, signalled over
 * Realtime) remain for group calls, for people on app versions without it,
 * and as the fallback if it can't be reached.
 *
 * **Who offers.** Whoever joins offers to everyone already there; people
 * already in the room answer. The web also offers to newcomers, so offers
 * cross; this device keeps its own and the browser rolls back. Two native
 * apps break the tie by user id.
 *
 * **Stages.** Everyone joins the audience, muted. Only speakers' audio is
 * played, and only speakers can open their mic.
 */
class VoiceSession(
    private val appContext: Context,
    private val turnService: TurnService,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val client get() = DisbandSupabase.client

    private val _room = MutableStateFlow<VoiceRoom?>(null)
    val room: StateFlow<VoiceRoom?> = _room.asStateFlow()
    private val _phase = MutableStateFlow(VoicePhase.Idle)
    val phase: StateFlow<VoicePhase> = _phase.asStateFlow()
    private val _members = MutableStateFlow<List<VoiceMember>>(emptyList())
    val members: StateFlow<List<VoiceMember>> = _members.asStateFlow()
    private val _speaking = MutableStateFlow<Set<String>>(emptySet())
    val speaking: StateFlow<Set<String>> = _speaking.asStateFlow()
    private val _connectedPeers = MutableStateFlow<Set<String>>(emptySet())
    val connectedPeers: StateFlow<Set<String>> = _connectedPeers.asStateFlow()
    private val _micMuted = MutableStateFlow(false)
    val micMuted: StateFlow<Boolean> = _micMuted.asStateFlow()
    private val _deafened = MutableStateFlow(false)
    val deafened: StateFlow<Boolean> = _deafened.asStateFlow()
    private val _speakerOn = MutableStateFlow(true)
    val speakerOn: StateFlow<Boolean> = _speakerOn.asStateFlow()
    private val _stage = MutableStateFlow<StageInfo?>(null)
    /** Set while the room is a stage channel. */
    val stage: StateFlow<StageInfo?> = _stage.asStateFlow()
    private val _connectedAt = MutableStateFlow<Long?>(null)
    val connectedAt: StateFlow<Long?> = _connectedAt.asStateFlow()
    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    private val _liveCameras = MutableStateFlow<Set<String>>(emptySet())
    /** Remote people whose camera is delivering frames right now. */
    val liveCameras: StateFlow<Set<String>> = _liveCameras.asStateFlow()
    private val _liveScreens = MutableStateFlow<Set<String>>(emptySet())
    /**
     * Remote people whose screen share is delivering frames right now. Frames,
     * not signals, decide: a share started after we connected arrives on the
     * already-negotiated screen lane (the web uses `replaceTrack`), so there is
     * no new track or renegotiation to wait for, only frames.
     */
    val liveScreens: StateFlow<Set<String>> = _liveScreens.asStateFlow()
    private val _localCamera = MutableStateFlow<VideoTrack?>(null)
    /** This device's own camera while it is on. */
    val localCamera: StateFlow<VideoTrack?> = _localCamera.asStateFlow()

    private val cameraTracks = mutableMapOf<String, VideoTrack>()
    private val screenTracks = mutableMapOf<String, VideoTrack>()
    private val screenAudio = mutableMapOf<String, AudioTrack>()
    private val frameWatchers = mutableMapOf<String, FrameWatcher>()
    private val _sharingScreen = MutableStateFlow(false)
    /** This phone is sharing its screen. */
    val sharingScreen: StateFlow<Boolean> = _sharingScreen.asStateFlow()
    private var screenCapturer: org.webrtc.ScreenCapturerAndroid? = null
    private var screenSource: VideoSource? = null
    private var screenHelper: SurfaceTextureHelper? = null
    private var screenTrackLocal: VideoTrack? = null
    private var cameraCapturer: CameraVideoCapturer? = null
    private var cameraSource: VideoSource? = null
    private var cameraHelper: SurfaceTextureHelper? = null

    fun cameraTrack(remoteId: String): VideoTrack? = cameraTracks[remoteId]
    fun screenTrack(remoteId: String): VideoTrack? = screenTracks[remoteId]

    private val _incomingRing = MutableStateFlow<GroupRing?>(null)
    /** A group call someone just started, shown as a banner until answered or dismissed. */
    val incomingRing: StateFlow<GroupRing?> = _incomingRing.asStateFlow()
    private val _ringing = MutableStateFlow<Set<String>>(emptySet())
    /** Members this device has rung for the group call it is in. */
    val ringing: StateFlow<Set<String>> = _ringing.asStateFlow()

    /** Set by the app so voice never fights a 1:1 call for the microphone. */
    var isDirectCallActive: () -> Boolean = { false }

    val isActive: Boolean get() = _phase.value != VoicePhase.Idle
    fun isIn(channelId: String): Boolean = isActive && _room.value?.channelId == channelId

    private var userId: String? = null
    private fun me(): VoiceMember? = _members.value.firstOrNull { it.userId == userId }
    /** On a stage, only speakers may talk. Elsewhere everyone can. */
    val canSpeak: Boolean get() = _stage.value == null || me()?.stageSpeaker == true
    private val transmitting: Boolean get() = !_micMuted.value && canSpeak

    private var factory: PeerConnectionFactory? = null
    private var audioModule: JavaAudioDeviceModule? = null
    private var audioTrack: AudioTrack? = null
    private var iceServers: List<PeerConnection.IceServer> = emptyList()
    /** Our seat on the voice server, when this room uses it. */
    private var sfu: SfuSeat? = null
    private var sfuWatch: Job? = null
    private val peers = mutableMapOf<String, MeshPeer>()
    private val remoteAudio = mutableMapOf<String, AudioTrack>()
    private val earlyCandidates = mutableMapOf<String, MutableList<IceCandidate>>()

    private var signalChannel: RealtimeChannel? = null
    private var presenceChannel: RealtimeChannel? = null
    private val loops = mutableListOf<Job>()
    private var savedAudioMode: Int? = null
    private var focusRequest: android.media.AudioFocusRequest? = null
    private val focusListener = AudioManager.OnAudioFocusChangeListener { }

    @Suppress("DEPRECATION")
    private fun requestAudioFocus(am: AudioManager) {
        runCatching {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                if (focusRequest == null) {
                    focusRequest = android.media.AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(
                            android.media.AudioAttributes.Builder()
                                .setUsage(android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build(),
                        )
                        .setOnAudioFocusChangeListener(focusListener)
                        .build()
                }
                am.requestAudioFocus(focusRequest!!)
            } else {
                am.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun abandonAudioFocus(am: AudioManager?) {
        runCatching {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                focusRequest?.let { am?.abandonAudioFocusRequest(it) }
                focusRequest = null
            } else {
                am?.abandonAudioFocus(focusListener)
            }
        }
    }

    fun clearError() { _error.value = null }

    // MARK: - Joining and leaving

    /**
     * Join and leave run one at a time. Unserialised, a Leave tapped while a
     * join was still connecting found nothing to clean up, and the join then
     * finished anyway: a ghost presence row and a live mic with no UI. A quick
     * leave-then-rejoin could also have its new row removed by the late DELETE.
     */
    private val transitions = kotlinx.coroutines.sync.Mutex()

    fun join(room: VoiceRoom) {
        scope.launch { transitions.withLock { joinNow(room) } }
    }

    private suspend fun joinNow(room: VoiceRoom) {
        val uid = DisbandSupabase.client.auth.currentUserOrNull()?.id ?: return
        if (isIn(room.channelId)) return
        if (isDirectCallActive()) {
            _error.value = "Finish your call before joining voice."
            return
        }
        if (isActive) leaveNow()

        userId = uid
        _error.value = null
        _room.value = room
        _phase.value = VoicePhase.Connecting
        _connectedPeers.value = emptySet()
        if (_incomingRing.value != null) clearRing()

        // A stage puts everyone in the audience, muted, until they're brought
        // up. Known before the mic exists so it never opens. Group calls have none.
        _stage.value = if (room.isGroup) null else fetchStage(room.channelId, uid)
        if (_stage.value != null) _micMuted.value = true

        startAudio()
        val factory = factory ?: return
        val mic = factory.createAudioTrack("mic-${uid.take(8)}", factory.createAudioSource(MediaConstraints()))
        mic.setEnabled(transmitting)
        audioTrack = mic
        iceServers = runCatching { turnService.iceServers() }.getOrElse { AppConfig.baseIceServers }

        val useSfu = !room.isGroup && SfuSeat.available()

        try {
            // Subscribe before announcing presence: existing members offer as
            // soon as they see the new row, and an offer sent before we are
            // listening is lost.
            subscribeSignals(room)
            if (room.isGroup) {
                client.from("group_call_presence").upsert(GroupPresenceRow(room.channelId, uid))
            } else {
                client.from("voice_presence").upsert(
                    PresenceWrite(room.channelId, uid, _micMuted.value, _deafened.value,
                        transport = if (useSfu) "sfu" else "mesh", sfuTracks = emptyList()),
                )
            }
        } catch (e: Exception) {
            // A full or locked channel refuses the presence row with its own
            // reason (0197); show that, as the web does.
            val server = (e as? RestException)?.let { it.error.takeIf { m -> m.isNotBlank() } ?: it.description }
                ?.takeIf { it.isNotBlank() }
            _error.value = server ?: "Couldn't join ${room.name}. Check your connection and try again."
            leaveNow()
            return
        }
        if (_room.value != room) return
        if (useSfu) openSfu(room)
        if (_room.value != room) return
        // The web re-reads the room on this instead of waiting for its feed.
        broadcast(MeshSignal(type = "hello", from = uid, client = MeshSignal.NATIVE))

        _phase.value = VoicePhase.Connected
        _connectedAt.value = System.currentTimeMillis()
        if (_stage.value == null) CallTones.playConnected()
        CallForegroundService.voiceHangup = { leave() }
        CallForegroundService.start(
            appContext, title = if (room.isGroup) "Group call connected" else "Voice connected",
            caller = room.name, incoming = false,
        )

        reloadMembers()
        for (member in _members.value) if (member.userId != uid && !viaSfu(member.userId)) offer(member.userId)
        startLoops(room)
    }

    fun leave() {
        scope.launch { transitions.withLock { leaveNow() } }
    }

    /** Start a group call and ring everyone in the group who isn't in it. */
    fun startGroupCall(groupId: String, name: String, iconUrl: String?, memberIds: List<String>, callerName: String) {
        scope.launch {
            transitions.withLock { joinNow(VoiceRoom.group(groupId, name, iconUrl)) }
            val uid = userId ?: return@launch
            if (!isIn(groupId)) return@launch
            val present = _members.value.map { it.userId }.toSet()
            val toRing = memberIds.filter { it != uid && it !in present }
            _ringing.value = toRing.toSet()
            for (memberId in toRing) {
                val ring = MeshSignal(type = "ring", from = uid, groupId = groupId, groupName = name, callerName = callerName)
                launch { sendRing(ring, memberId) }
                // Wakes members whose app is closed, exactly as the web does.
                launch { pushRing(memberId, groupId, name, callerName) }
            }
            launch {
                delay(30_000)
                _ringing.value = emptySet()
            }
        }
    }

    // MARK: - Rings

    /** A `group-call` broadcast on `call-user:<me>`; only `ring` matters here. */
    fun receiveRing(raw: JsonObject) {
        val signal = runCatching {
            DisbandSupabase.sessionJson.decodeFromJsonElement(MeshSignal.serializer(), raw)
        }.getOrNull() ?: return
        val groupId = signal.groupId ?: return
        if (signal.type != "ring" || signal.from == userId || isIn(groupId)) return
        val ring = GroupRing(groupId, signal.groupName ?: "Group call", signal.callerName ?: "Someone", signal.from)
        _incomingRing.value = ring
        // Rings like a call (tone and vibration), unless one is already going.
        if (!isActive && !isDirectCallActive()) {
            CallTones.startRingtone()
            CallHaptics.startRingVibration(appContext, scope)
        }
        scope.launch {
            val icon = runCatching {
                client.from("group_chats").select(io.github.jan.supabase.postgrest.query.Columns.raw("icon_url")) {
                    filter { eq("id", groupId) }
                    limit(1)
                }.decodeList<JsonObject>().firstOrNull()?.get("icon_url")
                    ?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { p -> p.isString }?.content }
            }.getOrNull()
            if (icon != null && _incomingRing.value?.groupId == groupId) {
                _incomingRing.value = _incomingRing.value?.copy(iconUrl = icon)
            }
        }
        scope.launch {
            delay(30_000)
            if (_incomingRing.value?.groupId == groupId && _incomingRing.value?.fromId == ring.fromId) clearRing()
        }
    }

    fun declineRing() = clearRing()

    private fun clearRing() {
        if (_incomingRing.value == null) return
        _incomingRing.value = null
        if (!isDirectCallActive()) CallTones.stop()
        CallHaptics.stopVibration()
    }

    private suspend fun sendRing(ring: MeshSignal, memberId: String) {
        runCatching {
            val channel = client.channel("call-user:$memberId") { broadcast { acknowledgeBroadcasts = false } }
            withTimeoutOrNull(6_000) { channel.subscribe(blockUntilSubscribed = true) }
            try {
                channel.broadcast("group-call", ring)
                delay(120)
            } finally {
                runCatching { channel.leave() }
            }
        }
    }

    private suspend fun pushRing(memberId: String, groupId: String, name: String, callerName: String) {
        val token = runCatching { client.auth.currentSessionOrNull()?.accessToken }.getOrNull() ?: return
        runCatching {
            ApiHttp.client.post("${AppConfig.SUPABASE_URL}/functions/v1/send-call-push") {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(
                    Json.encodeToString(
                        GroupPushRequest(memberId, groupId, callerName, groupId, name),
                    ),
                )
            }
        }
    }

    private suspend fun leaveNow() {
        val leavingRoom = _room.value ?: return
        val uid = userId
        val leavingSignal = signalChannel
        val leavingPresence = presenceChannel
        loops.forEach { it.cancel() }
        loops.clear()

        if (uid != null && leavingSignal != null) {
            broadcast(MeshSignal(type = "leave", from = uid, client = MeshSignal.NATIVE))
        }

        // The call ends here, on this phone, straight away; the network
        // clean-up afterwards can't hold it up.
        stopCamera()
        stopScreenShare(restoreService = false)
        for (id in (peers.keys + cameraTracks.keys + screenTracks.keys).toSet()) detachVideo(id)
        sfuWatch?.cancel()
        sfuWatch = null
        sfu?.close()
        sfu = null
        peers.values.forEach { it.close() }
        peers.clear()
        remoteAudio.clear()
        screenAudio.clear()
        frameWatchers.clear()
        cameraTracks.clear()
        screenTracks.clear()
        _liveCameras.value = emptySet()
        _liveScreens.value = emptySet()
        earlyCandidates.clear()
        signalChannel = null
        presenceChannel = null
        stopAudio()
        if (CallForegroundService.voiceHangup != null) {
            CallForegroundService.voiceHangup = null
            if (!isDirectCallActive()) CallForegroundService.stop(appContext)
        }

        _room.value = null
        _phase.value = VoicePhase.Idle
        _members.value = emptyList()
        _speaking.value = emptySet()
        _connectedPeers.value = emptySet()
        _connectedAt.value = null
        _stage.value = null
        _ringing.value = emptySet()

        // Then tell everyone. Waited on (briefly) so a quick rejoin of the
        // same room can't have its new row deleted by this one.
        if (uid != null) {
            withTimeoutOrNull(4_000) {
                runCatching {
                    if (leavingRoom.isGroup) {
                        client.from("group_call_presence").delete {
                            filter {
                                eq("group_id", leavingRoom.channelId)
                                eq("user_id", uid)
                            }
                        }
                    } else {
                        client.from("voice_presence").delete {
                            filter {
                                eq("channel_id", leavingRoom.channelId)
                                eq("user_id", uid)
                            }
                        }
                    }
                }
            }
        }
        scope.launch {
            leavingSignal?.let { runCatching { it.leave() } }
            leavingPresence?.let { runCatching { it.leave() } }
        }
    }

    // MARK: - Controls

    fun toggleMute() {
        // The audience can't unmute; they raise a hand instead.
        if (_micMuted.value && !canSpeak) return
        _micMuted.value = !_micMuted.value
        // Unmuting while deafened would transmit into a call you can't hear.
        if (!_micMuted.value && _deafened.value) {
            _deafened.value = false
            applyRemoteAudio()
        }
        audioTrack?.setEnabled(transmitting)
        scope.launch { syncMuteState() }
    }

    fun toggleDeafen() {
        _deafened.value = !_deafened.value
        if (_deafened.value) {
            _micMuted.value = true
            audioTrack?.setEnabled(false)
        }
        applyRemoteAudio()
        scope.launch { syncMuteState() }
    }

    fun toggleSpeaker() {
        _speakerOn.value = !_speakerOn.value
        routeAudio()
    }

    // MARK: - Audio

    private fun startAudio() {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(appContext)
                .setEnableInternalTracer(false)
                .createInitializationOptions(),
        )
        val module = JavaAudioDeviceModule.builder(appContext)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule()
        audioModule = module
        // Video codecs too: without them the camera and screen lanes are
        // negotiated with nothing to decode, and shares never show.
        val egl = VideoEgl.base.eglBaseContext
        factory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(module)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl))
            .createPeerConnectionFactory()
        val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (am != null && savedAudioMode == null) {
            // A 1:1 call may already have switched to communication mode;
            // "restoring" that on leave would leave the phone stuck in it.
            savedAudioMode = am.mode.takeIf { it != AudioManager.MODE_IN_COMMUNICATION } ?: AudioManager.MODE_NORMAL
            runCatching { am.mode = AudioManager.MODE_IN_COMMUNICATION }
        }
        if (am != null) requestAudioFocus(am)
        routeAudio()
    }

    private fun routeAudio() {
        val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        @Suppress("DEPRECATION")
        runCatching { am.isSpeakerphoneOn = _speakerOn.value }
    }

    private fun stopAudio() {
        runCatching { audioTrack?.dispose() }
        audioTrack = null
        runCatching { factory?.dispose() }
        factory = null
        runCatching { audioModule?.release() }
        audioModule = null
        val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        abandonAudioFocus(am)
        savedAudioMode?.let { mode ->
            if (!isDirectCallActive()) {
                @Suppress("DEPRECATION")
                runCatching { am?.isSpeakerphoneOn = false }
                runCatching { am?.mode = mode }
            }
        }
        savedAudioMode = null
    }

    /** On a stage only speakers are played; the audience stays silent here. */
    private fun heard(remoteId: String): Boolean =
        _stage.value == null || _members.value.firstOrNull { it.userId == remoteId }?.stageSpeaker == true

    private fun applyRemoteAudio() {
        for ((remoteId, track) in remoteAudio) runCatching { track.setEnabled(!_deafened.value && heard(remoteId)) }
        for ((remoteId, track) in screenAudio) runCatching { track.setEnabled(!_deafened.value && heard(remoteId)) }
    }

    // MARK: - Signalling

    private suspend fun subscribeSignals(room: VoiceRoom) {
        val channel = client.channel(room.signalTopic) { broadcast { acknowledgeBroadcasts = false } }
        // Decoded one by one, so a payload this app doesn't understand (the
        // web also sends soundboard and screen signals) can't end the stream.
        val signals = channel.broadcastFlow<JsonObject>(room.signalEvent)
        loops += scope.launch {
            signals.collect { raw ->
                val signal = runCatching {
                    DisbandSupabase.sessionJson.decodeFromJsonElement(MeshSignal.serializer(), raw)
                }.getOrNull() ?: return@collect
                handle(signal)
            }
        }
        withTimeoutOrNull(8_000) { channel.subscribe(blockUntilSubscribed = true) }
            ?: throw IllegalStateException("Voice signalling didn't connect")
        signalChannel = channel
    }

    private fun broadcast(signal: MeshSignal) {
        val channel = signalChannel ?: return
        val event = _room.value?.signalEvent ?: "signal"
        scope.launch {
            if (runCatching { channel.broadcast(event, signal) }.isFailure) {
                delay(400)
                runCatching { channel.broadcast(event, signal) }
            }
        }
    }

    private suspend fun handle(signal: MeshSignal) {
        val uid = userId ?: return
        if (!isActive || signal.from == uid) return
        if (signal.to != null && signal.to != uid) return
        if (signal.client == MeshSignal.NATIVE) peers[signal.from]?.remoteIsNative = true

        when (signal.type) {
            // Both on the voice server: no direct connection is needed.
            "offer" -> signal.sdp?.takeUnless { viaSfu(signal.from) }?.let { handleOffer(signal.from, it, signal.client == MeshSignal.NATIVE) }
            "answer" -> {
                val sdp = signal.sdp ?: return
                val peer = peers[signal.from] ?: return
                if (peer.signalingState != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) return
                runCatching { peer.acceptAnswer(SessionDescription(SessionDescription.Type.ANSWER, sdp.sdp)) }
            }
            "ice" -> {
                val c = signal.candidate ?: return
                val candidate = IceCandidate(c.sdpMid, c.sdpMLineIndex, c.candidate)
                val peer = peers[signal.from]
                if (peer != null) peer.addCandidate(candidate)
                else earlyCandidates.getOrPut(signal.from) { mutableListOf() }.add(candidate)
            }
            "soundboard" -> receiveSound(signal.from, signal.url)
            "hello" -> if (_members.value.none { it.userId == signal.from }) reloadMembers()
            "screen" -> if (viaSfu(signal.from)) {
                // What they send is in their presence row, which is also what
                // we receive by.
                reloadMembers()
            } else if (signal.sharing == false) {
                // Hide at once rather than waiting for the frames to stop.
                frameWatchers["${signal.from}:screen"]?.reset()
                _liveScreens.value -= signal.from
            }
            "leave" -> {
                dropPeer(signal.from)
                _members.value = _members.value.filterNot { it.userId == signal.from }
                // The web ends a group call once nobody else is connected.
                if (_room.value?.isGroup == true && peers.isEmpty() && _ringing.value.isEmpty()) leave()
            }
        }
    }

    /**
     * Against a browser this device always keeps its own offer (the browser
     * rolls back). Between two native apps, the larger user id yields.
     */
    private suspend fun handleOffer(remoteId: String, sdp: CallSdp, remoteIsNative: Boolean) {
        val audio = audioTrack ?: return
        val uid = userId ?: return
        val peer = peers[remoteId] ?: makePeer(remoteId) ?: return
        peer.remoteIsNative = peer.remoteIsNative || remoteIsNative
        if (peer.signalingState == PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
            val yields = peer.remoteIsNative && uid > remoteId
            if (!yields) return
            if (runCatching { peer.rollback() }.isFailure) return
        }
        try {
            val answer = peer.answer(SessionDescription(SessionDescription.Type.OFFER, sdp.sdp), audio, _localCamera.value)
            screenTrackLocal?.let { peer.setTrack(it, MeshLane.Screen) }
            broadcast(MeshSignal(type = "answer", from = uid, to = remoteId,
                sdp = CallSdp("answer", answer.description), client = MeshSignal.NATIVE))
        } catch (_: Exception) {
            dropPeer(remoteId)
        }
    }

    private suspend fun offer(remoteId: String) {
        val audio = audioTrack ?: return
        val uid = userId ?: return
        if (peers.containsKey(remoteId)) return
        val peer = makePeer(remoteId) ?: return
        try {
            peer.prepareLanes(audio)
            screenTrackLocal?.let { peer.setTrack(it, MeshLane.Screen) }
            val offer = peer.makeOffer(audio, _localCamera.value)
            broadcast(MeshSignal(type = "offer", from = uid, to = remoteId,
                sdp = CallSdp("offer", offer.description), client = MeshSignal.NATIVE))
        } catch (_: Exception) {
            dropPeer(remoteId)
        }
    }

    private fun makePeer(remoteId: String): MeshPeer? {
        val factory = factory ?: return null
        val peer = runCatching {
            MeshPeer(remoteId, userId ?: "android", factory, iceServers) { block -> scope.launch { block() } }
        }.getOrNull() ?: return null
        peer.onIceCandidate = { candidate ->
            val uid = userId
            if (uid != null) {
                broadcast(MeshSignal(type = "ice", from = uid, to = remoteId,
                    candidate = CallIceCandidate(candidate.sdp, candidate.sdpMLineIndex, candidate.sdpMid),
                    client = MeshSignal.NATIVE))
            }
        }
        peer.onTrack = { lane, track ->
            if (peers[remoteId] === peer) attach(remoteId, lane, track)
        }
        peer.onStateChange = { state ->
            if (peers[remoteId] === peer) {
                when (state) {
                    PeerConnection.PeerConnectionState.CONNECTED -> _connectedPeers.value += remoteId
                    PeerConnection.PeerConnectionState.DISCONNECTED,
                    PeerConnection.PeerConnectionState.FAILED,
                    PeerConnection.PeerConnectionState.CLOSED -> _connectedPeers.value -= remoteId
                    else -> {}
                }
                // The reconcile loop re-offers to anyone still present.
                if (state == PeerConnection.PeerConnectionState.FAILED ||
                    state == PeerConnection.PeerConnectionState.CLOSED) dropPeer(remoteId)
            }
        }
        peers[remoteId] = peer
        earlyCandidates.remove(remoteId)?.forEach { peer.addCandidate(it) }
        return peer
    }

    private fun dropPeer(remoteId: String) {
        detachVideo(remoteId)
        peers.remove(remoteId)?.close()
        remoteAudio.remove(remoteId)
        screenAudio.remove(remoteId)
        _connectedPeers.value -= remoteId
        _speaking.value -= remoteId
    }

    private fun attach(remoteId: String, lane: MeshLane, track: MediaStreamTrack) {
        when (lane) {
            MeshLane.Audio -> (track as? AudioTrack)?.let {
                it.setEnabled(!_deafened.value && heard(remoteId))
                remoteAudio[remoteId] = it
            }
            // The screen share's own sound, played like their voice.
            MeshLane.ScreenAudio -> (track as? AudioTrack)?.let {
                it.setEnabled(!_deafened.value && heard(remoteId))
                screenAudio[remoteId] = it
            }
            MeshLane.Camera, MeshLane.Screen -> {
                val video = track as? VideoTrack ?: return
                val tracks = if (lane == MeshLane.Camera) cameraTracks else screenTracks
                val key = "$remoteId:${if (lane == MeshLane.Camera) "camera" else "screen"}"
                frameWatchers.remove(key)?.let { old -> runCatching { tracks[remoteId]?.removeSink(old) } }
                val watcher = FrameWatcher()
                runCatching { video.addSink(watcher) }
                frameWatchers[key] = watcher
                tracks[remoteId] = video
            }
        }
    }

    private fun detachVideo(remoteId: String) {
        for ((suffix, tracks) in listOf("camera" to cameraTracks, "screen" to screenTracks)) {
            val watcher = frameWatchers.remove("$remoteId:$suffix")
            val track = tracks.remove(remoteId)
            if (watcher != null) runCatching { track?.removeSink(watcher) }
        }
        _liveCameras.value -= remoteId
        _liveScreens.value -= remoteId
    }

    private fun sampleVideo() {
        val cameras = mutableSetOf<String>()
        val screens = mutableSetOf<String>()
        for ((key, watcher) in frameWatchers) {
            if (!watcher.isLive) continue
            val id = key.substringBeforeLast(':')
            if (key.endsWith(":camera")) cameras += id else screens += id
        }
        if (cameras != _liveCameras.value) _liveCameras.value = cameras
        if (screens != _liveScreens.value) _liveScreens.value = screens
    }

    // MARK: - Soundboard

    private val recentClips = mutableMapOf<String, MutableList<Long>>()

    /** Only clips from the space soundboard bucket are ever played (web `isSoundboardUrl`). */
    private fun isSoundboardUrl(url: String?): Boolean {
        val base = AppConfig.SUPABASE_URL.trimEnd('/') + "/storage/v1/object/public/server-sounds/"
        return url != null && url.length <= 2048 && url.startsWith(base) && ".." !in url
    }

    private fun receiveSound(from: String, url: String?) {
        if (_deafened.value || !isSoundboardUrl(url)) return
        // At most 4 clips per person in 3 seconds, however fast they are sent.
        val now = System.currentTimeMillis()
        val times = recentClips.getOrPut(from) { mutableListOf() }.apply { removeAll { now - it >= 3_000 } }
        if (times.size >= 4) return
        times += now
        playClip(url!!)
    }

    /** Play a space sound for everyone in the call, and here. */
    fun playSound(url: String) {
        val uid = userId ?: return
        if (!isActive || !isSoundboardUrl(url)) return
        broadcast(MeshSignal(type = "soundboard", from = uid, url = url, client = MeshSignal.NATIVE))
        playClip(url)
    }

    private fun playClip(url: String) {
        runCatching {
            android.media.MediaPlayer().apply {
                setAudioAttributes(android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                setDataSource(url)
                setOnPreparedListener { it.start() }
                setOnCompletionListener { it.release() }
                setOnErrorListener { mp, _, _ -> mp.release(); true }
                prepareAsync()
            }
        }
    }

    // MARK: - Camera

    /** Turn this device's camera on or off. Needs the CAMERA permission first. */
    fun toggleCamera() {
        if (_localCamera.value != null) stopCamera() else startCamera()
    }

    private fun startCamera() {
        val factory = factory ?: return
        if (_stage.value != null && !canSpeak) return
        val enumerator = Camera2Enumerator(appContext)
        val name = enumerator.deviceNames.firstOrNull { enumerator.isFrontFacing(it) }
            ?: enumerator.deviceNames.firstOrNull()
        if (name == null) {
            _error.value = "No camera is available."
            return
        }
        try {
            val capturer = enumerator.createCapturer(name, null) ?: error("no capturer")
            val helper = SurfaceTextureHelper.create("camera", VideoEgl.base.eglBaseContext)
            val source = factory.createVideoSource(false)
            capturer.initialize(helper, appContext, source.capturerObserver)
            capturer.startCapture(640, 480, 24)
            val track = factory.createVideoTrack("camera-${userId?.take(8) ?: "android"}", source)
            cameraCapturer = capturer
            cameraHelper = helper
            cameraSource = source
            _localCamera.value = track
            for (peer in peers.values) peer.setTrack(track, MeshLane.Camera)
            sendThroughSfu(SfuTrackName.Camera, track)
        } catch (_: Exception) {
            stopCamera()
            _error.value = "Couldn't start your camera."
        }
    }

    private fun stopCamera() {
        for (peer in peers.values) peer.setTrack(null, MeshLane.Camera)
        // Off the sender before the track is disposed of below.
        if (_localCamera.value != null) {
            sfu?.silence(SfuTrackName.Camera)
            sendThroughSfu(SfuTrackName.Camera, null)
        }
        val track = _localCamera.value
        _localCamera.value = null
        runCatching { cameraCapturer?.stopCapture() }
        runCatching { cameraCapturer?.dispose() }
        cameraCapturer = null
        runCatching { track?.dispose() }
        runCatching { cameraSource?.dispose() }
        cameraSource = null
        runCatching { cameraHelper?.dispose() }
        cameraHelper = null
    }

    // MARK: - Screen sharing

    /**
     * Share this phone's screen on the screen lane, with the person's
     * MediaProjection consent ([consent] is the result Intent). The call
     * notification is promoted to the media-projection type first, which
     * Android 14+ requires before the projection can be created.
     */
    fun startScreenShare(consent: android.content.Intent) {
        if (!SCREEN_SHARE_ENABLED) return
        val factory = factory ?: return
        val roomName = _room.value?.name ?: return
        if (_sharingScreen.value) return
        scope.launch {
            CallForegroundService.startProjection(appContext, roomName, on = true)
            // Wait (briefly) for the service to be promoted.
            val promoted = withTimeoutOrNull(3_000) {
                while (!CallForegroundService.projecting) delay(50)
                true
            } ?: (android.os.Build.VERSION.SDK_INT < 29)
            if (!promoted) {
                _error.value = "Couldn't start screen sharing."
                return@launch
            }
            try {
                val capturer = org.webrtc.ScreenCapturerAndroid(consent, object : android.media.projection.MediaProjection.Callback() {
                    override fun onStop() { scope.launch { stopScreenShare() } }
                })
                val helper = SurfaceTextureHelper.create("screen", VideoEgl.base.eglBaseContext)
                val source = factory.createVideoSource(true)
                capturer.initialize(helper, appContext, source.capturerObserver)
                val metrics = appContext.resources.displayMetrics
                // Half resolution keeps text readable without flooding a mesh.
                capturer.startCapture(metrics.widthPixels / 2, metrics.heightPixels / 2, 15)
                val track = factory.createVideoTrack("screen-${userId?.take(8) ?: "android"}", source)
                screenCapturer = capturer
                screenHelper = helper
                screenSource = source
                screenTrackLocal = track
                for (peer in peers.values) peer.setTrack(track, MeshLane.Screen)
                _sharingScreen.value = true
                announceSharing(true)
            } catch (_: Exception) {
                stopScreenShare()
                _error.value = "Couldn't start screen sharing."
            }
        }
    }

    fun stopScreenShare(restoreService: Boolean = true) {
        val was = _sharingScreen.value
        for (peer in peers.values) peer.setTrack(null, MeshLane.Screen)
        runCatching { screenCapturer?.stopCapture() }
        runCatching { screenCapturer?.dispose() }
        screenCapturer = null
        runCatching { screenTrackLocal?.dispose() }
        screenTrackLocal = null
        runCatching { screenSource?.dispose() }
        screenSource = null
        runCatching { screenHelper?.dispose() }
        screenHelper = null
        _sharingScreen.value = false
        if (restoreService && CallForegroundService.projecting) {
            CallForegroundService.startProjection(appContext, _room.value?.name ?: "Voice connected", on = false)
        }
        if (was) announceSharing(false)
    }

    /** The web restarts its frame check on this (web-stream section 1). */
    private fun announceSharing(sharing: Boolean) {
        val uid = userId ?: return
        broadcast(MeshSignal(type = "screen", from = uid, sharing = sharing, client = MeshSignal.NATIVE))
    }

    /** Flip between the front and back camera. */
    fun switchCamera() {
        runCatching { cameraCapturer?.switchCamera(null) }
    }

    // MARK: - Voice server

    /** Both of us are on the voice server, so we hear each other through it. */
    private fun viaSfu(remoteId: String): Boolean =
        sfu != null && _members.value.firstOrNull { it.userId == remoteId }?.transport == "sfu"

    /**
     * Take a seat on the voice server. If that can't be done quickly, the room
     * carries on over direct connections.
     */
    private suspend fun openSfu(room: VoiceRoom) {
        val mic = audioTrack ?: return
        val seat = makeSeat(room) ?: return
        val servers = iceServers
        val opened = withTimeoutOrNull(8_000) { runCatching { seat.start(mic, servers) }.isSuccess } == true
        if (_room.value != room) { seat.close(); return }
        if (opened && seat.isSendingMic) {
            sfu = seat
            publishTracks(room, listOf("audio"))
        } else {
            seat.close()
            updatePresence(room) { set("transport", "mesh") }
        }
    }

    private fun makeSeat(room: VoiceRoom): SfuSeat? {
        val factory = factory ?: return null
        val seat = SfuSeat(room.channelId, factory, scope)
        seat.onTrack = { remoteId, name, track ->
            attach(remoteId, name.lane, track)
            if (name == SfuTrackName.Audio) _connectedPeers.value += remoteId
        }
        seat.onTrackGone = { remoteId, name -> detach(remoteId, name.lane) }
        seat.onState = { state -> if (sfu === seat) watchSfu(seat, state, room) }
        return seat
    }

    private suspend fun updatePresence(room: VoiceRoom, values: io.github.jan.supabase.postgrest.query.PostgrestUpdate.() -> Unit) {
        val uid = userId ?: return
        runCatching {
            client.from("voice_presence").update(values) {
                filter {
                    eq("channel_id", room.channelId)
                    eq("user_id", uid)
                }
            }
        }
    }

    /** Tell the room what I send, so they receive exactly that. */
    private suspend fun publishTracks(room: VoiceRoom, tracks: List<String>) =
        updatePresence(room) { set("sfu_tracks", tracks) }

    private fun sendThroughSfu(name: SfuTrackName, track: MediaStreamTrack?) {
        val seat = sfu ?: return
        val room = _room.value ?: return
        scope.launch {
            val tracks = runCatching { seat.setTrack(name, track) }.getOrNull() ?: return@launch
            if (sfu === seat) publishTracks(room, tracks)
        }
    }

    /** Receive from everyone on the voice server. On a stage, only speakers. */
    private fun syncSfu() {
        val seat = sfu ?: return
        val uid = userId ?: return
        val stage = _stage.value != null
        val remotes = _members.value.mapNotNull { m ->
            val session = m.sfuSessionId
            if (m.userId == uid || m.transport != "sfu" || session == null) null
            else SfuRemote(m.userId, session, if (stage && !m.stageSpeaker) emptyList() else m.sfuTracks)
        }
        scope.launch { runCatching { seat.sync(remotes) } }
    }

    /**
     * A lost link (a lift, wifi to mobile data) gets five seconds to recover
     * by itself, then a fresh seat.
     */
    private fun watchSfu(seat: SfuSeat, state: PeerConnection.PeerConnectionState, room: VoiceRoom) {
        sfuWatch?.cancel()
        sfuWatch = null
        if (state != PeerConnection.PeerConnectionState.FAILED && state != PeerConnection.PeerConnectionState.DISCONNECTED) return
        sfuWatch = scope.launch {
            if (state == PeerConnection.PeerConnectionState.DISCONNECTED) delay(5_000)
            while (_room.value == room && sfu === seat && !seat.isConnected) {
                val mic = audioTrack ?: return@launch
                val fresh = makeSeat(room) ?: return@launch
                val servers = runCatching { turnService.iceServers() }.getOrElse { iceServers }
                val opened = withTimeoutOrNull(10_000) { runCatching { fresh.start(mic, servers) }.isSuccess } == true
                if (_room.value != room || sfu !== seat) { fresh.close(); return@launch }
                if (!opened || !fresh.isSendingMic) {
                    fresh.close()
                    delay(4_000)
                    continue
                }
                seat.close()
                sfu = fresh
                val camera = _localCamera.value
                val tracks = if (camera == null) null else runCatching { fresh.setTrack(SfuTrackName.Camera, camera) }.getOrNull()
                publishTracks(room, tracks ?: listOf("audio"))
                syncSfu()
                return@launch
            }
        }
    }

    /** One thing someone was sending stopped arriving. */
    private fun detach(remoteId: String, lane: MeshLane) {
        when (lane) {
            MeshLane.Audio -> { remoteAudio.remove(remoteId); _connectedPeers.value -= remoteId }
            MeshLane.ScreenAudio -> screenAudio.remove(remoteId)
            MeshLane.Camera -> {
                val watcher = frameWatchers.remove("$remoteId:camera")
                val track = cameraTracks.remove(remoteId)
                if (watcher != null) runCatching { track?.removeSink(watcher) }
                _liveCameras.value -= remoteId
            }
            MeshLane.Screen -> {
                val watcher = frameWatchers.remove("$remoteId:screen")
                val track = screenTracks.remove(remoteId)
                if (watcher != null) runCatching { track?.removeSink(watcher) }
                _liveScreens.value -= remoteId
            }
        }
    }

    // MARK: - Presence

    private suspend fun syncMuteState() {
        val uid = userId ?: return
        val room = _room.value ?: return
        if (room.isGroup) return
        runCatching {
            client.from("voice_presence").update({
                set("muted", _micMuted.value)
                set("deafened", _deafened.value)
            }) {
                filter {
                    eq("channel_id", room.channelId)
                    eq("user_id", uid)
                }
            }
        }
        _members.value = _members.value.map {
            if (it.userId == uid) it.copy(muted = _micMuted.value, deafened = _deafened.value) else it
        }
    }

    private suspend fun reloadMembers() {
        val room = _room.value ?: return
        val loaded = runCatching {
            if (room.isGroup) fetchGroupMembers(room.channelId) else fetchMembers(room.channelId)
        }.getOrNull() ?: return
        if (_room.value != room) return
        _ringing.value -= loaded.map { it.userId }.toSet()

        if (wasRemoved(room, loaded)) {
            leaveNow()
            _error.value = "You were removed from the voice channel."
            return
        }

        val wasSpeaker = canSpeak
        _members.value = loaded
        syncSfu()

        val stage = _stage.value ?: return
        val uid = userId ?: return
        fetchStage(room.channelId, uid, stage.isModerator)?.let { if (_room.value == room) _stage.value = it }
        // Moved back to the audience: the mic closes, and stays shut when
        // they're next brought up until they unmute.
        if (wasSpeaker && !canSpeak) {
            _micMuted.value = true
            scope.launch { syncMuteState() }
        }
        audioTrack?.setEnabled(transmitting)
        applyRemoteAudio()
    }

    /**
     * Kicked, banned or disconnected from a stage: our row is gone though we
     * never left. Checked against the table itself, not the live view, so a
     * few missed heartbeats can't hang anyone up.
     */
    private suspend fun wasRemoved(room: VoiceRoom, loaded: List<VoiceMember>): Boolean {
        if (room.isGroup) return false
        val uid = userId ?: return false
        val since = _connectedAt.value ?: return false
        if (_phase.value != VoicePhase.Connected || System.currentTimeMillis() - since < 5_000) return false
        if (loaded.any { it.userId == uid }) return false
        val rows = runCatching {
            client.from("voice_presence").select(io.github.jan.supabase.postgrest.query.Columns.list("user_id")) {
                filter {
                    eq("channel_id", room.channelId)
                    eq("user_id", uid)
                }
            }.decodeList<JsonObject>()
        }.getOrNull() ?: return false
        return rows.isEmpty() && _room.value == room
    }

    // MARK: - Loops

    private fun startLoops(room: VoiceRoom) {
        // Presence: react to joins and leaves at once, with a slow poll as a
        // safety net for a dropped realtime connection.
        loops += scope.launch {
            val live = runCatching {
                if (room.isGroup) RealtimeService.observeChanges("group_call_presence", "group_id=eq.${room.channelId}")
                else RealtimeService.observeChanges("voice_presence", "channel_id=eq.${room.channelId}")
            }.getOrNull() ?: return@launch
            presenceChannel = live.channel
            live.flow.collect { reloadMembers() }
        }
        loops += scope.launch {
            while (isActive) {
                delay(10_000)
                reloadMembers()
            }
        }
        // Heartbeat, so `voice_presence_live` keeps showing us. Group presence
        // has no heartbeat on the web either.
        if (!room.isGroup) loops += scope.launch {
            while (isActive) {
                runCatching {
                    DisbandSupabase.postgrest.rpc("touch_voice_presence",
                        buildJsonObject { put("p_channel", room.channelId) })
                }
                delay(30_000)
            }
        }
        // Speaking indicators, and whose camera or screen is live.
        loops += scope.launch {
            while (isActive) {
                delay(400)
                sampleLevels()
                sampleVideo()
            }
        }
        // Heal: offer to anyone present with no connection. The grace period
        // lets a newcomer's own offer arrive first, as it normally will.
        loops += scope.launch {
            while (isActive) {
                delay(4_000)
                reconcile()
            }
        }
    }

    private suspend fun reconcile() {
        val uid = userId ?: return
        if (_phase.value != VoicePhase.Connected) return
        val now = System.currentTimeMillis()
        for (member in _members.value) {
            if (member.userId == uid) continue
            if (viaSfu(member.userId)) {
                // Moved onto the voice server: the direct link is spare.
                peers.remove(member.userId)?.close()
                continue
            }
            val peer = peers[member.userId]
            if (peer != null) {
                val stuck = peer.connectionState != PeerConnection.PeerConnectionState.CONNECTED &&
                    now - peer.createdAt > 20_000
                if (stuck) dropPeer(member.userId) else continue
            }
            offer(member.userId)
        }
        val present = _members.value.map { it.userId }.toSet()
        for (remoteId in peers.keys.toList()) {
            val peer = peers[remoteId] ?: continue
            if (remoteId !in present && now - peer.createdAt > 8_000) dropPeer(remoteId)
        }
    }

    private suspend fun sampleLevels() {
        val uid = userId ?: return
        val next = mutableSetOf<String>()
        var mine = 0.0
        for ((remoteId, peer) in peers.toMap()) {
            // A peer can be dropped (and its connection disposed) while an
            // earlier peer's stats call is suspended. Skip it rather than crash.
            if (peers[remoteId] !== peer) continue
            val inbound = runCatching { peer.inboundAudioLevel() }.getOrDefault(0.0)
            if (inbound > 0.04 && heard(remoteId)) next += remoteId
            if (transmitting) mine = maxOf(mine, runCatching { peer.outboundAudioLevel() }.getOrDefault(0.0))
        }
        sfu?.let { seat ->
            val (myLevel, others) = runCatching { seat.audioLevels() }.getOrDefault(0.0 to emptyMap())
            for ((remoteId, level) in others) if (level > 0.04 && heard(remoteId)) next += remoteId
            if (transmitting) mine = maxOf(mine, myLevel)
        }
        if (mine > 0.04) next += uid
        if (next != _speaking.value) _speaking.value = next
    }

    // MARK: - Stage

    private suspend fun stageCall(fn: String, args: JsonObject) {
        if (_stage.value == null) return
        try {
            DisbandSupabase.postgrest.rpc(fn, args)
        } catch (e: Exception) {
            _error.value = (e as? RestException)?.error ?: "Something went wrong. Try again."
            return
        }
        reloadMembers()
    }

    private fun stage(fn: String, build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) {
        val channelId = _room.value?.channelId ?: return
        scope.launch {
            stageCall(fn, buildJsonObject {
                put("p_channel_id", channelId)
                build()
            })
        }
    }

    fun startStage(topic: String) = stage("stage_start") { put("p_topic", topic) }
    fun endStage() = stage("stage_end") {}
    fun setHandRaised(raised: Boolean) = stage("stage_raise_hand") { put("p_raised", raised) }
    /** Inviting yourself (as a moderator) puts you straight on stage. */
    fun inviteToSpeak(memberId: String) = stage("stage_invite") { put("p_user_id", memberId) }
    fun respondToInvite(accept: Boolean) = stage("stage_respond_invite") { put("p_accept", accept) }
    /** Yourself, or (moderators) anyone. Also dismisses a raised hand. */
    fun moveToAudience(memberId: String) = stage("stage_move_to_audience") { put("p_user_id", memberId) }
    fun disconnectFromStage(memberId: String) = stage("stage_disconnect") { put("p_user_id", memberId) }
    fun setStageRequests(enabled: Boolean) = stage("stage_set_requests") { put("p_enabled", enabled) }

    companion object {
        private const val PRESENCE_COLUMNS =
            "channel_id,user_id,muted,deafened,stage_speaker,stage_invited,stage_hand_raised_at," +
                "transport,sfu_session_id,sfu_tracks,joined_at"

        /**
         * The room's order: anyone sharing a screen or camera first, then by
         * who has been here longest. Nobody moves unless someone joins, leaves
         * or starts or stops a video.
         */
        fun ordered(members: List<VoiceMember>): List<VoiceMember> = members.sortedWith(
            compareByDescending<VoiceMember> { m -> m.sfuTracks.any { it == "camera" || it == "screen" } }
                .thenBy { it.joinedAt }.thenBy { it.userId },
        )

        /** Who is in a voice channel, for the lobby and the channel list too. */
        suspend fun fetchMembers(channelId: String): List<VoiceMember> =
            occupants(listOf(channelId))[channelId].orEmpty()

        /** Who is in a group call (`group_call_presence`). */
        suspend fun fetchGroupMembers(groupId: String): List<VoiceMember> {
            val rows = DisbandSupabase.client.from("group_call_presence")
                .select(io.github.jan.supabase.postgrest.query.Columns.list("group_id", "user_id")) {
                    filter { eq("group_id", groupId) }
                }.decodeList<GroupPresenceRow>()
            val profiles = runCatching { Database.profiles(rows.map { it.userId }.distinct()) }.getOrDefault(emptyMap())
            return rows.map { VoiceMember(userId = it.userId, profile = profiles[it.userId]) }
        }

        /** Occupants of several voice channels in one round trip. */
        suspend fun occupants(channelIds: List<String>): Map<String, List<VoiceMember>> {
            if (channelIds.isEmpty()) return emptyMap()
            val rows = DisbandSupabase.client.from("voice_presence_live")
                .select(io.github.jan.supabase.postgrest.query.Columns.raw(PRESENCE_COLUMNS)) {
                    filter { isIn("channel_id", channelIds) }
                }.decodeList<PresenceRow>()
            val profiles = runCatching { Database.profiles(rows.map { it.userId }.distinct()) }.getOrDefault(emptyMap())
            return rows.groupBy { it.channelId }.mapValues { (_, list) ->
                ordered(list.map { it.member(profiles[it.userId]) })
            }
        }

        /** The stage's state, or null when the channel isn't a stage. */
        suspend fun fetchStage(channelId: String, userId: String, moderator: Boolean? = null): StageInfo? {
            val row = runCatching {
                DisbandSupabase.client.from("channels").select {
                    filter { eq("id", channelId) }
                    limit(1)
                }.decodeList<StageRow>().firstOrNull()
            }.getOrNull() ?: return null
            if (row.isStage != true) return null
            val isModerator = moderator ?: runCatching {
                DisbandSupabase.postgrest.rpc("is_stage_moderator", buildJsonObject {
                    put("p_channel_id", channelId)
                    put("p_user_id", userId)
                }).decodeAs<Boolean>()
            }.getOrDefault(false)
            return StageInfo(row.topic, row.startedAt, row.requestsEnabled ?: true, isModerator)
        }
    }
}

/** One EGL context shared by the codecs, the camera and every video view. */
object VideoEgl {
    val base: EglBase by lazy { EglBase.create() }
}

/**
 * Notices whether a video track is delivering frames. The web switches a
 * camera or share off by replacing the track with nothing, so the receiving
 * track never ends; it just goes quiet. Frames are the only reliable signal.
 */
class FrameWatcher : VideoSink {
    @Volatile private var lastFrame = 0L
    val isLive: Boolean get() = System.currentTimeMillis() - lastFrame < 1_500
    fun reset() { lastFrame = 0L }
    override fun onFrame(frame: VideoFrame) { lastFrame = System.currentTimeMillis() }
}
