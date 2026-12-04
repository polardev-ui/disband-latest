import AVFoundation
import Foundation
import Observation
import Supabase
import WebRTC

/// Where a multi-party call lives. Server voice channels and group calls share
/// one engine; they differ only in which tables and topics they use.
enum VoiceRoom: Hashable, Identifiable {
    case channel(id: String, name: String, serverId: String, serverName: String, serverIcon: String?)
    case group(id: String, name: String, iconUrl: String?)

    var id: String {
        switch self {
        case .channel(let id, _, _, _, _), .group(let id, _, _): return id
        }
    }

    var title: String {
        switch self {
        case .channel(_, let name, _, _, _), .group(_, let name, _): return name
        }
    }

    var subtitle: String {
        switch self {
        case .channel(_, _, _, let serverName, _): return serverName
        case .group: return "Group call"
        }
    }

    var iconUrl: String? {
        switch self {
        case .channel(_, _, _, _, let icon): return icon
        case .group(_, _, let icon): return icon
        }
    }

    var isGroup: Bool {
        if case .group = self { return true }
        return false
    }

    /// Mirrors the web: `voice:<id>`/`signal` and `group-call:<id>`/`group-call`.
    fileprivate var signalTopic: String {
        switch self {
        case .channel(let id, _, _, _, _): return "voice:\(id)"
        case .group(let id, _, _): return "group-call:\(id)"
        }
    }

    fileprivate var signalEvent: String { isGroup ? "group-call" : "signal" }
}

struct VoiceMember: Identifiable, Hashable {
    let userId: String
    var profile: Profile?
    var muted = false
    var deafened = false
    /// Stage channels: on stage (heard), invited up, or asking to speak.
    var stageSpeaker = false
    var stageInvited = false
    var handRaisedAt: String?
    /// Oldest first is the room's order everywhere (see `VoiceSession.ordered`).
    var joinedAt = ""
    /// "sfu" when they're on the voice server, with what they send through it.
    var transport: String?
    var sfuSessionId: String?
    var sfuTracks: [String] = []
    var id: String { userId }
    var handRaised: Bool { handRaisedAt != nil }
    var name: String { profile?.name ?? "Someone" }
}

struct GroupRing: Identifiable, Equatable {
    let groupId: String
    let groupName: String
    let callerName: String
    let fromId: String
    let receivedAt = Date()
    var id: String { groupId }
}

/// A stage channel's own state. Only speakers are heard; everyone else
/// listens. Mirrors migration 0212 and the web's StagePanel.
struct StageInfo: Equatable {
    var topic: String?
    var startedAt: String?
    var requestsEnabled = true
    /// Owner, admins and anyone with Manage Channels run the stage.
    var isModerator = false
    var isLive: Bool { startedAt != nil }
}

enum VoicePhase: Equatable {
    case idle
    case connecting
    case connected
}

/// Server voice channels and group calls on iOS.
///
/// **Server voice goes through the voice server** (`SfuSeat`), like the web:
/// one connection carries the whole room, so everyone is audible as soon as
/// this phone connects. Direct peer connections remain for group calls, for
/// people on app versions without it, and as the fallback if it's unreachable.
///
/// **Who offers.** Whoever joins sends an offer to everyone already there;
/// people already in the room only answer. That is exactly the group-call
/// protocol. Server voice on the web *also* has existing members offer to the
/// newcomer, so an iPhone joining a voice channel will usually see a web
/// member's offer cross its own. The iPhone keeps its offer and ignores
/// theirs; the browser, receiving an offer while it has one outstanding,
/// performs an implicit rollback and answers. Both ends then agree on one
/// negotiation. Two iPhones break the same tie by user id.
///
/// **One call at a time.** A 1:1 call belongs to `CallManager` and CallKit.
/// Joining voice is refused while one is live, and voice leaves if one
/// connects.
@MainActor
@Observable
final class VoiceSession {
    // MARK: Observable state

    private(set) var room: VoiceRoom?
    private(set) var phase: VoicePhase = .idle
    private(set) var members: [VoiceMember] = []
    private(set) var speaking: Set<String> = []
    private(set) var micMuted = false
    private(set) var deafened = false
    private(set) var speakerOn = true
    private(set) var cameraOn = false
    private(set) var connectedAt: Date?
    /// Remote participants whose camera / screen is actually delivering frames.
    private(set) var liveCameras: Set<String> = []
    private(set) var liveScreens: Set<String> = []
    /// Members rung by this device who have not joined yet.
    private(set) var ringingIds: Set<String> = []
    /// Remote participants whose peer connection has reached `.connected`.
    /// Presence means someone is in the room; this means their audio can
    /// actually reach us. The difference is what "Connecting…" reflects.
    private(set) var connectedPeerIds: Set<String> = []
    /// Set while the room is a stage channel.
    private(set) var stage: StageInfo?
    var incomingRing: GroupRing?
    /// Stage (false) versus the floating pill (true).
    var minimized = false
    var error: String?

    private(set) var localCameraTrack: RTCVideoTrack?
    @ObservationIgnored private(set) var cameraTracks: [String: RTCVideoTrack] = [:]
    @ObservationIgnored private(set) var screenTracks: [String: RTCVideoTrack] = [:]

    var isActive: Bool { phase != .idle }

    /// People in the room other than this device. Used to tell an empty room
    /// ("Waiting for others…") from one whose media has not connected yet.
    var otherMemberCount: Int {
        members.reduce(0) { $0 + ($1.userId == userId ? 0 : 1) }
    }

    func isIn(_ roomId: String) -> Bool { room?.id == roomId && isActive }

    var isStage: Bool { stage != nil }
    private var me: VoiceMember? { members.first { $0.userId == userId } }
    /// On a stage, only speakers may talk. Elsewhere everyone can.
    var canSpeak: Bool { stage == nil || me?.stageSpeaker == true }
    var stageInvited: Bool { me?.stageInvited == true }
    var handRaised: Bool { me?.handRaised == true }
    /// Whether the microphone actually reaches anyone right now.
    private var transmitting: Bool { !micMuted && canSpeak }

    /// Set by the app so voice never fights a 1:1 call for the audio session.
    @ObservationIgnored var isDirectCallActive: () -> Bool = { false }

    // MARK: Private machinery

    @ObservationIgnored private var client: SupabaseClient { SupabaseManager.client }
    @ObservationIgnored private var userId: String?
    @ObservationIgnored private var myName = "Someone"

    @ObservationIgnored private var factory: RTCPeerConnectionFactory?
    @ObservationIgnored private var audioTrack: RTCAudioTrack?
    @ObservationIgnored private var cameraSource: RTCVideoSource?
    @ObservationIgnored private var capturer: RTCCameraVideoCapturer?
    @ObservationIgnored private var iceServers: [RTCIceServer] = []

    /// Our seat on the voice server, when this room uses it.
    @ObservationIgnored private var sfu: SfuSeat?
    @ObservationIgnored private var sfuWatch: Task<Void, Never>?
    @ObservationIgnored private var peers: [String: MeshPeer] = [:]
    @ObservationIgnored private var remoteAudio: [String: RTCAudioTrack] = [:]
    /// Each sharer's screen sound (the web's fourth lane), apart from their mic.
    @ObservationIgnored private var remoteScreenAudio: [String: RTCAudioTrack] = [:]
    /// Peers we have asked to heal a share that never showed (see `screenStarted`).
    @ObservationIgnored private var screenHeals: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var frameWatchers: [String: FrameWatcher] = [:]
    /// Candidates that arrived before the offer that creates their peer.
    @ObservationIgnored private var earlyCandidates: [String: [RTCIceCandidate]] = [:]

    @ObservationIgnored private var signalChannel: RealtimeChannelV2?
    @ObservationIgnored private var signalSubscription: RealtimeSubscription?
    @ObservationIgnored private var presenceChannel: RealtimeChannelV2?
    @ObservationIgnored private var ringSubscription: RealtimeSubscription?
    @ObservationIgnored private var loops: [Task<Void, Never>] = []

    // MARK: - Lifecycle

    /// Listen for group-call rings for the signed-in user.
    ///
    /// Rings arrive on `call-user:<me>`, the same topic `CallManager` already
    /// holds open for 1:1 calls. `channel(_:)` returns that instance, so this
    /// only adds a second event handler to it — it never subscribes or
    /// unsubscribes the channel, which would take incoming 1:1 calls down.
    func start(userId: String?, displayName: String?) {
        ringSubscription = nil
        self.userId = userId
        self.myName = displayName ?? "Someone"
        guard userId != nil else {
            Task { await leave() }
            return
        }
        // `CallManager` owns that channel and registers the "group-call"
        // handler before it subscribes. Adding one here only worked when this
        // ran first; once the channel had subscribed, the handler was refused
        // and group rings never arrived.
        CallManager.onGroupRing = { [weak self] json in
            guard let payload = json["payload"],
                  let signal = try? payload.decode(as: MeshSignal.self),
                  signal.type == "ring" else { return }
            self?.receiveRing(signal)
        }
    }

    // MARK: - Joining and leaving

    func join(_ room: VoiceRoom) async {
        guard let userId else { return }
        if isIn(room.id) {
            minimized = false
            return
        }
        guard !isDirectCallActive() else {
            error = "Finish your call before joining voice."
            return
        }
        if isActive { await leave() }

        guard await microphoneAllowed() else {
            error = "Disband needs microphone access to join voice. Turn it on in Settings."
            return
        }

        error = nil
        self.room = room
        phase = .connecting
        connectedPeerIds = []
        minimized = false
        if case .group(let gid, _, _) = room, incomingRing?.groupId == gid { incomingRing = nil }

        // A stage puts everyone in the audience, muted, until they're
        // brought up. Known before the mic exists so it never opens.
        stage = nil
        if case .channel(let id, _, _, _, _) = room {
            stage = await Self.fetchStage(channelId: id, userId: userId)
            if stage != nil { micMuted = true }
        }

        CallAudioSession.activate()
        CallAudioSession.setSpeaker(speakerOn)

        let factory = RTCPeerConnectionFactory(
            encoderFactory: RTCDefaultVideoEncoderFactory(),
            decoderFactory: RTCDefaultVideoDecoderFactory()
        )
        self.factory = factory
        let mic = factory.audioTrack(withTrackId: "mic-\(UUID().uuidString.prefix(8))")
        mic.isEnabled = transmitting
        audioTrack = mic
        async let servers = TurnService.shared.iceServers()
        async let relay = room.isGroup ? false : SfuSeat.available()
        iceServers = await servers
        let useSfu = await relay

        do {
            // Subscribe before announcing presence: existing members offer as
            // soon as they see the new row, and an offer sent before we are
            // listening is lost.
            try await subscribeSignals(for: room)
            try await writePresence(joining: true, sfu: useSfu)
        } catch {
            self.error = "Couldn't join \(room.title). Check your connection and try again."
            await leave()
            return
        }
        guard self.room == room else { return }
        if useSfu { await openSfu(in: room) }
        guard self.room == room else { return }

        // Announce ourselves: the web re-reads the room on "hello" instead
        // of waiting for its change feed, so negotiation starts at once.
        broadcast(MeshSignal(type: "hello", from: userId, client: MeshSignal.nativeClient))

        phase = .connected
        connectedAt = Date()
        // Coming and going on a stage is silent, as on the web.
        if stage == nil { CallSounds.shared.playConnected() }

        await reloadMembers()
        for member in members where member.userId != userId && !viaSfu(member.userId) {
            await offer(to: member.userId)
        }
        startLoops()
    }

    /// Start a group call and ring everyone in the group who isn't in it.
    func startGroupCall(groupId: String, name: String, iconUrl: String?, memberIds: [String]) async {
        await join(.group(id: groupId, name: name, iconUrl: iconUrl))
        guard isIn(groupId), let userId else { return }

        let present = Set(members.map(\.userId))
        let toRing = memberIds.filter { $0 != userId && !present.contains($0) }
        ringingIds = Set(toRing)
        for memberId in toRing {
            let ring = MeshSignal(type: "ring", from: userId, groupId: groupId,
                                  groupName: name, callerName: myName)
            Task { await self.sendRing(ring, to: memberId) }
            Task {
                // Wakes members whose app is closed, exactly as the web does.
                struct PushBody: Encodable {
                    let calleeId: String, callId: String, callerName: String
                    let groupId: String, groupName: String
                }
                _ = try? await client.functions.invoke(
                    "send-call-push",
                    options: FunctionInvokeOptions(body: PushBody(
                        calleeId: memberId, callId: groupId, callerName: myName,
                        groupId: groupId, groupName: name))
                )
            }
        }
        Task {
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            ringingIds = []
        }
    }

    func leave() async {
        guard isActive || room != nil else { return }
        let leavingRoom = room
        let wasConnected = phase == .connected
        let leavingSignal = signalChannel
        let leavingPresence = presenceChannel
        loops.forEach { $0.cancel() }
        loops = []

        if let userId, signalChannel != nil {
            broadcast(MeshSignal(type: "leave", from: userId, client: MeshSignal.nativeClient))
        }

        // The call ends here, on this phone, straight away. The network
        // clean-up below used to come first, and when it stalled (a dropped
        // connection, a channel removal that never got its reply) the pill
        // stayed up and hanging up did nothing.
        sfuWatch?.cancel()
        sfuWatch = nil
        sfu?.close()
        sfu = nil
        for peer in peers.values { peer.close() }
        peers = [:]
        remoteAudio = [:]
        remoteScreenAudio = [:]
        screenHeals.values.forEach { $0.cancel() }
        screenHeals = [:]
        earlyCandidates = [:]
        cameraTracks = [:]
        screenTracks = [:]
        frameWatchers = [:]
        stopCamera()
        audioTrack = nil
        factory = nil
        signalSubscription = nil
        signalChannel = nil
        presenceChannel = nil

        if wasConnected && stage == nil { CallSounds.shared.playEnd() }
        if !isDirectCallActive() { CallAudioSession.deactivate() }

        room = nil
        phase = .idle
        members = []
        speaking = []
        liveCameras = []
        liveScreens = []
        connectedPeerIds = []
        ringingIds = []
        connectedAt = nil
        stage = nil
        minimized = false

        // Then tell everyone. Waited on (briefly) so a quick rejoin of the
        // same room can't have its new presence row deleted by this one;
        // the realtime channels are let go in the background.
        if let leavingRoom {
            _ = await withDeadline(seconds: 4) { [self] in try? await self.removePresence(for: leavingRoom) }
        }
        let client = self.client
        // The signal topic is the room's, so a quick rejoin waits for this
        // one to be gone (see `RealtimeTopics`).
        RealtimeTopics.release(leavingSignal)
        Task {
            if let leavingPresence { await client.removeChannel(leavingPresence) }
        }
    }

    /// Runs `work`, but gives up waiting after `seconds`. True if it finished.
    private func withDeadline(seconds: Double, _ work: @escaping @Sendable () async -> Void) async -> Bool {
        await withTaskGroup(of: Bool.self) { group in
            group.addTask { await work(); return true }
            group.addTask {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                return false
            }
            let first = await group.next() ?? false
            group.cancelAll()
            return first
        }
    }

    // MARK: - Controls

    func toggleMute() {
        // The audience can't unmute; they raise a hand instead.
        if micMuted && !canSpeak { return }
        micMuted.toggle()
        // Unmuting while deafened would transmit into a call you can't hear.
        if !micMuted && deafened { deafened = false; applyRemoteAudio() }
        audioTrack?.isEnabled = transmitting
        Task { await syncMuteState() }
    }

    func toggleDeafen() {
        deafened.toggle()
        if deafened { micMuted = true; audioTrack?.isEnabled = false }
        applyRemoteAudio()
        Task { await syncMuteState() }
    }

    func toggleSpeaker() {
        speakerOn.toggle()
        CallAudioSession.setSpeaker(speakerOn)
    }

    func toggleCamera() {
        if cameraOn {
            stopCamera()
            for peer in peers.values { peer.setTrack(nil, on: .camera) }
            sendThroughSfu(.camera, nil)
        } else if canSpeak {
            startCamera()
        }
    }

    func declineRing() { incomingRing = nil }

    // MARK: - Signaling

    private func subscribeSignals(for room: VoiceRoom) async throws {
        let channel = await RealtimeTopics.channel(room.signalTopic)
        signalSubscription = channel.onBroadcast(event: room.signalEvent) { [weak self] json in
            guard let payload = json["payload"],
                  let signal = try? payload.decode(as: MeshSignal.self) else { return }
            Task { @MainActor [weak self] in await self?.handle(signal) }
        }
        try await channel.subscribeWithError()
        signalChannel = channel
    }

    private func broadcast(_ signal: MeshSignal) {
        guard let signalChannel, let room else { return }
        let event = room.signalEvent
        Task { try? await signalChannel.broadcast(event: event, message: signal) }
    }

    private func handle(_ signal: MeshSignal) async {
        guard let userId, isActive, signal.from != userId else { return }
        if let to = signal.to, to != userId { return }
        if signal.client == MeshSignal.nativeClient { peers[signal.from]?.remoteIsNative = true }

        switch signal.type {
        case "offer":
            // Both on the voice server: no direct connection is needed.
            guard let sdp = signal.sdp, !viaSfu(signal.from) else { return }
            await handleOffer(from: signal.from, sdp: sdp, remoteIsNative: signal.client == MeshSignal.nativeClient)
        case "answer":
            guard let sdp = signal.sdp, let peer = peers[signal.from],
                  peer.signalingState == .haveLocalOffer else { return }
            try? await peer.acceptAnswer(RTCSessionDescription(type: .answer, sdp: sdp.sdp))
            rescan(signal.from)
        case "ice":
            guard let c = signal.candidate else { return }
            let candidate = RTCIceCandidate(sdp: c.candidate, sdpMLineIndex: c.sdpMLineIndex, sdpMid: c.sdpMid)
            if let peer = peers[signal.from] {
                await peer.addCandidate(candidate)
            } else {
                earlyCandidates[signal.from, default: []].append(candidate)
            }
        case "leave":
            dropPeer(signal.from)
            members.removeAll { $0.userId == signal.from }
            if stage == nil { CallSounds.shared.playLeave() }
            // The web ends a group call once nobody else is connected.
            if room?.isGroup == true, peers.isEmpty, ringingIds.isEmpty { await leave() }
        case "screen":
            // Frames decide what is shown (see `sampleVideo`); the flag only
            // hides a stopped share at once and checks a started one arrives.
            if viaSfu(signal.from) {
                // What they send is in their presence row, which is also
                // what we receive by.
                await reloadMembers()
            } else if signal.sharing == true {
                screenStarted(by: signal.from)
            } else {
                screenHeals.removeValue(forKey: signal.from)?.cancel()
                liveScreens.remove(signal.from)
            }
        case "soundboard":
            if let url = signal.url { receiveSoundboard(from: signal.from, url: url) }
        case "hello":
            // A joiner announcing itself: read the room now rather than on
            // the change feed, so negotiation starts straight away.
            if !members.contains(where: { $0.userId == signal.from }) { await reloadMembers() }
        default:
            break
        }
    }

    private func handleOffer(from remoteId: String, sdp: CallSdp, remoteIsNative: Bool) async {
        guard let audioTrack, let userId else { return }
        let peer = peers[remoteId] ?? makePeer(remoteId)
        peer.remoteIsNative = peer.remoteIsNative || remoteIsNative

        if peer.signalingState == .haveLocalOffer {
            // Offer collision (see the type comment). Against a browser this
            // device is always the side that keeps its offer. Between two
            // iPhones, the larger user id yields.
            let yield = peer.remoteIsNative && userId > remoteId
            guard yield else { return }
            do { try await peer.rollback() } catch { return }
        }

        do {
            let answer = try await peer.answer(RTCSessionDescription(type: .offer, sdp: sdp.sdp),
                                               audio: audioTrack, camera: localCameraTrack)
            broadcast(MeshSignal(type: "answer", from: userId, to: remoteId,
                                 sdp: CallSdp(type: answer.type.wireType, sdp: answer.sdp),
                                 client: MeshSignal.nativeClient))
        } catch {
            dropPeer(remoteId)
        }
    }

    private func offer(to remoteId: String) async {
        guard let audioTrack, let userId, peers[remoteId] == nil else { return }
        let peer = makePeer(remoteId)
        do {
            let offer = try await peer.makeOffer(audio: audioTrack, camera: localCameraTrack)
            broadcast(MeshSignal(type: "offer", from: userId, to: remoteId,
                                 sdp: CallSdp(type: offer.type.wireType, sdp: offer.sdp),
                                 client: MeshSignal.nativeClient))
        } catch {
            dropPeer(remoteId)
        }
    }

    private func makePeer(_ remoteId: String) -> MeshPeer {
        let peer = MeshPeer(remoteId: remoteId, streamId: userId ?? "ios",
                            factory: factory ?? RTCPeerConnectionFactory(), iceServers: iceServers)
        peer.onIceCandidate = { [weak self] candidate in
            guard let self, let userId = self.userId else { return }
            self.broadcast(MeshSignal(
                type: "ice", from: userId, to: remoteId,
                candidate: CallIceCandidate(candidate: candidate.sdp,
                                            sdpMLineIndex: candidate.sdpMLineIndex,
                                            sdpMid: candidate.sdpMid),
                client: MeshSignal.nativeClient))
        }
        peer.onTrack = { [weak self] lane, track in
            self?.attach(track, lane: lane, from: remoteId)
        }
        peer.onStateChange = { [weak self] state in
            guard let self else { return }
            switch state {
            case .connected:
                self.connectedPeerIds.insert(remoteId)
                self.rescan(remoteId)
            case .disconnected, .failed, .closed:
                self.connectedPeerIds.remove(remoteId)
            default:
                break
            }
            // The reconcile loop re-offers to anyone still present, so a
            // dropped connection heals instead of leaving a silent tile.
            if state == .failed || state == .closed { self.dropPeer(remoteId) }
        }
        peers[remoteId] = peer

        if let queued = earlyCandidates.removeValue(forKey: remoteId) {
            Task { for candidate in queued { await peer.addCandidate(candidate) } }
        }
        return peer
    }

    private func dropPeer(_ remoteId: String) {
        peers.removeValue(forKey: remoteId)?.close()
        connectedPeerIds.remove(remoteId)
        remoteAudio[remoteId] = nil
        remoteScreenAudio[remoteId] = nil
        cameraTracks[remoteId] = nil
        screenTracks[remoteId] = nil
        frameWatchers["\(remoteId):camera"] = nil
        frameWatchers["\(remoteId):screen"] = nil
        liveCameras.remove(remoteId)
        liveScreens.remove(remoteId)
        speaking.remove(remoteId)
    }

    private func attach(_ track: RTCMediaStreamTrack, lane: MeshLane, from remoteId: String) {
        switch lane {
        case .audio:
            guard let audio = track as? RTCAudioTrack else { return }
            audio.isEnabled = !deafened && heard(remoteId)
            remoteAudio[remoteId] = audio
        case .screenAudio:
            guard let audio = track as? RTCAudioTrack else { return }
            audio.isEnabled = !deafened && heard(remoteId)
            remoteScreenAudio[remoteId] = audio
        case .camera, .screen:
            guard let video = track as? RTCVideoTrack else { return }
            let current = lane == .camera ? cameraTracks[remoteId] : screenTracks[remoteId]
            let key = "\(remoteId):\(lane == .camera ? "camera" : "screen")"
            // Rescans hand over the same track again; keep its watcher.
            if current === video, frameWatchers[key] != nil { return }
            if let old = frameWatchers[key] {
                (lane == .camera ? cameraTracks[remoteId] : screenTracks[remoteId])?.remove(old)
            }
            let watcher = FrameWatcher()
            video.add(watcher)
            frameWatchers[key] = watcher
            if lane == .camera { cameraTracks[remoteId] = video } else { screenTracks[remoteId] = video }
        }
    }

    /// On a stage only speakers are played. The audience's audio still
    /// arrives over the direct connection, but stays silent here.
    private func heard(_ remoteId: String) -> Bool {
        stage == nil || members.first { $0.userId == remoteId }?.stageSpeaker == true
    }

    private func applyRemoteAudio() {
        for (remoteId, track) in remoteAudio { track.isEnabled = !deafened && heard(remoteId) }
        for (remoteId, track) in remoteScreenAudio { track.isEnabled = !deafened && heard(remoteId) }
    }

    /// Attach whatever a peer is receiving that we haven't been told about.
    /// WebRTC reports a receiver once, when it is created; a track that only
    /// became usable later (after a renegotiation, or on a lane that was
    /// mapped wrongly before) was never picked up.
    private func rescan(_ remoteId: String) {
        guard let peer = peers[remoteId] else { return }
        for (lane, track) in peer.receivedTracks() { attach(track, lane: lane, from: remoteId) }
    }

    /**
     Someone said they started sharing. Usually the frames are already on
     their way; if they don't turn up, pick the track up again, then
     renegotiate the connection, and as a last resort rebuild it. That last
     step is what leaving and rejoining used to do by hand.
     */
    private func screenStarted(by remoteId: String) {
        rescan(remoteId)
        screenHeals[remoteId]?.cancel()
        screenHeals[remoteId] = Task { [weak self] in
            for step in 0..<3 {
                try? await Task.sleep(for: .seconds(step == 0 ? 2.5 : 4))
                guard let self, !Task.isCancelled, self.isActive else { return }
                self.sampleVideo()
                if self.liveScreens.contains(remoteId) { break }
                switch step {
                case 0:
                    self.rescan(remoteId)
                case 1:
                    await self.renegotiate(with: remoteId)
                default:
                    self.dropPeer(remoteId)
                    await self.offer(to: remoteId)
                }
            }
            self?.screenHeals[remoteId] = nil
        }
    }

    /// A fresh offer on an existing connection, so both ends agree on every
    /// lane again without dropping the call's audio.
    private func renegotiate(with remoteId: String) async {
        guard let peer = peers[remoteId], let audioTrack, let userId,
              peer.signalingState == .stable else { return }
        do {
            let offer = try await peer.makeOffer(audio: audioTrack, camera: localCameraTrack)
            broadcast(MeshSignal(type: "offer", from: userId, to: remoteId,
                                 sdp: CallSdp(type: offer.type.wireType, sdp: offer.sdp),
                                 client: MeshSignal.nativeClient))
        } catch {
            rescan(remoteId)
        }
    }

    // MARK: - Voice server

    /// Both of us are on the voice server, so we hear each other through it.
    private func viaSfu(_ remoteId: String) -> Bool {
        sfu != nil && members.first { $0.userId == remoteId }?.transport == "sfu"
    }

    /// Take a seat on the voice server. If that can't be done quickly, the
    /// room carries on over direct connections.
    private func openSfu(in room: VoiceRoom) async {
        guard let seat = makeSeat(in: room), let audioTrack else { return }
        let servers = iceServers
        let opened = await withDeadline(seconds: 8) { try? await seat.start(mic: audioTrack, iceServers: servers) }
        guard self.room == room else { seat.close(); return }
        if opened, seat.connectionState != .closed, seat.isSendingMic {
            sfu = seat
            await publishTracks(["audio"], in: room)
        } else {
            seat.close()
            struct Transport: Encodable { let transport: String }
            _ = try? await client.from("voice_presence").update(Transport(transport: "mesh"))
                .eq("channel_id", value: room.id).eq("user_id", value: userId ?? "").execute()
        }
    }

    private func makeSeat(in room: VoiceRoom) -> SfuSeat? {
        guard let factory else { return nil }
        let seat = SfuSeat(channelId: room.id, factory: factory)
        seat.onTrack = { [weak self] remoteId, name, track in
            guard let self else { return }
            self.attach(track, lane: name.lane, from: remoteId)
            if name == .audio { self.connectedPeerIds.insert(remoteId) }
        }
        seat.onTrackGone = { [weak self] remoteId, name in self?.detach(name.lane, from: remoteId) }
        seat.onState = { [weak self, weak seat] state in
            guard let self, let seat, self.sfu === seat else { return }
            self.watchSfu(seat, state, in: room)
        }
        return seat
    }

    /// Tell the room what I send, so they receive exactly that.
    private func publishTracks(_ tracks: [String], in room: VoiceRoom) async {
        struct Tracks: Encodable { let sfu_tracks: [String] }
        _ = try? await client.from("voice_presence").update(Tracks(sfu_tracks: tracks))
            .eq("channel_id", value: room.id).eq("user_id", value: userId ?? "").execute()
    }

    private func sendThroughSfu(_ name: SfuTrackName, _ track: RTCMediaStreamTrack?) {
        guard let sfu, let room else { return }
        Task {
            guard let tracks = try? await sfu.setTrack(name, track), self.sfu === sfu else { return }
            await publishTracks(tracks, in: room)
        }
    }

    /// Receive from everyone on the voice server. On a stage, only speakers.
    private func syncSfu() {
        guard let sfu, let userId else { return }
        let remotes = members.compactMap { member -> SfuRemote? in
            guard member.userId != userId, member.transport == "sfu", let session = member.sfuSessionId else { return nil }
            return SfuRemote(userId: member.userId, sessionId: session,
                             tracks: stage != nil && !member.stageSpeaker ? [] : member.sfuTracks)
        }
        Task { try? await sfu.sync(remotes) }
    }

    /// A lost link (a lift, wifi to mobile data) gets five seconds to recover
    /// by itself, then a fresh seat.
    private func watchSfu(_ seat: SfuSeat, _ state: RTCPeerConnectionState, in room: VoiceRoom) {
        sfuWatch?.cancel()
        sfuWatch = nil
        guard state == .failed || state == .disconnected else { return }
        sfuWatch = Task { [weak self, weak seat] in
            if state == .disconnected { try? await Task.sleep(for: .seconds(5)) }
            while let self, let seat, !Task.isCancelled, self.room == room, self.sfu === seat,
                  seat.connectionState != .connected {
                guard let fresh = self.makeSeat(in: room), let audioTrack = self.audioTrack else { return }
                let servers = await TurnService.shared.iceServers()
                let opened = await self.withDeadline(seconds: 10) { try? await fresh.start(mic: audioTrack, iceServers: servers) }
                guard !Task.isCancelled, self.room == room, self.sfu === seat else { fresh.close(); return }
                guard opened, fresh.isSendingMic else {
                    fresh.close()
                    try? await Task.sleep(for: .seconds(4))
                    continue
                }
                seat.close()
                self.sfu = fresh
                var tracks = ["audio"]
                if let camera = self.localCameraTrack { tracks = (try? await fresh.setTrack(.camera, camera)) ?? tracks }
                await self.publishTracks(tracks, in: room)
                self.syncSfu()
                return
            }
        }
    }

    /// One thing someone was sending stopped arriving.
    private func detach(_ lane: MeshLane, from remoteId: String) {
        switch lane {
        case .audio:
            remoteAudio[remoteId] = nil
            connectedPeerIds.remove(remoteId)
        case .screenAudio:
            remoteScreenAudio[remoteId] = nil
        case .camera:
            cameraTracks[remoteId] = nil
            frameWatchers["\(remoteId):camera"] = nil
            liveCameras.remove(remoteId)
        case .screen:
            screenTracks[remoteId] = nil
            frameWatchers["\(remoteId):screen"] = nil
            liveScreens.remove(remoteId)
        }
    }

    /// The room's order: anyone sharing a screen or camera first, then by who
    /// has been here longest. Nobody moves unless someone joins, leaves or
    /// starts or stops a video.
    static func ordered(_ members: [VoiceMember]) -> [VoiceMember] {
        members.sorted { a, b in
            let va = a.sfuTracks.contains { $0 == "camera" || $0 == "screen" }
            let vb = b.sfuTracks.contains { $0 == "camera" || $0 == "screen" }
            if va != vb { return va }
            return a.joinedAt == b.joinedAt ? a.userId < b.userId : a.joinedAt < b.joinedAt
        }
    }

    // MARK: - Presence

    private struct VoicePresenceRow: Codable {
        let channel_id: String
        let user_id: String
        var muted: Bool?
        var deafened: Bool?
        // Read only (nil, so never sent): the database keeps these out of
        // clients' hands.
        var stage_speaker: Bool? = nil
        var stage_invited: Bool? = nil
        var stage_hand_raised_at: String? = nil
        /// "sfu" or "mesh": how others reach this phone. Always sent on
        /// joining, since the row is upserted and would otherwise keep
        /// whatever the last device left there.
        var transport: String? = nil
        var sfu_session_id: String? = nil
        var sfu_tracks: [String]? = nil
        var joined_at: String? = nil

        func member(_ profile: Profile?) -> VoiceMember {
            VoiceMember(userId: user_id, profile: profile,
                        muted: muted ?? false, deafened: deafened ?? false,
                        stageSpeaker: stage_speaker ?? false, stageInvited: stage_invited ?? false,
                        handRaisedAt: stage_hand_raised_at, joinedAt: joined_at ?? "",
                        transport: transport, sfuSessionId: sfu_session_id, sfuTracks: sfu_tracks ?? [])
        }
    }

    private static let presenceColumns =
        "channel_id,user_id,muted,deafened,stage_speaker,stage_invited,stage_hand_raised_at,transport,sfu_session_id,sfu_tracks,joined_at"

    private struct GroupPresenceRow: Codable {
        let group_id: String
        let user_id: String
    }

    /// Takes my row out of a room I've left (by then `room` is already nil).
    private func removePresence(for room: VoiceRoom) async throws {
        guard let userId else { return }
        switch room {
        case .channel(let id, _, _, _, _):
            try await client.from("voice_presence").delete()
                .eq("channel_id", value: id).eq("user_id", value: userId).execute()
        case .group(let id, _, _):
            try await client.from("group_call_presence").delete()
                .eq("group_id", value: id).eq("user_id", value: userId).execute()
        }
    }

    private func writePresence(joining: Bool, sfu: Bool = false) async throws {
        guard let userId, let room else { return }
        switch room {
        case .channel(let id, _, _, _, _):
            if joining {
                try await client.from("voice_presence")
                    .upsert(VoicePresenceRow(channel_id: id, user_id: userId,
                                             muted: micMuted, deafened: deafened,
                                             transport: sfu ? "sfu" : "mesh", sfu_tracks: []))
                    .execute()
            } else {
                try await client.from("voice_presence").delete()
                    .eq("channel_id", value: id).eq("user_id", value: userId).execute()
            }
        case .group(let id, _, _):
            if joining {
                try await client.from("group_call_presence")
                    .upsert(GroupPresenceRow(group_id: id, user_id: userId)).execute()
            } else {
                try await client.from("group_call_presence").delete()
                    .eq("group_id", value: id).eq("user_id", value: userId).execute()
            }
        }
    }

    private func syncMuteState() async {
        guard let userId, case .channel(let id, _, _, _, _) = room else { return }
        struct Flags: Encodable { let muted: Bool; let deafened: Bool }
        _ = try? await client.from("voice_presence")
            .update(Flags(muted: micMuted, deafened: deafened))
            .eq("channel_id", value: id).eq("user_id", value: userId).execute()
        if let index = members.firstIndex(where: { $0.userId == userId }) {
            members[index].muted = micMuted
            members[index].deafened = deafened
        }
    }

    private func reloadMembers() async {
        guard let room else { return }
        guard let loaded = try? await Self.fetchMembers(of: room) else { return }
        guard self.room == room else { return }

        if await wasRemoved(from: room, loaded: loaded) {
            await leave()
            error = "You were removed from the voice channel."
            return
        }

        let previous = Set(members.map(\.userId))
        let now = Set(loaded.map(\.userId))
        if phase == .connected, !previous.isEmpty, stage == nil {
            if now.subtracting(previous).subtracting([userId ?? ""]).isEmpty == false {
                CallSounds.shared.playJoin()
            }
        }
        ringingIds.subtract(now)
        let wasSpeaker = canSpeak
        members = loaded
        syncSfu()

        if stage != nil, case .channel(let id, _, _, _, _) = room, let userId {
            if let fresh = await Self.fetchStage(channelId: id, userId: userId, moderator: stage?.isModerator),
               self.room == room {
                stage = fresh
            }
            // Moved back to the audience: the mic closes, and stays shut
            // when they're next brought up until they unmute.
            if wasSpeaker && !canSpeak {
                micMuted = true
                Task { await syncMuteState() }
                if cameraOn { toggleCamera() }
            }
            audioTrack?.isEnabled = transmitting
            applyRemoteAudio()
        }
    }

    /// Kicked, banned or disconnected from a stage: our row is gone though
    /// we never left. Checked against the table itself, not the live view,
    /// so a few missed heartbeats can't hang anyone up.
    private func wasRemoved(from room: VoiceRoom, loaded: [VoiceMember]) async -> Bool {
        guard case .channel(let id, _, _, _, _) = room, let userId, phase == .connected,
              let connectedAt, Date().timeIntervalSince(connectedAt) > 5,
              !loaded.contains(where: { $0.userId == userId }) else { return false }
        struct Row: Decodable { let user_id: String }
        guard let rows: [Row] = try? await client.from("voice_presence").select("user_id")
            .eq("channel_id", value: id).eq("user_id", value: userId).execute().value else { return false }
        return rows.isEmpty && self.room == room
    }

    // MARK: - Stage

    /// The stage's state, or nil when the channel isn't a stage.
    static func fetchStage(channelId: String, userId: String, moderator: Bool? = nil) async -> StageInfo? {
        struct Row: Decodable {
            let is_stage: Bool?
            let stage_topic: String?
            let stage_started_at: String?
            let stage_requests_enabled: Bool?
        }
        let client = SupabaseManager.client
        guard let rows: [Row] = try? await client.from("channels").select("*")
            .eq("id", value: channelId).limit(1).execute().value,
              let row = rows.first, row.is_stage == true else { return nil }
        var isModerator = moderator ?? false
        if moderator == nil {
            struct Args: Encodable { let p_channel_id: String; let p_user_id: String }
            isModerator = (try? await client.rpc("is_stage_moderator",
                                                 params: Args(p_channel_id: channelId, p_user_id: userId))
                .execute().value as Bool) ?? false
        }
        return StageInfo(topic: row.stage_topic, startedAt: row.stage_started_at,
                         requestsEnabled: row.stage_requests_enabled ?? true, isModerator: isModerator)
    }

    private struct StageArgs: Encodable {
        let p_channel_id: String
        var p_user_id: String? = nil
        var p_topic: String? = nil
        var p_raised: Bool? = nil
        var p_accept: Bool? = nil
        var p_enabled: Bool? = nil
    }

    /// Runs one of the stage functions (they check who may do what) and
    /// refreshes. Returns the database's message when it refuses.
    @discardableResult
    private func stageCall(_ fn: String, _ args: (String) -> StageArgs) async -> String? {
        guard case .channel(let id, _, _, _, _) = room, stage != nil else { return nil }
        do {
            try await client.rpc(fn, params: args(id)).execute()
        } catch {
            let message = (error as? PostgrestError)?.message ?? "Something went wrong. Try again."
            self.error = message
            return message
        }
        await reloadMembers()
        return nil
    }

    func startStage(topic: String) async {
        await stageCall("stage_start") { StageArgs(p_channel_id: $0, p_topic: topic) }
    }

    func endStage() async {
        await stageCall("stage_end") { StageArgs(p_channel_id: $0) }
    }

    func setHandRaised(_ raised: Bool) async {
        await stageCall("stage_raise_hand") { StageArgs(p_channel_id: $0, p_raised: raised) }
    }

    /// Inviting yourself (as a moderator) puts you straight on stage.
    func inviteToSpeak(_ memberId: String) async {
        await stageCall("stage_invite") { StageArgs(p_channel_id: $0, p_user_id: memberId) }
    }

    func respondToInvite(accept: Bool) async {
        await stageCall("stage_respond_invite") { StageArgs(p_channel_id: $0, p_accept: accept) }
    }

    /// Yourself, or (moderators) anyone. Also dismisses a raised hand.
    func moveToAudience(_ memberId: String) async {
        await stageCall("stage_move_to_audience") { StageArgs(p_channel_id: $0, p_user_id: memberId) }
    }

    func disconnectFromStage(_ memberId: String) async {
        await stageCall("stage_disconnect") { StageArgs(p_channel_id: $0, p_user_id: memberId) }
    }

    func setStageRequests(_ enabled: Bool) async {
        await stageCall("stage_set_requests") { StageArgs(p_channel_id: $0, p_enabled: enabled) }
    }

    /// Who is in a room, for the lobby and the channel list as well as the
    /// stage. Server voice reads `voice_presence_live`, which hides rows whose
    /// client stopped heartbeating (the old direct read showed people who had
    /// closed the app hours earlier).
    static func fetchMembers(of room: VoiceRoom) async throws -> [VoiceMember] {
        let client = SupabaseManager.client
        switch room {
        case .channel(let id, _, _, _, _):
            let rows: [VoicePresenceRow] = try await client.from("voice_presence_live")
                .select(presenceColumns)
                .eq("channel_id", value: id).order("joined_at").execute().value
            let profiles = try await fetchProfiles(rows.map(\.user_id))
            return ordered(rows.map { $0.member(profiles[$0.user_id]) })
        case .group(let id, _, _):
            let rows: [GroupPresenceRow] = try await client.from("group_call_presence")
                .select("group_id,user_id").eq("group_id", value: id).execute().value
            let profiles = try await fetchProfiles(rows.map(\.user_id))
            return rows.map { VoiceMember(userId: $0.user_id, profile: profiles[$0.user_id]) }
        }
    }

    /// Occupants of several voice channels in one round trip, for a server's
    /// channel list.
    static func occupants(channelIds: [String]) async -> [String: [VoiceMember]] {
        guard !channelIds.isEmpty else { return [:] }
        let client = SupabaseManager.client
        guard let rows: [VoicePresenceRow] = try? await client.from("voice_presence_live")
            .select(presenceColumns)
            .in("channel_id", values: channelIds).order("joined_at").execute().value else { return [:] }
        let profiles = (try? await fetchProfiles(rows.map(\.user_id))) ?? [:]
        var byChannel: [String: [VoiceMember]] = [:]
        for row in rows {
            byChannel[row.channel_id, default: []].append(row.member(profiles[row.user_id]))
        }
        return byChannel.mapValues(ordered)
    }

    private static func fetchProfiles(_ ids: [String]) async throws -> [String: Profile] {
        guard !ids.isEmpty else { return [:] }
        let profiles: [Profile] = try await SupabaseManager.client.from("profiles")
            .select().in("id", values: Array(Set(ids))).execute().value
        return Dictionary(uniqueKeysWithValues: profiles.map { ($0.id, $0) })
    }

    // MARK: - Background loops

    private func startLoops() {
        guard let room else { return }

        // Presence: react to joins/leaves immediately, with a slow poll as a
        // safety net for a dropped realtime connection.
        let (table, filter): (String, String) = {
            switch room {
            case .channel(let id, _, _, _, _): return ("voice_presence", "channel_id=eq.\(id)")
            case .group(let id, _, _): return ("group_call_presence", "group_id=eq.\(id)")
            }
        }()
        loops.append(Task { [weak self] in
            let (channel, stream) = await RealtimeService.observeChanges(table: table, filter: filter)
            await MainActor.run { self?.presenceChannel = channel }
            for await _ in stream {
                guard !Task.isCancelled else { break }
                await self?.reloadMembers()
            }
        })
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                await self?.reloadMembers()
            }
        })

        // Heartbeat, so `voice_presence_live` keeps showing us. Group presence
        // has no heartbeat on the web either.
        if case .channel(let id, _, _, _, _) = room {
            loops.append(Task { [weak self] in
                while !Task.isCancelled {
                    _ = try? await self?.client.rpc("touch_voice_presence", params: ["p_channel": id]).execute()
                    try? await Task.sleep(nanoseconds: 30_000_000_000)
                }
            })
        }

        // Speaking indicators and live-video detection.
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 400_000_000)
                await self?.sampleLevels()
                self?.sampleVideo()
            }
        })

        // Heal: offer to anyone present with no connection. The grace period
        // lets a newcomer's own offer arrive first, as it normally will.
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                await self?.reconcile()
            }
        })
    }

    private func reconcile() async {
        guard let userId, phase == .connected else { return }
        for member in members where member.userId != userId {
            if viaSfu(member.userId) {
                // Moved onto the voice server: the direct link is spare.
                peers.removeValue(forKey: member.userId)?.close()
                continue
            }
            if let peer = peers[member.userId] {
                let stuck = peer.connectionState != .connected
                    && Date().timeIntervalSince(peer.createdAt) > 20
                if stuck {
                    dropPeer(member.userId)
                } else {
                    if peer.connectionState == .connected { rescan(member.userId) }
                    continue
                }
            }
            await offer(to: member.userId)
        }
        // Anyone connected who is no longer listed as present has gone.
        let present = Set(members.map(\.userId))
        for remoteId in peers.keys where !present.contains(remoteId) {
            if let peer = peers[remoteId], Date().timeIntervalSince(peer.createdAt) > 8 {
                dropPeer(remoteId)
            }
        }
    }

    private func sampleLevels() async {
        guard let userId else { return }
        var next: Set<String> = []
        var mine = 0.0
        for (remoteId, peer) in peers {
            if await peer.inboundAudioLevel() > 0.04 { next.insert(remoteId) }
            if !micMuted { mine = max(mine, await peer.outboundAudioLevel()) }
        }
        if let sfu {
            let levels = await sfu.audioLevels()
            for (remoteId, level) in levels.others where level > 0.04 { next.insert(remoteId) }
            if !micMuted { mine = max(mine, levels.mine) }
        }
        if mine > 0.04 { next.insert(userId) }
        if next != speaking { speaking = next }
    }

    private func sampleVideo() {
        var cameras: Set<String> = []
        var screens: Set<String> = []
        for (key, watcher) in frameWatchers where watcher.isLive {
            let parts = key.split(separator: ":")
            guard parts.count == 2 else { continue }
            if parts[1] == "camera" { cameras.insert(String(parts[0])) } else { screens.insert(String(parts[0])) }
        }
        if cameras != liveCameras { liveCameras = cameras }
        if screens != liveScreens { liveScreens = screens }
    }

    // MARK: - Soundboard

    /// The space a voice room belongs to (soundboards are per space).
    var soundboardServerId: String? {
        if case .channel(_, _, let serverId, _, _) = room { return serverId }
        return nil
    }

    @ObservationIgnored private var clipPlayers: [AVPlayer] = []
    @ObservationIgnored private var recentClips: [String: [Date]] = [:]

    /// Only clips from the space soundboard bucket are ever played (the
    /// web's `isSoundboardUrl`).
    static func isSoundboardURL(_ url: String) -> Bool {
        let base = AppConfig.supabaseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            + "/storage/v1/object/public/server-sounds/"
        return url.count <= 2048 && url.hasPrefix(base) && !url.contains("..")
    }

    /**
     Play a clip to the room. As on the web, a clip is an event, not part of
     the microphone: everyone in the channel plays it themselves (and can
     skip it by deafening), so this announces it and plays it here.
     */
    func playSoundboard(_ url: String) {
        guard let userId, isActive, Self.isSoundboardURL(url) else { return }
        broadcast(MeshSignal(type: "soundboard", from: userId, url: url, client: MeshSignal.nativeClient))
        playClip(url)
    }

    private func receiveSoundboard(from remoteId: String, url: String) {
        guard !deafened, Self.isSoundboardURL(url) else { return }
        // At most 4 clips per person in 3 seconds, however fast they are sent.
        let now = Date()
        var times = (recentClips[remoteId] ?? []).filter { now.timeIntervalSince($0) < 3 }
        guard times.count < 4 else { return }
        times.append(now)
        recentClips[remoteId] = times
        playClip(url)
    }

    private func playClip(_ link: String) {
        guard let url = URL(string: link) else { return }
        let player = AVPlayer(url: url)
        clipPlayers.removeAll { $0.timeControlStatus == .paused && $0.currentItem?.currentTime() != .zero }
        clipPlayers.append(player)
        if clipPlayers.count > 8 { clipPlayers.removeFirst() }
        player.play()
    }

    // MARK: - Rings

    private func receiveRing(_ signal: MeshSignal) {
        guard let groupId = signal.groupId, signal.from != userId, !isIn(groupId) else { return }
        let ring = GroupRing(groupId: groupId, groupName: signal.groupName ?? "Group call",
                             callerName: signal.callerName ?? "Someone", fromId: signal.from)
        incomingRing = ring
        CallHaptics.shared.startRingVibration()
        Task {
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            if incomingRing == ring { incomingRing = nil }
            CallHaptics.shared.stop()
        }
    }

    private func sendRing(_ ring: MeshSignal, to memberId: String) async {
        let channel = client.channel("call-user:\(memberId)") { config in
            config.broadcast.acknowledgeBroadcasts = true
        }
        await channel.subscribe()
        try? await channel.broadcast(event: "group-call", message: ring)
        await client.removeChannel(channel)
    }

    // MARK: - Camera

    private func startCamera() {
        guard let factory,
              let device = RTCCameraVideoCapturer.captureDevices().first(where: { $0.position == .front })
                ?? RTCCameraVideoCapturer.captureDevices().first else {
            error = "No camera is available."
            return
        }
        let source = factory.videoSource()
        let track = factory.videoTrack(with: source, trackId: "cam-\(UUID().uuidString.prefix(8))")
        let capturer = RTCCameraVideoCapturer(delegate: source)

        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        let format = formats.min { a, b in
            let da = a.formatDescription.dimensions, db = b.formatDescription.dimensions
            return abs(Int(da.width) - 640) + abs(Int(da.height) - 480)
                < abs(Int(db.width) - 640) + abs(Int(db.height) - 480)
        }
        guard let format else { return }
        let fps = min(max(Int(format.videoSupportedFrameRateRanges.first?.maxFrameRate ?? 30), 15), 30)

        cameraSource = source
        self.capturer = capturer
        localCameraTrack = track
        cameraOn = true
        capturer.startCapture(with: device, format: format, fps: fps) { [weak self] error in
            guard error != nil else { return }
            DispatchQueue.main.async { self?.stopCamera() }
        }
        for peer in peers.values { peer.setTrack(track, on: .camera) }
        sendThroughSfu(.camera, track)
    }

    private func stopCamera() {
        capturer?.stopCapture()
        capturer = nil
        cameraSource = nil
        localCameraTrack = nil
        cameraOn = false
    }

    // MARK: - Permissions

    private func microphoneAllowed() async -> Bool {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: return true
        case .denied: return false
        default:
            return await withCheckedContinuation { cont in
                AVAudioApplication.requestRecordPermission { cont.resume(returning: $0) }
            }
        }
    }
}

/// Notices whether a video track is delivering frames. The web switches a
/// camera off by replacing the track with nothing, so the receiving track
/// never ends — it just goes quiet. Frames are the only reliable signal.
final class FrameWatcher: NSObject, RTCVideoRenderer {
    private let lock = NSLock()
    private var lastFrame: Date = .distantPast

    var isLive: Bool {
        lock.lock(); defer { lock.unlock() }
        return Date().timeIntervalSince(lastFrame) < 1.5
    }

    func setSize(_ size: CGSize) {}

    func renderFrame(_ frame: RTCVideoFrame?) {
        guard frame != nil else { return }
        lock.lock(); lastFrame = Date(); lock.unlock()
    }
}
