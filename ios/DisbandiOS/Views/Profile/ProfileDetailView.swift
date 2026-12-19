import Supabase
import SwiftUI
import UIKit

/// Someone's profile, as the desktop's profile popout: the banner, the avatar
/// sitting on its edge with a ring (tap it to see it full size), the name and
/// badges, a row of action tiles (Message, Call, Add Friend), then cards for
/// what they're playing or listening to, their words and roles, the friends
/// and spaces you share, and a "Message @them" field that sends straight to
/// their DMs. Opens at half height; drag up for the rest.
struct ProfileDetailView: View {
    let profile: Profile
    /// The signed-in user, handed in by the presenter.
    ///
    /// SwiftUI on Mac (Designed for iPad) does not propagate environment
    /// values into `.sheet` content (FB16112395). A required
    /// `@Environment(AppState.self)` therefore trapped inside SwiftUI while
    /// this sheet was being presented — the bot-profile crash. Passing the
    /// values this view needs keeps the sheet independent of the sheet's
    /// environment; `\.dismiss` is the only environment value read here, and
    /// it always exists.
    var viewerId: String?
    /// Live presence for the profile's status dot, owned by AppState.
    var presence: PresenceService?
    /// Called when the viewer taps "Message" — the presenter handles navigation.
    var onStartDM: ((Profile) -> Void)? = nil
    /// Starts a call with them. Nil where calling isn't offered.
    var onCall: ((Profile) -> Void)? = nil
    /// The space it was opened from, so their roles there can be shown.
    var serverId: String? = nil

    @Environment(\.dismiss) private var dismiss

    @State private var relation: FriendshipStatus?

    @State private var pendingRow: Friendship?
    @State private var working = false
    @State private var error: String?
    @State private var notice: String?
    /// The DM opened from here when no presenter handles it (e.g. a profile
    /// opened from a space's chat), shown inside this sheet's stack.
    @State private var openedDm: ChatSource?
    /// The whole profile row. Whoever opened this sheet usually holds a
    /// trimmed copy (a chat author has no music or game fields), so the full
    /// one is fetched, and refreshed while the sheet is open so a track
    /// change shows up.
    @State private var full: Profile?
    @State private var draft = ""
    @State private var sending = false
    /// Friends and spaces the viewer shares with them.
    @State private var mutualFriends: [MutualPerson] = []
    @State private var mutualSpaces: [MutualSpace] = []
    @State private var openMutuals: Mutuals?
    @State private var viewingAvatar = false
    @FocusState private var messageFocused: Bool
    /// Their roles in `serverId`, highest first. Nil while loading or when
    /// they aren't a member.
    @State private var spaceRoles: [ServerAdmin.Role]?
    @State private var rolesLoading = false
    @State private var editableRoles: [ServerAdmin.Role] = []
    @State private var assignedIds: Set<String> = []
    @State private var savingRole = false
    @State private var roleError: String?
    @State private var reporting = false

    /// The newest copy: a live update (your own status saved a moment ago
    /// included) beats the copy fetched when the sheet opened.
    private var shown: Profile { ProfileLive.shared.latest[profile.id] ?? full ?? profile }
    private var isSelf: Bool { profile.id == viewerId }
    private var isBot: Bool { shown.isBot == true }

    /// Live presence for this profile. The current user's own status is read
    /// from the presence channel too (falling back to their stored status only
    /// while the socket is still joining), so it reflects reality — auto-away,
    /// DND picked on another device, or offline when the socket dies — instead
    /// of a stale `profiles.status` column.
    private var liveStatus: UserStatus {
        presence?.status(for: profile.id, fallback: isSelf ? profile.status : .offline) ?? (isSelf ? profile.status : .offline)
    }

    private enum Mutuals: String, Identifiable {
        case friends, spaces
        var id: String { rawValue }
    }

    private var theme: ProfileTheme? { ProfileTheme(shown.accentColor, shown.accentColor2) }
    private var bannerHeight: CGFloat { shown.bannerUrl == nil ? 72 : 124 }
    private let avatarSize: CGFloat = 84
    private let ringWidth: CGFloat = 6

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    top
                    identity
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                    if !isSelf {
                        actionTiles
                            .padding(.horizontal, 14)
                            .padding(.top, 14)
                            .riseIn(delay: 0.03)
                    }
                    cards
                        .padding(.horizontal, 14)
                        .padding(.top, 14)
                        .padding(.bottom, 28)
                        .riseIn(delay: 0.08)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .background {
                if let theme { theme.gradient.ignoresSafeArea() } else { Brand.background.ignoresSafeArea() }
            }
            .environment(\.profileTheme, theme)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $openedDm) { source in
                ChatView(source: source, callPeer: profile)
            }
        }
        .sheetDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(24)
        .task { await loadRelation() }
        .onAppear { ProfileLive.shared.watch([profile.id]) }
        .task(id: profile.id) { await loadMutuals() }
        .task(id: profile.id) { await loadRoles() }
        .sheet(item: $openMutuals) { mutualList($0) }
        .sheet(isPresented: $reporting) {
            ReportSheet(target: .profile(id: profile.id, name: shown.name))
        }
        .fullScreenCover(isPresented: $viewingAvatar) {
            if let link = shown.avatarUrl, let url = URL(string: link) {
                MediaViewer(url: url, kind: .image)
            }
        }
        .task(id: profile.id) {
            while !Task.isCancelled {
                if let fresh = try? await DatabaseService.profile(id: profile.id) {
                    full = fresh
                    ProfileLive.shared.put(fresh)
                }
                try? await Task.sleep(nanoseconds: 20_000_000_000)
            }
        }
    }

    // MARK: - Banner, avatar, quick actions

    private var top: some View {
        VStack(spacing: 0) {
            BannerImage(url: shown.bannerUrl, height: bannerHeight) { accentGradient }
                .overlay { theme?.bannerTint }
            HStack(spacing: 8) {
                Spacer(minLength: avatarSize + ringWidth * 2 + 24)
                moreMenu
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .frame(minHeight: 52, alignment: .top)
        }
        .overlay(alignment: .topLeading) {
            AvatarView(url: shown.avatarUrl, name: shown.name, size: avatarSize,
                       status: liveStatus, ringColors: accentColors, ringWidth: 4,
                       decoration: shown.equippedRingEffect)
                .padding(ringWidth)
                .background(Circle().fill(theme?.top ?? Brand.background))
                .padding(.leading, 12)
                .padding(.top, bannerHeight - (avatarSize + ringWidth * 2) / 2)
                .contentShape(Circle())
                .onTapGesture {
                    guard shown.avatarUrl != nil else { return }
                    Haptics.tap()
                    viewingAvatar = true
                }
                .accessibilityLabel("View avatar")
                .accessibilityAddTraits(.isButton)
        }
    }

    @ViewBuilder private var moreMenu: some View {
        if !isSelf {
            DrawerMenu {
                if let handle = shown.username {
                    Button {
                        UIPasteboard.general.string = handle
                        Haptics.success()
                        notice = "Username copied."
                    } label: { Label("Copy Username", systemImage: "doc.on.doc") }
                }
                Divider()
                switch relation {
                case .accepted:
                    Button(role: .destructive) { Task { await unfriend() } } label: {
                        Label("Remove Friend", systemImage: "person.fill.xmark")
                    }
                case .blocked:
                    Button { Task { await unblock() } } label: { Label("Unblock", systemImage: "hand.raised.slash") }
                default:
                    EmptyView()
                }
                if relation != .blocked {
                    Button(role: .destructive) { Task { await block() } } label: {
                        Label("Block", systemImage: "hand.raised.fill")
                    }
                }
                Button(role: .destructive) { reporting = true } label: {
                    Label("Report Profile", systemImage: "exclamationmark.shield")
                }
            } label: {
                roundIcon("ellipsis")
            }
            .accessibilityLabel("More")
        }
    }

    /// The things you do most with a person, as big tiles under their name.
    private var actionTiles: some View {
        HStack(spacing: 10) {
            if relation != .blocked {
                tile("Message", icon: "bubble.left.fill", primary: true) { Task { await startDm() } }
            }
            if let onCall, !isBot, relation != .blocked {
                tile("Call", icon: "phone.fill") {
                    onCall(profile)
                    dismiss()
                }
            }
            if !isBot {
                switch relation {
                case .accepted:
                    tile("Friends", icon: "person.fill.checkmark", tint: Brand.online, enabled: false) {}
                case .pending:
                    if pendingRow?.requesterId == profile.id {
                        // They asked first: one tap makes you friends.
                        tile("Accept", icon: "person.fill.checkmark", tint: Brand.online) { Task { await addFriend() } }
                    } else {
                        tile("Cancel Request", icon: "xmark") { Task { await cancelRequest() } }
                    }
                case .blocked:
                    tile("Unblock", icon: "hand.raised.slash.fill") { Task { await unblock() } }
                default:
                    tile("Add Friend", icon: "person.fill.badge.plus") { Task { await addFriend() } }
                }
            }
        }
        .disabled(working)
        .animation(Motion.quick, value: relation)
    }

    private func tile(_ title: String, icon: String, primary: Bool = false, tint: Color? = nil,
                      enabled: Bool = true, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.tap()
            action()
        } label: {
            VStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(primary ? theme?.onPrimary ?? .white : (tint ?? Brand.textPrimary))
                    .frame(height: 22)
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(primary ? theme?.onPrimary ?? .white : Brand.textSecondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 62)
            .background(primary ? theme?.primary ?? Brand.accent : theme?.card ?? Brand.surface, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.white.opacity(primary ? 0.14 : 0.05)))
        }
        .buttonStyle(PressScaleStyle(scale: 0.95))
        .disabled(!enabled)
        .accessibilityLabel(title)
    }

    private func roundIcon(_ icon: String) -> some View {
        Image(systemName: icon)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Brand.textPrimary)
            .frame(width: 36, height: 36)
            .background(theme?.card ?? Brand.surface, in: Circle())
    }

    private var accentColors: [Color] {
        [Color(hexString: shown.accentColor) ?? Brand.accent,
         Color(hexString: shown.accentColor2) ?? Brand.accentSoft]
    }

    private var accentGradient: some View {
        LinearGradient(colors: accentColors, startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    // MARK: - Cards

    private var cards: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let activity = shown.activity, activity.isLive() {
                GameActivityCard(activity: activity)
            }
            if let listening = shown.listening, listening.isCurrent() {
                ListeningCard(listening: listening)
            }

            AboutCard(bio: shown.bio, since: RelativeTime.date(from: shown.createdAt)) {
                if serverId != nil {
                    rolesSection
                    if let roleError { Text(roleError).foregroundStyle(Brand.dnd) }
                }
            }

            if !mutualFriends.isEmpty || !mutualSpaces.isEmpty {
                HStack(spacing: 10) {
                    if !mutualFriends.isEmpty {
                        mutualTile(.friends, count: mutualFriends.count, word: "friend",
                                   pictures: mutualFriends.map { ($0.avatarUrl, $0.name) })
                    }
                    if !mutualSpaces.isEmpty {
                        mutualTile(.spaces, count: mutualSpaces.count, word: "space",
                                   pictures: mutualSpaces.map { ($0.iconUrl, $0.name) })
                    }
                }
            }

            if !isSelf { messageArea }
            if isBot { AuthorizeAppButton(userId: shown.id, viewerId: viewerId) }

            if let error {
                Text(error).font(.system(size: 13)).foregroundStyle(Brand.dnd).padding(.horizontal, 4)
            } else if let notice {
                Text(notice).font(.system(size: 13)).foregroundStyle(Brand.textMuted).padding(.horizontal, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(Motion.quick, value: error)
        .animation(Motion.quick, value: notice)
        .animation(Motion.settle, value: mutualFriends.count + mutualSpaces.count)
    }

    // MARK: - Roles

    /// Their roles in this space as pills, highest first, each with a dot in
    /// its colour. Placeholders while loading.
    @ViewBuilder private var rolesSection: some View {
        if rolesLoading && spaceRoles == nil {
            HStack(spacing: 6) {
                ForEach(0..<3, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 6).fill(Brand.elevated)
                        .frame(width: 64, height: 24)
                }
            }
            .redacted(reason: .placeholder)
        } else if let roles = spaceRoles, !roles.isEmpty || !editableRoles.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(roles) { RolePill(role: $0) }
                    if !editableRoles.isEmpty {
                        Menu {
                            ForEach(editableRoles) { role in
                                Button { Task { await changeRole(role.id) } } label: {
                                    Label(role.name, systemImage: assignedIds.contains(role.id) ? "checkmark.circle.fill" : "circle")
                                }
                            }
                        } label: {
                            Image(systemName: "plus.circle").accessibilityLabel("Manage roles")
                        }
                        .disabled(savingRole)
                    }
            }
        }
    }

    private func changeRole(_ id: String) async {
        guard let serverId, !savingRole, editableRoles.contains(where: { $0.id == id }) else { return }
        savingRole = true
        defer { savingRole = false }
        do {
            guard let current = await ServerAdmin.memberDetail(serverId: serverId, userId: profile.id)?.roleIds else { return }
            var next = Set(current)
            if next.contains(id) { next.remove(id) } else { next.insert(id) }
            try await ServerAdmin.setMemberRoles(serverId: serverId, userId: profile.id, roleIds: Array(next))
            roleError = nil
            await loadRoles()
        } catch { roleError = error.localizedDescription }
    }

    private func loadRoles() async {
        guard let serverId else { return }
        editableRoles = []
        rolesLoading = true
        defer { rolesLoading = false }
        async let space = SpaceRoles.load(serverId: serverId)
        async let detail = ServerAdmin.memberDetail(serverId: serverId, userId: profile.id)
        guard let space = await space else { return }
        guard let member = await detail else {
            spaceRoles = nil
            return
        }
        space.learn(userId: profile.id, roleIds: member.roleIds)
        spaceRoles = space.roles(of: profile.id)
        guard let viewerId, viewerId != profile.id, member.role != "owner", let ids = member.roleIds else { return }
        let permissions = await ServerAdmin.permissions(serverId: serverId)
        guard let actor = await ServerAdmin.memberDetail(serverId: serverId, userId: viewerId), actor.role == "owner" || permissions["manage_roles"] == true else { return }
        guard let all = try? await ServerAdmin.roles(serverId: serverId) else { return }
        let highest = all.filter { actor.roleIds?.contains($0.id) == true }.map(\.position).max() ?? 0
        assignedIds = Set(ids)
        editableRoles = all.filter { $0.isDefault != true && (actor.role == "owner" || $0.position < highest) }
    }

    // MARK: - Mutuals

    /// Overlapping pictures over "10 mutual friends". Tap for who they are.
    private func mutualTile(_ kind: Mutuals, count: Int, word: String,
                            pictures: [(url: String?, name: String)]) -> some View {
        Button {
            Haptics.tap()
            openMutuals = kind
        } label: {
            // Two tiles share a row; one alone has room to read on a line.
            let alone = mutualFriends.isEmpty || mutualSpaces.isEmpty
            let layout = alone ? AnyLayout(HStackLayout(spacing: 10)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            layout {
                HStack(spacing: -9) {
                    ForEach(Array(pictures.prefix(4).enumerated()), id: \.offset) { _, picture in
                        AvatarView(url: picture.url, name: picture.name, size: 30)
                            .padding(2.5)
                            .background(Circle().fill(theme?.top ?? Brand.surface))
                    }
                }
                .padding(.leading, -2.5)
                HStack(spacing: 4) {
                    Text("\(count) mutual \(word)\(count == 1 ? "" : "s")")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Brand.textPrimary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Brand.textMuted)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardBackground()
        }
        .buttonStyle(PressScaleStyle(scale: 0.97))
    }

    private func mutualList(_ kind: Mutuals) -> some View {
        DrawerShell {
            Text(kind == .friends ? "Mutual friends" : "Mutual spaces")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Brand.textPrimary)
            AppSection {
                if kind == .friends {
                    ForEach(mutualFriends) { person in
                        mutualRow(person.avatarUrl, person.name, presence?.status(for: person.id))
                    }
                } else {
                    ForEach(mutualSpaces) { mutualRow($0.iconUrl, $0.name, nil) }
                }
            }
        }
    }

    private func mutualRow(_ url: String?, _ name: String, _ status: UserStatus?) -> some View {
        HStack(spacing: 12) {
            AvatarView(url: url, name: name, size: 36, status: status)
            Text(name).font(.system(size: 16, weight: .medium)).foregroundStyle(Brand.textPrimary).lineLimit(1)
        }
    }

    private var identity: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                StyledName(shown, size: 22, weight: .bold)
                    .lineLimit(1)
                if isBot { AppTag() }
            }
            HStack(spacing: 5) {
                if let handle = shown.username { Text(handle) }
                if let pronouns = shown.pronouns?.trimmingCharacters(in: .whitespaces), !pronouns.isEmpty {
                    Text("•").foregroundStyle(Brand.textMuted)
                    Text(pronouns).foregroundStyle(Brand.textSecondary)
                }
            }
            .font(.system(size: 14))
            .foregroundStyle(Brand.textPrimary)
            UserBadgesView(profile: shown, size: 20, showsGuildTag: true)
                .padding(.top, 4)
            if let note = shown.activeStatusNote {
                Text(note)
                    .font(.system(size: 14))
                    .foregroundStyle(Brand.textPrimary.opacity(0.9))
                    .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "Message @them", sent straight to their DMs, then the DM opens. People
    /// you can't message yet (no friendship, no shared space) get the friend
    /// request button instead, as on desktop.
    @ViewBuilder private var messageArea: some View {
        if relation == .blocked {
            EmptyView()
        } else if relation == .pending {
            Text("Friend request pending")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Brand.textMuted)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .cardBackground(14)
        } else {
            HStack(spacing: 8) {
                TextField("Message @\(shown.username ?? shown.name)", text: $draft)
                    .font(.system(size: 15))
                    .foregroundStyle(Brand.textPrimary)
                    .focused($messageFocused)
                    .submitLabel(.send)
                    .onSubmit { Task { await sendQuick() } }
                if sending {
                    LoadingDots(color: Brand.textMuted, size: 5)
                } else if !draft.trimmingCharacters(in: .whitespaces).isEmpty {
                    Button { Task { await sendQuick() } } label: {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 30, height: 30)
                            .background(Brand.accent, in: .rect(cornerRadius: 8))
                    }
                    .transition(.scale.combined(with: .opacity))
                    .accessibilityLabel("Send")
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
            .frame(height: 48)
            .background(theme?.card ?? Brand.surface, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14)
                .strokeBorder(messageFocused ? Brand.accent : Color.white.opacity(0.06), lineWidth: messageFocused ? 1.5 : 1))
            .animation(Motion.quick, value: messageFocused)
            .animation(Motion.quick, value: draft.isEmpty)
        }
    }

    // MARK: - Actions

    private func loadRelation() async {
        guard let uid = viewerId, !isSelf else { return }
        let all = (try? await DatabaseService.friendships(currentUserId: uid)) ?? []
        let row = all.first { f in
            (f.requesterId == uid && f.addresseeId == profile.id) ||
            (f.requesterId == profile.id && f.addresseeId == uid)
        }
        relation = row?.status
        pendingRow = row?.status == .pending ? row : nil
    }

    private func cancelRequest() async {
        guard let row = pendingRow else { return }
        await run("Friend request cancelled.") { try await DatabaseService.cancelFriendRequest(id: row.id) }
    }

    private func loadMutuals() async {
        guard viewerId != nil, !isSelf else { return }
        let client = SupabaseManager.client
        async let friendIds: [String]? = try? client
            .rpc("mutual_friend_ids", params: ["p_user_id": profile.id]).execute().value
        async let spaceIds: [String]? = try? client
            .rpc("mutual_server_ids", params: ["p_user_id": profile.id]).execute().value
        let (friends, spaces) = await (friendIds ?? [], spaceIds ?? [])

        async let people: [MutualPerson]? = friends.isEmpty ? [] : try? client.from("profiles")
            .select("id, username, display_name, avatar_url")
            .in("id", values: Array(friends.prefix(40))).execute().value
        async let servers: [MutualSpace]? = spaces.isEmpty ? [] : try? client.from("servers")
            .select("id, name, icon_url")
            .in("id", values: Array(spaces.prefix(40))).execute().value
        let (loadedPeople, loadedSpaces) = await (people ?? [], servers ?? [])
        mutualFriends = loadedPeople.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        mutualSpaces = loadedSpaces.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private func sendQuick() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending, let uid = viewerId else { return }
        sending = true; error = nil
        defer { sending = false }
        do {
            let threadId = try await DatabaseService.getOrCreateDmThread(friendId: profile.id)
            _ = try await DatabaseService.sendDmMessage(threadId: threadId, authorId: uid, content: text)
            draft = ""
            Haptics.success()
            if let onStartDM {
                onStartDM(profile)
                dismiss()
            } else {
                openedDm = .dm(threadId: threadId, title: profile.name)
            }
        } catch {
            self.error = (error as? PostgrestError)?.message ?? error.localizedDescription
        }
    }

    /// Opens the DM, or explains why not (not friends and no shared space,
    /// or they've turned message requests off). Never navigates on failure.
    private func startDm() async {
        error = nil
        do {
            let threadId = try await DatabaseService.getOrCreateDmThread(friendId: profile.id)
            if let onStartDM {
                onStartDM(profile)
                dismiss()
            } else {
                openedDm = .dm(threadId: threadId, title: profile.name)
            }
        } catch {
            self.error = (error as? PostgrestError)?.message ?? error.localizedDescription
        }
    }

    private func run(_ success: String? = nil, _ op: @escaping () async throws -> Void) async {
        guard viewerId != nil else { return }
        working = true; error = nil; notice = nil
        do {
            try await op()
            await loadRelation()
            if let success { notice = success; Haptics.success() }
        } catch { self.error = error.localizedDescription }
        working = false
    }

    private func addFriend() async {
        guard let uid = viewerId else { return }
        var befriended = false
        await run(nil) { befriended = try await DatabaseService.sendFriendRequest(from: uid, to: profile.id) }
        if error == nil {
            notice = befriended ? "You\u{2019}re now friends." : "Friend request sent."
            Haptics.success()
        }
    }
    private func unfriend() async {
        guard let uid = viewerId else { return }
        await run("Removed from your friends.") { try await DatabaseService.removeFriend(currentUserId: uid, otherUserId: profile.id) }
    }
    private func block() async {
        await run("Blocked.") { try await DatabaseService.blockUser(profile.id) }
    }
    private func unblock() async {
        await run("Unblocked.") { try await DatabaseService.unblockUser(profile.id) }
    }
}


/// Someone's words about themselves, anything else that belongs with them, and
/// when they joined.
struct AboutCard<Extra: View>: View {
    let bio: String?
    let since: Date?
    /// Shown when there's no bio: on your own profile, a way to write one.
    var onWrite: (() -> Void)? = nil
    @ViewBuilder var extra: () -> Extra

    private var words: String? {
        guard let text = bio?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    var body: some View {
        _VariadicView.Tree(Parts()) {
            if let words {
                Text(words)
                    .font(.system(size: 16))
                    .lineSpacing(2)
                    .foregroundStyle(Brand.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            } else if let onWrite {
                Button(action: onWrite) {
                    Label("Add a few words about yourself", systemImage: "plus.circle.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Brand.accentText)
                }
                .buttonStyle(.plain)
            }
            extra()
            if let since {
                HStack(spacing: 8) {
                    BrandMark(size: 16)
                    Text("On Disband since \(since.formatted(.dateTime.day().month(.wide).year()))")
                }
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Brand.textMuted)
            }
        }
    }

    /// One card, with a hairline between whichever parts there are.
    private struct Parts: _VariadicView.UnaryViewRoot {
        @ViewBuilder func body(children: _VariadicView.Children) -> some View {
            if let last = children.last?.id {
                VStack(alignment: .leading, spacing: 13) {
                    ForEach(children) { child in
                        child
                        if child.id != last { Rectangle().fill(Brand.divider).frame(height: 1) }
                    }
                }
                .padding(15)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardBackground()
            }
        }
    }
}

/// A friend the viewer shares with the profile on screen.
struct MutualPerson: Decodable, Identifiable, Hashable {
    let id: String
    let username: String?
    let displayName: String?
    let avatarUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, username
        case displayName = "display_name"
        case avatarUrl = "avatar_url"
    }

    var name: String { Profile.resolvedName(displayName, username, fallback: "Unknown") }
}

/// A space both people are in.
struct MutualSpace: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let iconUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, name
        case iconUrl = "icon_url"
    }
}
