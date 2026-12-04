import Foundation
import Supabase
import WebRTC

/// What someone can send through the voice server. Same names as the web.
enum SfuTrackName: String, CaseIterable {
    case audio, camera, screen, screenaudio

    var lane: MeshLane {
        switch self {
        case .audio: return .audio
        case .camera: return .camera
        case .screen: return .screen
        case .screenaudio: return .screenAudio
        }
    }
}

/// Someone else on the voice server, and what they're sending.
struct SfuRemote: Equatable {
    let userId: String
    let sessionId: String
    let tracks: [String]
}

/// This phone's seat on the voice server (Cloudflare Realtime); the port of
/// the web's `src/lib/voice-sfu.ts`.
///
/// One connection carries the whole room: our mic goes up once and everyone
/// else comes down the same link. Joining used to mean building a separate
/// connection to each person, so people became audible one at a time.
///
/// Every change is an SDP exchange through `/api/voice/sfu`, and two exchanges
/// must never overlap, so each operation waits for the one before it.
@MainActor
final class SfuSeat: NSObject {
    var onTrack: (String, SfuTrackName, RTCMediaStreamTrack) -> Void = { _, _, _ in }
    var onTrackGone: (String, SfuTrackName) -> Void = { _, _ in }
    var onState: (RTCPeerConnectionState) -> Void = { _ in }

    private struct Pull: Hashable {
        let userId: String
        let sessionId: String
        let name: SfuTrackName
    }

    private let channelId: String
    private let factory: RTCPeerConnectionFactory
    private var pc: RTCPeerConnection?
    private var tail: Task<Void, Never>?
    private var senders: [SfuTrackName: RTCRtpTransceiver] = [:]
    private var sending: Set<SfuTrackName> = []
    /// What we receive, and the mid the server put it on.
    private var pulled: [Pull: String] = [:]
    private var lastRemotes: [SfuRemote] = []
    private var retry: Task<Void, Never>?
    private var retryDelay: Double = 1.5
    private var closed = false

    init(channelId: String, factory: RTCPeerConnectionFactory) {
        self.channelId = channelId
        self.factory = factory
    }

    var connectionState: RTCPeerConnectionState { pc?.connectionState ?? .closed }
    var isSendingMic: Bool { sending.contains(.audio) }

    // MARK: - Availability

    private static var enabled: Bool?

    /// Whether the server has the voice relay set up. Asked once per launch.
    static func available() async -> Bool {
        if let enabled { return enabled }
        struct Reply: Decodable { let enabled: Bool? }
        var request = URLRequest(url: endpoint)
        request.timeoutInterval = 4
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let reply = try? JSONDecoder().decode(Reply.self, from: data) else { return false }
        enabled = reply.enabled == true
        return reply.enabled == true
    }

    private static var endpoint: URL { AppConfig.webAppURL.appendingPathComponent("api/voice/sfu") }

    // MARK: - Operations

    /// Open the session and start sending the microphone.
    func start(mic: RTCAudioTrack, iceServers: [RTCIceServer]) async throws {
        try await run { [self] in
            _ = try await api("session")
            guard !closed else { throw CancellationError() }
            let config = RTCConfiguration()
            config.sdpSemantics = .unifiedPlan
            config.bundlePolicy = .maxBundle
            config.iceServers = iceServers
            guard let pc = factory.peerConnection(
                with: config,
                constraints: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil),
                delegate: self) else { throw Self.failure("Couldn't open the voice connection.") }
            self.pc = pc
            try await push(.audio, mic)
        }
    }

    /// Send, swap or stop one of our tracks. Returns what we send now.
    func setTrack(_ name: SfuTrackName, _ track: RTCMediaStreamTrack?) async throws -> [String] {
        try await run { [self] in
            if let existing = senders[name] {
                // It stays published; an empty sender goes quiet, and others
                // stop pulling it once it leaves our `sfu_tracks`.
                existing.sender.track = track
                if track == nil { sending.remove(name) } else { sending.insert(name) }
            } else if let track {
                try await push(name, track)
            }
            return SfuTrackName.allCases.filter(sending.contains).map(\.rawValue)
        }
    }

    /// Receive exactly what the room is sending, and let go of what stopped.
    func sync(_ remotes: [SfuRemote]) async throws {
        lastRemotes = remotes
        try await run { [self] in
            guard pc != nil, !closed else { return }
            var want: Set<Pull> = []
            for remote in remotes {
                for track in remote.tracks {
                    guard let name = SfuTrackName(rawValue: track) else { continue }
                    want.insert(Pull(userId: remote.userId, sessionId: remote.sessionId, name: name))
                }
            }
            let gone = pulled.filter { !want.contains($0.key) }
            if !gone.isEmpty { await stopPulling(gone) }

            let fresh = want.filter { pulled[$0] == nil }
            guard !fresh.isEmpty else { return }
            do {
                try await pull(Array(fresh))
            } catch {
                // One that failed half way must not stay marked as received.
                for item in fresh where pulled.removeValue(forKey: item) != nil {
                    onTrackGone(item.userId, item.name)
                }
                retrySoon()
                throw error
            }
        }
    }

    func close() {
        closed = true
        retry?.cancel()
        retry = nil
        pc?.delegate = nil
        pc?.close()
        pc = nil
        pulled = [:]
        senders = [:]
    }

    /// Our mic's level and everyone else's (0...1), from one stats read.
    func audioLevels() async -> (mine: Double, others: [String: Double]) {
        guard let pc else { return (0, [:]) }
        let micMids = Dictionary(uniqueKeysWithValues: pulled.filter { $0.key.name == .audio }.map { ($0.value, $0.key.userId) })
        return await withCheckedContinuation { cont in
            pc.statistics { report in
                var mine = 0.0
                var others: [String: Double] = [:]
                for stat in report.statistics.values where (stat.values["kind"] as? String) == "audio" {
                    let level = (stat.values["audioLevel"] as? NSNumber)?.doubleValue ?? 0
                    if stat.type == "media-source" {
                        mine = max(mine, level)
                    } else if stat.type == "inbound-rtp", let mid = stat.values["mid"] as? String, let id = micMids[mid] {
                        others[id] = max(others[id] ?? 0, level)
                    }
                }
                cont.resume(returning: (mine, others))
            }
        }
    }

    // MARK: - Exchanges (only ever called from inside `run`)

    private func push(_ name: SfuTrackName, _ track: RTCMediaStreamTrack) async throws {
        guard let pc else { return }
        let options = RTCRtpTransceiverInit()
        options.direction = .sendOnly
        guard let transceiver = pc.addTransceiver(with: track, init: options) else {
            throw Self.failure("Couldn't send your audio.")
        }
        if track.kind == kRTCMediaStreamTrackKindVideo { preferVP8(transceiver) }
        senders[name] = transceiver
        let offer = try await describe { pc.offer(for: Self.noConstraints, completionHandler: $0) }
        try await apply(offer, local: true)
        let reply = try await api("push", Body(
            offer: .init(type: "offer", sdp: pc.localDescription?.sdp ?? offer.sdp),
            tracks: [.init(mid: transceiver.mid, trackName: name.rawValue)]))
        if let answer = reply.sessionDescription { try await apply(answer.rtc, local: false) }
        sending.insert(name)
    }

    private func pull(_ fresh: [Pull]) async throws {
        guard let pc else { return }
        let reply = try await api("pull", Body(tracks: fresh.map { .init(trackName: $0.name.rawValue, userId: $0.userId) }))
        var arrived: [(Pull, String)] = []
        var failed = false
        for track in reply.tracks ?? [] {
            guard let item = fresh.first(where: { $0.sessionId == track.sessionId && $0.name.rawValue == track.trackName }) else { continue }
            // Its owner hasn't finished publishing yet: ask again shortly.
            guard track.errorCode == nil, let mid = track.mid else { failed = true; continue }
            pulled[item] = mid
            arrived.append((item, mid))
        }
        if reply.requiresImmediateRenegotiation == true, let offer = reply.sessionDescription {
            try await apply(offer.rtc, local: false)
            let answer = try await describe { pc.answer(for: Self.noConstraints, completionHandler: $0) }
            try await apply(answer, local: true)
            _ = try await api("renegotiate", Body(answer: .init(type: "answer", sdp: pc.localDescription?.sdp ?? answer.sdp)))
        }
        // Handed over from here rather than the delegate, so a track can't
        // arrive before we know whose it is.
        for (item, mid) in arrived {
            if let track = pc.transceivers.first(where: { $0.mid == mid })?.receiver.track {
                onTrack(item.userId, item.name, track)
            }
        }
        if failed { retrySoon() } else { retryDelay = 1.5 }
    }

    private func stopPulling(_ gone: [Pull: String]) async {
        guard let pc else { return }
        for (item, mid) in gone {
            pulled[item] = nil
            onTrackGone(item.userId, item.name)
            pc.transceivers.first { $0.mid == mid }?.stopInternal()
        }
        do {
            let offer = try await describe { pc.offer(for: Self.noConstraints, completionHandler: $0) }
            try await apply(offer, local: true)
            let reply = try await api("close", Body(
                offer: .init(type: "offer", sdp: pc.localDescription?.sdp ?? offer.sdp), mids: Array(gone.values)))
            if let answer = reply.sessionDescription { try await apply(answer.rtc, local: false) }
        } catch {
            // They left and their session went with them: nothing to undo.
            if pc.signalingState == .haveLocalOffer {
                try? await apply(RTCSessionDescription(type: .rollback, sdp: ""), local: true)
            }
        }
    }

    /// Backs off while it keeps failing, so someone who just left can't have
    /// us asking for their audio over and over.
    private func retrySoon() {
        guard retry == nil, !closed else { return }
        let delay = retryDelay
        retryDelay = min(delay * 2, 20)
        retry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, !Task.isCancelled else { return }
            self.retry = nil
            try? await self.sync(self.lastRemotes)
        }
    }

    /// Every phone and browser can decode VP8; not all decode the H.264
    /// profile an iPhone would otherwise choose, and here one stream serves
    /// the whole room.
    private func preferVP8(_ transceiver: RTCRtpTransceiver) {
        let codecs = factory.rtpSenderCapabilities(forKind: kRTCMediaStreamTrackKindVideo).codecs
        let vp8 = codecs.filter { $0.name.uppercased() == "VP8" }
        guard !vp8.isEmpty else { return }
        try? transceiver.setCodecPreferences(vp8 + codecs.filter { $0.name.uppercased() != "VP8" }, error: ())
    }

    // MARK: - Plumbing

    private func run<T>(_ work: @escaping @MainActor () async throws -> T) async throws -> T {
        let previous = tail
        let task = Task { @MainActor in
            await previous?.value
            return try await work()
        }
        tail = Task { _ = await task.result }
        // Giving up on the caller's side gives up on the request too, so a
        // stuck voice server can't hold someone's join.
        return try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
    }

    private struct Sdp: Codable {
        let type: String
        let sdp: String
        var rtc: RTCSessionDescription {
            RTCSessionDescription(type: type == "offer" ? .offer : .answer, sdp: sdp)
        }
    }

    private struct Body: Encodable {
        struct Track: Encodable {
            var mid: String?
            var trackName: String
            var userId: String?
        }
        var action = ""
        var channelId = ""
        var offer: Sdp?
        var answer: Sdp?
        var tracks: [Track]?
        var mids: [String]?
    }

    private struct Reply: Decodable {
        struct Track: Decodable {
            let mid: String?
            let trackName: String?
            let sessionId: String?
            let errorCode: String?
        }
        let error: String?
        let errorDescription: String?
        let sessionDescription: Sdp?
        let requiresImmediateRenegotiation: Bool?
        let tracks: [Track]?
    }

    private func api(_ action: String, _ body: Body = Body()) async throws -> Reply {
        var body = body
        body.action = action
        body.channelId = channelId
        var request = URLRequest(url: Self.endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(try await SupabaseManager.client.auth.session.accessToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await URLSession.shared.data(for: request)
        let reply = try? JSONDecoder().decode(Reply.self, from: data)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status), let reply else {
            throw Self.failure(reply?.error ?? reply?.errorDescription ?? "Voice server error (\(status))")
        }
        return reply
    }

    private static let noConstraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "SfuSeat", code: -1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private func describe(
        _ body: (@escaping (RTCSessionDescription?, Error?) -> Void) -> Void
    ) async throws -> RTCSessionDescription {
        try await withCheckedThrowingContinuation { cont in
            body { description, error in
                if let description { cont.resume(returning: description) }
                else { cont.resume(throwing: error ?? Self.failure("No session description.")) }
            }
        }
    }

    private func apply(_ description: RTCSessionDescription, local: Bool) async throws {
        guard let pc else { throw CancellationError() }
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            let done: (Error?) -> Void = { error in
                if let error { cont.resume(throwing: error) } else { cont.resume() }
            }
            if local { pc.setLocalDescription(description, completionHandler: done) }
            else { pc.setRemoteDescription(description, completionHandler: done) }
        }
    }
}

extension SfuSeat: RTCPeerConnectionDelegate {
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        Task { @MainActor [weak self] in self?.onState(newState) }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}
