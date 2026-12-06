import SwiftUI
import CoreImage.CIFilterBuiltins

/// Invite people to a space: its link, a code to scan, and your friends.
struct InviteSheet: View {
    let server: Server
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(title: "Invite people", onClose: { dismiss() })
            InvitePeople(server: server)
        }
        .background(Brand.background)
        .sheetDetents([.large])
    }
}

/// A sheet's title with the app's own back and close buttons.
struct SheetHeader: View {
    var title: String = ""
    var onBack: (() -> Void)?
    var onClose: (() -> Void)?

    var body: some View {
        HStack {
            button("chevron.left", "Back", onBack)
            Spacer(minLength: 0)
            button("xmark", "Close", onClose)
        }
        .overlay {
            Text(title)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Brand.textPrimary)
                .lineLimit(1)
                .padding(.horizontal, 52)
        }
        .frame(height: 40)
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, 8)
    }

    @ViewBuilder private func button(_ symbol: String, _ label: String, _ action: (() -> Void)?) -> some View {
        if let action {
            Button {
                Haptics.tap()
                action()
            } label: {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Brand.textSecondary)
                    .frame(width: 38, height: 38)
                    .background(Brand.surface, in: Squircle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(label)
        } else {
            Color.clear.frame(width: 38, height: 38)
        }
    }
}

struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(Motion.quick, value: configuration.isPressed)
    }
}

/// The full-width button at the foot of a sheet.
struct WideButtonStyle: ButtonStyle {
    var filled = true
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(filled ? .white : Brand.textPrimary)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(filled ? Brand.accent : Brand.surface, in: Squircle())
            .opacity(isEnabled ? (configuration.isPressed ? 0.88 : 1) : 0.45)
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .animation(Motion.quick, value: configuration.isPressed)
    }
}

/// A space's picture as the rail draws it.
struct SpaceIcon: View {
    let url: String?
    let name: String
    var seed: String?
    var size: CGFloat = 48

    var body: some View {
        RemoteImage(url: AppConfig.iconThumb(url), contentMode: .fill) {
            Color(seed: seed ?? name).overlay {
                Text(ServerRail.initials(name))
                    .font(.system(size: size * 0.36, weight: .bold))
                    .foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.31, style: .continuous))
    }
}

struct InvitePeople: View {
    let server: Server

    @Environment(AppState.self) private var app
    @State private var friends: [Profile] = []
    @State private var here: Set<String> = []
    @State private var loading = true
    @State private var query = ""
    @State private var sending: Set<String> = []
    @State private var sent: Set<String> = []
    @State private var copied = false
    @State private var showCode = false
    @State private var error: String?

    private var shown: [Profile] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        return friends.filter { needle.isEmpty || $0.name.lowercased().contains(needle) || $0.handle.lowercased().contains(needle) }
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 18, pinnedViews: []) {
                HStack(spacing: 14) {
                    SpaceIcon(url: server.iconUrl, name: server.name, seed: server.id, size: 56)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(server.name)
                            .font(.system(size: 19, weight: .bold))
                            .foregroundStyle(Brand.textPrimary)
                            .lineLimit(1)
                        Text("Anyone with the link can join.")
                            .font(.system(size: 14))
                            .foregroundStyle(Brand.textSecondary)
                    }
                    Spacer(minLength: 0)
                }
                if let link = server.inviteURL { linkCard(link) } else {
                    Text("This space has no invite link.").foregroundStyle(Brand.textMuted)
                }
                people
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .scrollDismissesKeyboard(.interactively)
        .task { await load() }
    }

    // MARK: The link

    private func linkCard(_ link: String) -> some View {
        VStack(spacing: 10) {
            Button {
                UIPasteboard.general.string = link
                Haptics.success()
                withAnimation(Motion.quick) { copied = true }
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    withAnimation(Motion.quick) { copied = false }
                }
            } label: {
                HStack(spacing: 10) {
                    Text(link.replacingOccurrences(of: "https://", with: ""))
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(Brand.textPrimary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 0)
                    Text(copied ? "Copied" : "Copy")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .frame(height: 34)
                        .background(copied ? Brand.online : Brand.accent, in: Squircle())
                }
                .padding(.leading, 16)
                .padding(.trailing, 9)
                .frame(height: 52)
                .background(Brand.surface, in: Squircle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(copied ? "Link copied" : "Copy invite link")

            HStack(spacing: 10) {
                ShareLink(item: link, message: Text("Join \(server.name) on Disband")) {
                    Label("Share", systemImage: "square.and.arrow.up")
                }
                .buttonStyle(WideButtonStyle(filled: false))
                Button {
                    withAnimation(Motion.settle) { showCode.toggle() }
                } label: {
                    Label(showCode ? "Hide code" : "QR code", systemImage: "qrcode")
                }
                .buttonStyle(WideButtonStyle(filled: false))
            }

            if showCode, let code = Self.code(for: link) {
                VStack(spacing: 12) {
                    Image(uiImage: code)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 188, height: 188)
                        .padding(16)
                        .background(.white, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .accessibilityLabel("Code to scan with a camera")
                    Text("Scan with a phone camera to join.")
                        .font(.system(size: 14))
                        .foregroundStyle(Brand.textSecondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top)))
            }
        }
    }

    private static func code(for link: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(link.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: image)
    }

    // MARK: Friends

    @ViewBuilder private var people: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Friends")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Brand.textSecondary)
            if friends.count > 6 {
                CapsuleSearchField(prompt: "Search friends", text: $query).padding(.horizontal, -20)
            }
            if let error { Text(error).font(.system(size: 14)).foregroundStyle(Brand.dnd) }
            if loading {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
            } else if shown.isEmpty {
                Text(friends.isEmpty ? "Add some friends and you can invite them from here." : "No friends match \u{201C}\(query)\u{201D}.")
                    .font(.system(size: 15))
                    .foregroundStyle(Brand.textMuted)
                    .padding(.vertical, 12)
            } else {
                LazyVStack(spacing: 1) {
                    ForEach(shown) { row($0) }
                }
                .background(Brand.divider)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ friend: Profile) -> some View {
        let joined = here.contains(friend.id)
        let done = sent.contains(friend.id)
        return HStack(spacing: 12) {
            AvatarView(url: friend.avatarUrl, name: friend.name, size: 40)
            VStack(alignment: .leading, spacing: 1) {
                Text(friend.name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Brand.textPrimary)
                    .lineLimit(1)
                Text("@\(friend.handle)")
                    .font(.system(size: 13))
                    .foregroundStyle(Brand.textMuted)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if joined {
                Text("Already here").font(.system(size: 13, weight: .medium)).foregroundStyle(Brand.textMuted)
            } else {
                Button {
                    Task { await invite(friend) }
                } label: {
                    if sending.contains(friend.id) { ProgressView().controlSize(.small) } else { Text(done ? "Sent" : "Invite") }
                }
                .buttonStyle(AppButtonStyle(filled: !done))
                .disabled(done || sending.contains(friend.id))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(Brand.surface)
    }

    private func load() async {
        guard let me = app.currentUserId else { loading = false; return }
        let all = (try? await DatabaseService.friendships(currentUserId: me)) ?? []
        let people = all.filter { $0.status == .accepted }
            .compactMap { $0.requesterId == me ? $0.addressee : $0.requester }
        let joined = await DatabaseService.members(of: server.id, among: people.map(\.id))
        // The ones you can still invite come first.
        friends = people.sorted {
            let a = joined.contains($0.id), b = joined.contains($1.id)
            return a == b ? $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending : b
        }
        here = joined
        loading = false
    }

    /// The same message the web sends, so it draws the same card.
    private func invite(_ friend: Profile) async {
        guard let me = app.currentUserId, let link = server.inviteURL else { return }
        sending.insert(friend.id)
        defer { sending.remove(friend.id) }
        do {
            let thread = try await DatabaseService.getOrCreateDmThread(friendId: friend.id)
            _ = try await DatabaseService.sendDmMessage(threadId: thread, authorId: me,
                                                        content: "You're invited to join **\(server.name)**!\n\(link)")
            Haptics.success()
            error = nil
            sent.insert(friend.id)
        } catch {
            self.error = "Your invite to \(friend.name) wasn't sent. Try again."
        }
    }
}
