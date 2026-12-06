import SwiftUI
import Supabase
import UIKit

/**
 The card that drops in at the top when a DM, mention or reply arrives while
 the app is open: who, what they said, and a line that runs down until it goes.

 The server decides what is worth a notification (mutes, Do Not Disturb,
 blocked people, per-space settings), so this shows exactly the pushes it
 sends, in the app's own style instead of the system's.
*/
@MainActor
final class MessageBanner {
    static let shared = MessageBanner()
    static let duration: TimeInterval = 5

    struct Item: Identifiable, Equatable {
        let id = UUID()
        let source: String?
        let name: String
        /// Where it was said, or how it concerns you ("#general", "mentioned you").
        let context: String?
        let text: String
        let avatarUrl: String?
    }

    private var window: UIWindow?
    private var hideTask: Task<Void, Never>?

    func show(title: String, body: String, source: String?) {
        Task {
            let item = await Self.describe(title: title, body: body, source: source)
            // Opened while we were looking up who sent it.
            guard !ActiveChat.shared.isShowing(source) else { return }
            present(item)
        }
    }

    private func present(_ item: Item) {
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }) else { return }
        hideTask?.cancel()
        let top = scene.keyWindow?.safeAreaInsets.top ?? 50
        let window = self.window ?? UIWindow(windowScene: scene)
        // Only as tall as the card, so everything below stays touchable, and
        // above sheets, which a view inside the app couldn't be.
        window.frame = CGRect(x: 0, y: 0, width: scene.coordinateSpace.bounds.width, height: top + 92)
        window.windowLevel = .normal + 10
        window.backgroundColor = .clear
        window.overrideUserInterfaceStyle = ThemeManager.shared.palette.colorScheme == .light ? .light : .dark
        let host = UIHostingController(rootView: MessageBannerView(
            item: item,
            open: { [weak self] in
                self?.hide()
                NotificationRouter.shared.handleTap(source: item.source)
            },
            dismiss: { [weak self] in self?.hide() }
        ).id(item.id))
        host.view.backgroundColor = .clear
        window.rootViewController = host
        window.isHidden = false
        self.window = window
        hideTask = Task { [weak self] in
            // The card slides itself away as its line runs out.
            try? await Task.sleep(for: .seconds(Self.duration + 0.4))
            guard !Task.isCancelled else { return }
            self?.hide()
        }
    }

    private func hide() {
        hideTask?.cancel()
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
    }

    // MARK: - Who and what

    private struct Row: Decodable {
        let authorId: String
        let content: String?
        enum CodingKeys: String, CodingKey { case content; case authorId = "author_id" }
    }

    /// A push says "Alex mentioned you"; the card shows Alex, and the words.
    private static func describe(title: String, body: String, source: String?) async -> Item {
        let plain = Item(source: source, name: title, context: nil, text: body, avatarUrl: nil)
        guard let source, UUID(uuidString: source) != nil else { return plain }
        return await withTaskGroup(of: Item?.self) { group in
            group.addTask { await lookUp(title: title, body: body, source: source) }
            // A slow connection shouldn't hold the banner back.
            group.addTask { try? await Task.sleep(for: .milliseconds(1200)); return nil }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first ?? plain
        }
    }

    private static func lookUp(title: String, body: String, source: String) async -> Item? {
        let client = SupabaseManager.client
        let me = client.auth.currentUser?.id.uuidString.lowercased() ?? ""
        func latest(_ table: String, _ column: String) async -> [Row] {
            (try? await client.from(table).select("author_id, content").eq(column, value: source)
                .neq("author_id", value: me).newestFirst().limit(6).execute().value) ?? []
        }
        async let dms = latest("dm_messages", "thread_id")
        async let groups = latest("group_messages", "group_id")
        async let channels = latest("messages", "channel_id")
        let (dm, others) = (await dms, await groups + channels)
        let rows = dm.isEmpty ? others : dm
        guard !rows.isEmpty else { return nil }
        let profiles: [Profile] = (try? await client.from("profiles").select()
            .in("id", values: Array(Set(rows.map(\.authorId)))).execute().value) ?? []
        let byId = Dictionary(profiles.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        // The newest message by the person the push names.
        let match = rows.first { row in
            guard let name = byId[row.authorId]?.name else { return false }
            return title == name || body.hasPrefix(name)
        } ?? rows[0]
        guard let author = byId[match.authorId] else { return nil }
        let words = ExpressionStore.plain(match.content ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let context: String? = switch title {
        case "New mention": "mentioned you"
        case "New reply": "replied to you"
        default: dm.isEmpty ? title : nil
        }
        return Item(source: source, name: author.name, context: context,
                    text: words.isEmpty ? "Sent an attachment" : words, avatarUrl: author.avatarUrl)
    }
}

private struct MessageBannerView: View {
    let item: MessageBanner.Item
    let open: () -> Void
    let dismiss: () -> Void

    @State private var shown = false
    @State private var remaining: CGFloat = 1
    @State private var drag: CGFloat = 0

    private let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)

    var body: some View {
        VStack(spacing: 0) {
            card
                .padding(.horizontal, 10)
                .offset(y: shown ? min(drag, 8) : -170)
            Spacer(minLength: 0)
        }
        .onAppear {
            Haptics.soft()
            withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) { shown = true }
            withAnimation(.linear(duration: MessageBanner.duration)) { remaining = 0 }
        }
        .task {
            try? await Task.sleep(for: .seconds(MessageBanner.duration))
            withAnimation(.easeIn(duration: 0.25)) { shown = false }
        }
    }

    private var card: some View {
        HStack(spacing: 12) {
            AvatarView(url: item.avatarUrl, name: item.name, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(item.name)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Brand.textPrimary)
                    if let context = item.context {
                        Text(context)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Brand.textMuted)
                    }
                }
                .lineLimit(1)
                Text(item.text)
                    .font(.system(size: 14))
                    .foregroundStyle(Brand.textSecondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
        .background(Brand.surface)
        .overlay(alignment: .bottomLeading) {
            GeometryReader { geo in
                Rectangle().fill(Brand.accent).frame(width: geo.size.width * remaining)
            }
            .frame(height: 3)
        }
        .clipShape(shape)
        .overlay(shape.strokeBorder(Brand.textPrimary.opacity(0.08)))
        .shadow(color: .black.opacity(0.35), radius: 14, y: 6)
        .contentShape(shape)
        .onTapGesture { open() }
        .gesture(
            DragGesture(minimumDistance: 6)
                .onChanged { drag = $0.translation.height }
                .onEnded { value in
                    if value.translation.height < -18 {
                        withAnimation(.easeIn(duration: 0.18)) { shown = false } completion: { dismiss() }
                    } else {
                        withAnimation(.snappy) { drag = 0 }
                    }
                }
        )
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { open() }
    }
}
