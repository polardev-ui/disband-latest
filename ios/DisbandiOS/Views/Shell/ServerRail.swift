import SwiftUI

/// What the Home panel is showing: the inbox, or one server.
enum SpaceSelection: Hashable {
    case inbox
    case server(String)
}

/// A DM or group with unread messages, shown on the rail like the desktop.
struct RailConversation: Identifiable {
    let id: String
    let name: String
    let avatarUrl: String?
    let unread: Int
    let open: () -> Void
}

/// The vertical strip of spaces on Home's left edge — the same model as the
/// desktop rail. Inbox on top, then servers, then create / discover.
struct ServerRail: View {
    let servers: [Server]
    @Binding var selection: SpaceSelection
    var inboxUnread: Int
    /// Conversations with new messages, under the inbox button.
    var unreadConversations: [RailConversation] = []
    /// The server whose voice channel you're connected to, if any.
    var voiceServerId: String?
    /// Servers with a channel you haven't read: the small white pill.
    var unreadServerIds: Set<String> = []
    /// Unread mentions per space: the red count, as on desktop.
    var serverMentions: [String: Int] = [:]
    var onCreate: () -> Void
    var onDiscover: () -> Void

    /// Live Catalysts per space, for the level seal in each icon's corner.
    @State private var catalysts: [String: Int] = [:]
    /// Folders and the order of spaces, as arranged on the desktop.
    @State private var folders: [ServerFolders.Folder] = []
    @State private var listState: [ServerFolders.Slot] = []
    @State private var openFolders: Set<String> = []

    /// A space being held, and where the finger is on the rail.
    @State private var held: HeldSpace?
    @State private var tiles = RailTiles()
    @State private var menuFor: Server?
    /// Counts scrolling steps while a space is held at the rail's edge.
    @State private var scrolled = 0
    @Environment(AppState.self) private var app

    var body: some View {
        let drop = drop
        return ScrollViewReader { scroll in
            rail(drop)
                .scrollDisabled(held != nil)
                .coordinateSpace(.named(Self.space))
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { tiles.rail = $0 }
                .overlay(alignment: .topLeading) { heldIcon(drop) }
                .task(id: scrollStep) {
                    guard let step = scrollStep else { return }
                    while !Task.isCancelled, let next = tiles.next(step) {
                        withAnimation(.linear(duration: 0.22)) {
                            scroll.scrollTo(next, anchor: UnitPoint(x: 0.5, y: step < 0 ? 0.1 : 0.78))
                        }
                        try? await Task.sleep(for: .milliseconds(240))
                        scrolled += 1
                    }
                }
        }
        .onChange(of: held?.server.id) { _, id in if id != nil { Haptics.soft() } }
        .onChange(of: drop) { _, target in if target != nil { Haptics.select() } }
        .drawerMenu(menuFor?.name, isPresented: Binding(get: { menuFor != nil }, set: { if !$0 { menuFor = nil } })) {
            if let server = menuFor {
                // The web's "Mark as read": every channel and every
                // ping in the space, on every device.
                Button {
                    ChannelUnreadStore.shared.markServerRead(server.id)
                } label: {
                    Label("Mark as Read", systemImage: "checkmark.message")
                }
                .disabled((serverMentions[server.id] ?? 0) == 0 && !unreadServerIds.contains(server.id))
            }
        }
    }

    private func rail(_ drop: ServerFolders.Drop?) -> some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 10) {
                railButton(selected: selection == .inbox, label: "Messages") {
                    selection = .inbox
                } icon: {
                    ZStack {
                        Rectangle().fill(Brand.accent.gradient)
                        Image(systemName: "bubble.left.and.bubble.right.fill")
                            .font(.system(size: 19, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                } badge: {
                    UnreadDot(count: inboxUnread)
                }

                // Each conversation with something new, as its own picture,
                // one tap from opening it — as on desktop.
                ForEach(unreadConversations) { convo in
                    railButton(selected: false, label: "\(convo.name), \(convo.unread) unread") {
                        convo.open()
                    } icon: {
                        RemoteImage(url: convo.avatarUrl, contentMode: .fill) {
                            ZStack {
                                Color(seed: convo.id)
                                Text(Self.initials(convo.name))
                                    .font(.system(size: 15, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                        }
                    } badge: {
                        UnreadDot(count: convo.unread)
                    }
                    .transition(.scale.combined(with: .opacity))
                }

                Squircle()
                    .fill(Brand.divider)
                    .frame(width: 26, height: 2)
                    .padding(.vertical, 2)

                ForEach(layout.top) { server in serverButton(server, drop) }
                ForEach(layout.folders, id: \.folder.id) { entry in
                    folderView(entry.folder, entry.servers, drop)
                }

                // Making a space or joining one with an invite: one sheet does both.
                Button(action: onCreate) { utilityIcon("plus", tint: Brand.online) }
                    .accessibilityLabel("Add a space")

                Button(action: onDiscover) { utilityIcon("safari.fill", tint: Brand.accent) }
                    .accessibilityLabel("Discover spaces")
            }
            .padding(.vertical, 12)
            .animation(.snappy, value: unreadConversations.map(\.id))
            // Room for the floating dock to sit over the end of the list.
            .padding(.bottom, 90)
            .background { RailHold(canBegin: { tiles.held(at: $0) != nil }, onChange: hold) }
        }
        .frame(width: 72)
        .task(id: servers.map(\.id)) {
            if let loaded = await ServerFolders.load() {
                folders = loaded.folders
                listState = loaded.slots
            }
        }
        .task(id: servers.map(\.id)) {
            if let counts = try? await DatabaseService.catalystCounts(serverIds: servers.map(\.id)) {
                catalysts = counts
            }
        }
    }

    @ViewBuilder private func serverButton(_ server: Server, _ drop: ServerFolders.Drop?) -> some View {
        let isSelected = selection == .server(server.id)
        let pings = serverMentions[server.id] ?? 0
        railButton(selected: isSelected, unread: unreadServerIds.contains(server.id),
                   label: pings > 0 ? "\(server.name), \(pings) mention\(pings == 1 ? "" : "s")"
                       : unreadServerIds.contains(server.id) ? "\(server.name), unread messages" : server.name) {
            guard !tiles.holding else { return }
            selection = .server(server.id)
        } icon: {
            spaceIcon(server)
        } badge: {
            if voiceServerId == server.id {
                Image(systemName: "speaker.wave.2.fill")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 18, height: 18)
                    .background(Brand.online, in: Circle())
                    .overlay(Circle().stroke(Brand.background, lineWidth: 2.5))
                    .offset(x: 3, y: 3)
            } else if pings > 0 {
                UnreadDot(count: pings)
            } else if let kind = ServerBadgeKind.of(verified: server.verified, partner: server.partner,
                                                    catalysts: catalysts[server.id] ?? 0) {
                // The same seal the desktop shows beside a space's
                // name: Verified, Partner, or its Catalyst level.
                ServerBadgeView(kind: kind, size: 16)
                    .background(Circle().fill(Brand.background).padding(-2))
                    .offset(x: 3, y: 3)
            }
        }
        .id(server.id)
        .opacity(held?.server.id == server.id && held?.moving == true ? 0.3 : 1)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { tiles.frames[server.id] = $0 }
        .onDisappear { tiles.frames[server.id] = nil }
        .accessibilityAction(named: "More actions") { menuFor = server }
        .accessibilityAction(named: "Move up") { nudge(server, by: -1) }
        .accessibilityAction(named: "Move down") { nudge(server, by: 1) }
    }

    // MARK: - Moving spaces

    private static let space = "rail"

    /// Press and hold lifts a space: drag it to move it, or let go for its menu.
    private func hold(_ state: UIGestureRecognizer.State, at point: CGPoint) {
        switch state {
        case .began:
            guard let id = tiles.held(at: point), let server = servers.first(where: { $0.id == id }) else { return }
            held = HeldSpace(server: server, start: point, y: point.y - tiles.rail.minY)
            tiles.holding = true
        case .changed:
            held?.drag(to: point, y: point.y - tiles.rail.minY)
        case .ended:
            if let last = held {
                if !last.moving { menuFor = last.server }
                else if let target = dropTarget(last) { move(last.server, to: target) }
            }
            letGo()
        default:
            letGo()
        }
    }

    private func letGo() {
        held = nil
        // After the button underneath has had its say about this touch.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { tiles.holding = false }
    }

    /// Where the held space would land.
    private var drop: ServerFolders.Drop? {
        _ = scrolled  // scrolling under a still finger changes it too
        return held.flatMap(dropTarget)
    }

    private func dropTarget(_ held: HeldSpace) -> ServerFolders.Drop? {
        guard held.moving, let tile = tiles.nearest(held.y) else { return nil }
        if let folder = layout.folders.first(where: { Self.tileID($0.folder) == tile.id })?.folder {
            // Just above the first folder is the end of the loose spaces.
            let first = folder.id == layout.folders.first?.folder.id
            return first && held.y < tile.frame.minY + 8 ? .topEnd : .folder(folder.id)
        }
        return tile.id == held.server.id ? nil : .space(tile.id, before: held.y < tile.frame.midY)
    }

    private func move(_ server: Server, to target: ServerFolders.Drop) {
        guard let userId = app.currentUserId,
              let slots = ServerFolders.move(server.id, to: target, in: layout) else { return }
        let before = listState
        let moved = Set(slots.map(\.serverId))
        withAnimation(.snappy) { listState = before.filter { !moved.contains($0.serverId) } + slots }
        Haptics.tap()
        Task {
            do { try await ServerFolders.save(slots, userId: userId) }
            catch { withAnimation(.snappy) { listState = before } }
        }
    }

    /// One place up or down its own list, for VoiceOver.
    private func nudge(_ server: Server, by step: Int) {
        let list = layout.folders.first { $0.servers.contains { $0.id == server.id } }?.servers ?? layout.top
        guard let index = list.firstIndex(where: { $0.id == server.id }), list.indices.contains(index + step) else { return }
        move(server, to: .space(list[index + step].id, before: step < 0))
    }

    /// Which way to scroll while a space is held at the top or bottom edge.
    private var scrollStep: Int? {
        guard let held, held.moving else { return nil }
        if held.y < 44 { return -1 }
        return held.y > tiles.rail.height - 130 ? 1 : nil
    }

    /// The held space beside the finger, and a line where it will land.
    @ViewBuilder private func heldIcon(_ drop: ServerFolders.Drop?) -> some View {
        if let held, held.moving {
            ZStack(alignment: .topLeading) {
                if let y = lineY(drop) {
                    Squircle().fill(Color.white).frame(width: 56, height: 4).position(x: 36, y: y)
                }
                spaceIcon(held.server)
                    .frame(width: 48, height: 48)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .scaleEffect(1.1)
                    .shadow(color: .black.opacity(0.5), radius: 12, y: 6)
                    .position(x: 92, y: held.y - 18)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    private func lineY(_ drop: ServerFolders.Drop?) -> CGFloat? {
        switch drop {
        case .space(let id, let before): tiles.frames[id].map { before ? $0.minY - 5 : $0.maxY + 5 }
        case .topEnd: layout.folders.first.flatMap { tiles.frames[Self.tileID($0.folder)] }.map { $0.minY - 5 }
        case .folder, nil: nil
        }
    }

    private func spaceIcon(_ server: Server) -> some View {
        RemoteImage(url: AppConfig.iconThumb(server.iconUrl), contentMode: .fill) {
            ZStack {
                Color(seed: server.id)
                Text(Self.initials(server.name))
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
            }
        }
    }

    private static func tileID(_ folder: ServerFolders.Folder) -> String { "folder:\(folder.id)" }

    // MARK: - Folders

    private var layout: ServerFolders.Layout {
        ServerFolders.layout(servers: servers, folders: folders, states: listState)
    }

    /// A folder as the desktop draws it: a tinted tile of its first four
    /// spaces, opening in place to list them. Pings and unread roll up to it.
    @ViewBuilder private func folderView(_ folder: ServerFolders.Folder, _ members: [Server],
                                         _ drop: ServerFolders.Drop?) -> some View {
        let open = openFolders.contains(folder.id)
        let tint = Color(hexString: Optional(folder.color)) ?? Brand.accent
        let pings = members.reduce(0) { $0 + (serverMentions[$1.id] ?? 0) }
        let unread = members.contains { unreadServerIds.contains($0.id) }
        VStack(spacing: 8) {
            railButton(selected: false, unread: unread && !open,
                       label: "\(folder.name) folder, \(members.count) spaces\(open ? ", open" : "")") {
                withAnimation(.snappy) {
                    if open { openFolders.remove(folder.id) } else { openFolders.insert(folder.id) }
                }
            } icon: {
                ZStack {
                    tint.opacity(0.35)
                    if open {
                        Image(systemName: "folder.fill")
                            .font(.system(size: 20, weight: .semibold))
                            .foregroundStyle(tint)
                    } else {
                        LazyVGrid(columns: [GridItem(.fixed(18), spacing: 3), GridItem(.fixed(18), spacing: 3)],
                                  spacing: 3) {
                            ForEach(members.prefix(4)) { server in
                                RemoteImage(url: AppConfig.iconThumb(server.iconUrl), contentMode: .fill) {
                                    Color(seed: server.id)
                                }
                                .frame(width: 18, height: 18)
                                .clipShape(Circle())
                            }
                        }
                    }
                }
            } badge: {
                if !open, pings > 0 { UnreadDot(count: pings) }
            }
            .id(Self.tileID(folder))
            .overlay {
                if drop == .folder(folder.id) {
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(Brand.accent, lineWidth: 3)
                        .frame(width: 54, height: 54)
                }
            }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { tiles.frames[Self.tileID(folder)] = $0 }
            .onDisappear { tiles.frames[Self.tileID(folder)] = nil }
            if open {
                ForEach(members) { server in serverButton(server, drop) }
            }
        }
        .padding(.vertical, open ? 6 : 0)
        .background {
            if open {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(tint.opacity(0.12))
                    .padding(.horizontal, 8)
            }
        }
    }

    private func railButton<Icon: View, Badge: View>(
        selected: Bool,
        unread: Bool = false,
        label: String,
        action: @escaping () -> Void,
        @ViewBuilder icon: () -> Icon,
        @ViewBuilder badge: () -> Badge
    ) -> some View {
        Button {
            UISelectionFeedbackGenerator().selectionChanged()
            action()
        } label: {
            icon()
                .frame(width: 48, height: 48)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(alignment: .bottomTrailing) { badge() }
                .frame(maxWidth: .infinity)
                .overlay(alignment: .leading) {
                    Squircle()
                        .fill(Color.white)
                        .frame(width: 4, height: selected ? 38 : (unread ? 8 : 0))
                        .offset(x: -2)
                }
                .animation(.snappy(duration: 0.25), value: selected)
                .animation(.snappy(duration: 0.25), value: unread)
        }
        .buttonStyle(RailPressStyle())
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func utilityIcon(_ symbol: String, tint: Color) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: 48, height: 48)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    static func initials(_ name: String) -> String {
        let words = name.split(separator: " ").prefix(2)
        let letters = words.compactMap(\.first).map(String.init).joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}

/// A space being held: `moving` once the finger has gone anywhere with it.
private struct HeldSpace {
    let server: Server
    let start: CGPoint
    var y: CGFloat
    var moving = false

    mutating func drag(to point: CGPoint, y: CGFloat) {
        self.y = y
        if hypot(point.x - start.x, point.y - start.y) > 10 { moving = true }
    }
}

/// Press and hold anywhere on the rail, then drag. A SwiftUI gesture that can
/// do both stops the rail scrolling; UIKit's leaves it alone until it begins.
private struct RailHold: UIViewRepresentable {
    let canBegin: (CGPoint) -> Bool
    let onChange: (UIGestureRecognizer.State, CGPoint) -> Void

    func makeUIView(context: Context) -> Finder {
        let view = Finder()
        view.isUserInteractionEnabled = false
        view.press.minimumPressDuration = 0.35
        view.press.delegate = context.coordinator
        view.press.addTarget(context.coordinator, action: #selector(Coordinator.changed))
        return view
    }

    func updateUIView(_ view: Finder, context: Context) { context.coordinator.parent = self }
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    /// Puts the gesture on the scroll view it finds itself in.
    final class Finder: UIView {
        let press = UILongPressGestureRecognizer()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            press.view?.removeGestureRecognizer(press)
            guard window != nil else { return }
            var view = superview
            while let next = view, !(next is UIScrollView) { view = next.superview }
            view?.addGestureRecognizer(press)
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: RailHold
        init(_ parent: RailHold) { self.parent = parent }

        @objc func changed(_ press: UILongPressGestureRecognizer) {
            parent.onChange(press.state, press.location(in: nil))
        }

        /// Alongside the buttons' own touches, which would otherwise keep it
        /// from ever starting. Not scrolling: holding and scrolling exclude each other.
        func gestureRecognizer(_ press: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            !(other is UIPanGestureRecognizer)
        }

        func gestureRecognizerShouldBegin(_ press: UIGestureRecognizer) -> Bool {
            parent.canBegin(press.location(in: nil))
        }
    }
}

/// Where each space and folder is on the rail. Not observed: it changes with
/// every step of a scroll, and only matters while a space is being moved.
private final class RailTiles {
    var frames: [String: CGRect] = [:]
    /// The rail itself, on the screen.
    var rail = CGRect.zero
    /// A space is held, so letting go of it mustn't also open it.
    var holding = false

    /// The space under a point on the screen.
    func held(at point: CGPoint) -> String? {
        let local = CGPoint(x: point.x - rail.minX, y: point.y - rail.minY)
        return frames.first { !$0.key.hasPrefix("folder:") && $0.value.contains(local) }?.key
    }

    func nearest(_ y: CGFloat) -> (id: String, frame: CGRect)? {
        frames.min { abs($0.value.midY - y) < abs($1.value.midY - y) }.map { (id: $0.key, frame: $0.value) }
    }

    /// The first tile past the top (-1) or bottom (1) edge.
    func next(_ step: Int) -> String? {
        step < 0
            ? frames.filter { $0.value.minY < 12 }.max { $0.value.minY < $1.value.minY }?.key
            : frames.filter { $0.value.maxY > rail.height - 110 }.min { $0.value.maxY < $1.value.maxY }?.key
    }
}

private struct RailPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

struct UnreadDot: View {
    let count: Int

    var body: some View {
        if count > 0 {
            Text(count > 99 ? "99+" : "\(count)")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(.white)
                .padding(.horizontal, 5)
                .frame(minWidth: 20, minHeight: 20)
                .background(Brand.dnd, in: Squircle())
                .overlay(Squircle().stroke(Brand.background, lineWidth: 3))
                .offset(x: 5, y: 5)
        }
    }
}
