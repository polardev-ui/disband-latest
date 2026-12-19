import PhotosUI
import Supabase
import SwiftUI

struct ProfileTab: View {
    @Environment(AppState.self) private var app
    @Environment(SubscriptionService.self) private var subscriptions
    @Environment(PresenceService.self) private var presence
    @Environment(MusicPresenceService.self) private var music
    @State private var showEdit = false
    @State private var showStatus = false
    @State private var confirmSignOut = false
    @State private var avatarItem: PhotosPickerItem?
    @State private var bannerItem: PhotosPickerItem?
    @State private var uploading = false
    @State private var uploadError: String?
    @State private var showPaywall = false
    @State private var showNotifications = false
    @State private var staffAccess: StaffAPI.Access?
    @AppStorage("settings.showStreak") private var showStreak = true
    @State private var friendCount: Int?
    /// How far the banner has scrolled (negative once it moves up).
    @State private var bannerOffset: CGFloat = 0
    @State private var spaceCount: Int?

    private var profile: Profile? { app.profile }

    /// Live presence, falling back to the stored status only while the
    /// presence socket is still joining.
    private var ownStatus: UserStatus? {
        guard let profile else { return nil }
        return presence.status(for: profile.id, fallback: profile.status)
    }

    var body: some View {
        NavigationStack {
            GeometryReader { root in
            ScrollView {
                VStack(spacing: 0) {
                    hero(topInset: root.safeAreaInsets.top)
                    if profile == nil, let problem = app.profileError {
                        profileErrorCard(problem).padding(.horizontal, 16).padding(.top, 12)
                    }
                    planCard.padding(.horizontal, 16).padding(.top, 14)
                    if showStreak {
                        DailyStreakCard().padding(.horizontal, 16).padding(.top, 12)
                    }

                    SectionCaption("Account")
                    SettingsGroup {
                        Button { showEdit = true } label: {
                            SettingsRowLabel(symbol: "person.crop.circle", tint: Brand.accent,
                                             title: "Edit profile", detail: profile?.pronouns)
                        }
                        SettingsDivider()
                        NavigationLink { OwnedCosmeticsView().hidesDock().solidNavigationBar() } label: {
                            SettingsRowLabel(symbol: "sparkles", tint: Brand.accent,
                                             title: "Shop & cosmetics", detail: "Your collection")
                        }
                        SettingsDivider()
                        Button { showStatus = true } label: {
                            SettingsRowLabel(symbol: "bubble.left.fill", tint: Color(hex: 0x3BA55C),
                                             title: "Status", detail: profile?.activeStatusNote ?? ownStatus?.label)
                        }
                        SettingsDivider()
                        NavigationLink { SavedMessagesView().hidesDock().solidNavigationBar() } label: {
                            SettingsRowLabel(symbol: "bookmark.fill", tint: Color(hex: 0xE67E22),
                                             title: "Saved messages", detail: nil)
                        }
                        SettingsDivider()
                        NavigationLink { ShopView().hidesDock().solidNavigationBar() } label: {
                            SettingsRowLabel(symbol: "bag.fill", tint: Color(hex: 0x5865F2),
                                             title: "Shop", detail: "Avatar decorations")
                        }
                        SettingsDivider()
                        NavigationLink { GuildTagPickerView().hidesDock().solidNavigationBar() } label: {
                            SettingsRowLabel(symbol: "tag.fill", tint: Color(hex: 0x9B59B6),
                                             title: "Guild tag", detail: nil)
                        }
                        SettingsDivider()
                        NavigationLink { BadgeSettingsView().hidesDock() } label: {
                            SettingsRowLabel(symbol: "rosette", tint: Color(hex: 0xF1C40F),
                                             title: "Badges", detail: "Show or hide")
                        }
                        SettingsDivider()
                        NavigationLink { ReferralsView() } label: {
                            SettingsRowLabel(symbol: "gift.fill", tint: Color(hex: 0xEB459E),
                                             title: "Referrals", detail: "Win $100")
                        }
                    }
                    .buttonStyle(.plain)

                    SectionCaption("App")
                    SettingsGroup {
                        NavigationLink { AppearanceView().hidesDock().solidNavigationBar() } label: {
                            SettingsRowLabel(symbol: "paintpalette.fill", tint: Color(hex: 0x9B59B6),
                                             title: "Appearance",
                                             detail: Themes.definition(ThemeId(rawValue: profile?.theme ?? "") ?? .dark).label)
                        }
                        SettingsDivider()
                        NavigationLink { SettingsView().hidesDock() } label: {
                            SettingsRowLabel(symbol: "gearshape.fill", tint: Color(hex: 0x4E5058),
                                             title: "Settings")
                        }
                        if let staffAccess, staffAccess.isStaff {
                            SettingsDivider()
                            NavigationLink {
                                StaffToolsView(isManager: staffAccess.isManager).hidesDock().solidNavigationBar()
                            } label: {
                                SettingsRowLabel(symbol: "shield.lefthalf.filled", tint: Color(hex: 0x4641D9),
                                                 title: "Disband Staff", detail: staffAccess.isManager ? "Manager" : nil)
                            }
                        }
                    }
                    .buttonStyle(.plain)

                    SectionCaption("About")
                    SettingsGroup {
                        SettingsRowLabel(symbol: "info.circle.fill", tint: Color(hex: 0x4E5058),
                                         title: "Version", detail: Bundle.main.appVersionDisplay, showsChevron: false)
                        SettingsDivider()
                        Link(destination: AppConfig.webAppURL) {
                            SettingsRowLabel(symbol: "globe", tint: Color(hex: 0x1ABC9C),
                                             title: "disband.dev", detail: nil)
                        }
                        SettingsDivider()
                        Link(destination: ReviewPrompter.writeReviewURL) {
                            SettingsRowLabel(symbol: "star.fill", tint: Color(hex: 0xF0B232),
                                             title: "Rate Disband", detail: nil)
                        }
                    }

                    SettingsGroup {
                        Button { confirmSignOut = true } label: {
                            SettingsRowLabel(symbol: "rectangle.portrait.and.arrow.right", tint: Brand.dnd,
                                             title: "Sign out", showsChevron: false, destructive: true)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.top, 18)
                }
                .padding(.bottom, 24)
            }
            .scrollIndicators(.hidden)
            .ignoresSafeArea(edges: .top)
            // A solid strip behind the status bar once the banner has
            // scrolled away, so the clock never sits on top of a card.
            .overlay(alignment: .top) {
                Brand.background
                    .frame(height: root.safeAreaInsets.top)
                    .overlay(alignment: .bottom) { Rectangle().fill(Brand.divider).frame(height: 0.5) }
                    .opacity(bannerOffset < -(bannerHeight - 8) ? 1 : 0)
                    .animation(.easeOut(duration: 0.18), value: bannerOffset < -(bannerHeight - 8))
                    .ignoresSafeArea(edges: .top)
                    .allowsHitTesting(false)
            }
            }
            .background(Brand.background)
            .aboveDock()
            .background(Brand.background)
            .toolbar(.hidden, for: .navigationBar)
            .task(id: app.currentUserId) { await loadCounts() }
            .sheet(isPresented: $showPaywall) { AeroPaywallSheet() }
            .task(id: app.currentUserId) {
                if let uid = app.currentUserId { staffAccess = await StaffAPI.access(for: uid) }
            }
            .sheet(isPresented: $showNotifications) { NotificationsSheet() }
            .sheet(isPresented: $showEdit) { EditProfileSheet() }
            .sheet(isPresented: $showStatus) { StatusSheet() }
            .dialog("Sign out of Disband?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { Task { await app.signOut() } }
            }
            .dialog("Couldn't update your profile", isPresented: Binding(
                get: { uploadError != nil },
                set: { if !$0 { uploadError = nil } }
            )) {
                Button("OK", role: .cancel) { uploadError = nil }
            } message: {
                Text(uploadError ?? "")
            }
            .onChange(of: avatarItem) { _, item in if let item { Task { await upload(item, banner: false) } } }
            .onChange(of: bannerItem) { _, item in if let item { Task { await upload(item, banner: true) } } }
        }
    }

    /// Shown when the profile fetch failed, in place of an endless "Loading…".
    private func profileErrorCard(_ problem: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Couldn't load your profile", systemImage: "exclamationmark.triangle.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Brand.dnd)
            Text(problem)
                .font(.caption)
                .foregroundStyle(Brand.textSecondary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            Button("Try again") { Task { await app.loadProfile() } }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Brand.accent)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // MARK: - Hero

    private let bannerHeight: CGFloat = 150

    /// As on the desktop's profile: a full-width banner (stretching when you
    /// pull down), the avatar sitting on its edge in a thick ring, name and
    /// badges, Edit Profile and Status, your numbers, then the inset panel.
    /// Tapping the banner or avatar replaces it.
    private func hero(topInset: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            banner(topInset: topInset)

            PhotosPicker(selection: $avatarItem, matching: .images) {
                AvatarView(url: profile?.avatarUrl, name: profile?.name ?? "?", size: 96,
                           status: ownStatus, ringColors: accentColors, ringWidth: 4,
                           decoration: profile?.equippedRingEffect)
                    .padding(6)
                    .background(Circle().fill(theme?.top ?? Brand.background))
                    .overlay(alignment: .bottomTrailing) {
                        if uploading { ProgressView().controlSize(.small) } else { editPip("camera.fill").offset(x: -4, y: -4) }
                    }
            }
            .buttonStyle(PressScaleStyle(scale: 0.95))
            .accessibilityLabel("Change avatar")
            .padding(.leading, 10)
            .padding(.top, -54)

            identity.padding(.horizontal, 16).padding(.top, 8)
            actionRow.padding(.horizontal, 16).padding(.top, 14)
            statsRow.padding(.horizontal, 16).padding(.top, 12)
            panel.padding(.horizontal, 16).padding(.top, 12)
        }
        .background(alignment: .top) {
            if let theme {
                LinearGradient(colors: [theme.top, theme.bottom, Brand.background], startPoint: .top, endPoint: .bottom)
                    .padding(.top, bannerHeight)
            }
        }
        .environment(\.profileTheme, theme)
    }

    private func banner(topInset: CGFloat) -> some View {
        GeometryReader { geo in
            let pull = max(0, geo.frame(in: .scrollView).minY)
            PhotosPicker(selection: $bannerItem, matching: .images) {
                BannerImage(url: profile?.bannerUrl, height: bannerHeight + topInset + pull) { accentGradient }
                    .overlay(alignment: .bottom) {
                        if let theme {
                            theme.bannerTint
                        } else {
                            LinearGradient(colors: [.clear, Brand.background.opacity(0.35)], startPoint: .top, endPoint: .bottom)
                                .frame(height: 50)
                        }
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Change banner")
            .offset(y: -pull)
        }
        .frame(height: bannerHeight + topInset)
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).minY } action: { bannerOffset = $0 }
        .overlay(alignment: .topTrailing) {
            HStack(spacing: 8) {
                // The inbox for everything a push would have told you about —
                // and the only way to see what you missed once a push has
                // been swiped away.
                bannerButton("bell.fill", label: "Notifications") { showNotifications = true }
                NavigationLink { SettingsView().hidesDock() } label: { bannerIcon("gearshape.fill") }
                    .accessibilityLabel("Settings")
            }
            .padding(.top, topInset + 6)
            .padding(.trailing, 14)
        }
    }

    private func bannerButton(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.tap()
            action()
        } label: { bannerIcon(icon) }
        .buttonStyle(PressScaleStyle(scale: 0.9))
        .accessibilityLabel(label)
    }

    private func bannerIcon(_ icon: String) -> some View {
        Image(systemName: icon)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 36, height: 36)
            .background(.black.opacity(0.4), in: Circle())
            .background(Color.black.opacity(0.55), in: Circle())
    }

    private var identity: some View {
        VStack(alignment: .leading, spacing: 3) {
            if let profile {
                StyledName(profile, size: 24, weight: .bold).lineLimit(1)
            } else {
                Text("Loading…").font(.system(size: 24, weight: .bold)).foregroundStyle(Brand.textPrimary)
            }
            HStack(spacing: 5) {
                Text(profile?.handle ?? "user").foregroundStyle(Brand.textPrimary)
                if let pronouns = profile?.pronouns?.trimmingCharacters(in: .whitespaces), !pronouns.isEmpty {
                    Text("•").foregroundStyle(Brand.textMuted)
                    Text(pronouns).foregroundStyle(Brand.textSecondary)
                }
            }
            .font(.system(size: 15))
            if let profile {
                UserBadgesView(profile: profile, size: 20, showsGuildTag: true).padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var actionRow: some View {
        HStack(spacing: 10) {
            Button {
                Haptics.tap()
                showEdit = true
            } label: {
                Label("Edit Profile", systemImage: "pencil")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 42)
                    .background(Brand.accent, in: .rect(cornerRadius: 12))
                    .foregroundStyle(.white)
            }
            .buttonStyle(PressScaleStyle())

            Button {
                Haptics.tap()
                showStatus = true
            } label: {
                HStack(spacing: 8) {
                    Circle().fill((ownStatus ?? .online).color).frame(width: 10, height: 10)
                    Text(profile?.activeStatusNote ?? ownStatus?.label ?? "Status")
                        .lineLimit(1)
                }
                .font(.system(size: 15, weight: .semibold))
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity)
                .frame(height: 42)
                .background(theme?.card ?? Brand.elevated, in: .rect(cornerRadius: 12))
                .foregroundStyle(Brand.textPrimary)
            }
            .buttonStyle(PressScaleStyle())
            .accessibilityLabel("Status")
        }
    }

    /// Your streak, friends and spaces at a glance.
    private var statsRow: some View {
        HStack(spacing: 10) {
            statTile(value: StreakService.shared.current, label: "Day streak", icon: "flame.fill",
                     tint: Color(hex: 0xFF7A45))
            statTile(value: friendCount, label: "Friends", icon: "person.2.fill", tint: Brand.accent)
            statTile(value: spaceCount, label: "Spaces", icon: "square.grid.2x2.fill", tint: Color(hex: 0x3BA55C))
        }
    }

    private func statTile(value: Int?, label: String, icon: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(tint)
            Text(value.map(String.init) ?? "–")
                .font(.system(size: 20, weight: .heavy))
                .foregroundStyle(Brand.textPrimary)
                .contentTransition(.numericText())
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Brand.textMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .cardBackground(14)
        .accessibilityElement(children: .combine)
    }

    /// What you're doing, then your words and when you joined.
    private var panel: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let activity = profile?.activity, activity.isLive() {
                GameActivityCard(activity: activity)
            }
            if let listening = music.current ?? profile?.listening, listening.isCurrent() {
                ListeningCard(listening: listening)
            }
            if let profile {
                AboutCard(bio: profile.bio, since: RelativeTime.date(from: profile.createdAt),
                          onWrite: { showEdit = true }) { EmptyView() }
            }
        }
    }

    private func loadCounts() async {
        guard let uid = app.currentUserId else { return }
        let client = SupabaseManager.client
        async let friends = try? client.from("friendships")
            .select("id", head: true, count: .exact)
            .eq("status", value: "accepted")
            .or("requester_id.eq.\(uid),addressee_id.eq.\(uid)")
            .execute().count
        async let spaces = try? client.from("server_members")
            .select("server_id", head: true, count: .exact)
            .eq("user_id", value: uid)
            .execute().count
        let (f, sp) = await (friends, spaces)
        withAnimation(Motion.quick) {
            if let f { friendCount = f }
            if let sp { spaceCount = sp }
        }
    }

    private func editPip(_ systemImage: String) -> some View {
        Image(systemName: systemImage)
            .font(.caption2.weight(.bold))
            .padding(7)
            .background(Brand.accent, in: Circle())
            .foregroundStyle(.white)
    }

    private var theme: ProfileTheme? { ProfileTheme(profile?.accentColor, profile?.accentColor2) }

    private var accentColors: [Color] {
        [Color(hexString: profile?.accentColor) ?? Brand.accent,
         Color(hexString: profile?.accentColor2) ?? Brand.accentSoft]
    }

    private var accentGradient: some View {
        LinearGradient(colors: accentColors, startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    // MARK: - Plan

    /// Aero gets the gold card; Free sees what Aero adds and can buy it.
    ///
    /// This used to end at "Available on disband.dev", because sending an iOS
    /// user to a web checkout for a digital subscription is what guideline
    /// 3.1.1 forbids — the honest way to sell it in the app is In-App
    /// Purchase, which is what the button now opens.
    @ViewBuilder private var planCard: some View {
        if profile == nil {
            EmptyView()
        } else if subscriptions.plan.isPaid {
            HStack(spacing: 14) {
                Image(systemName: "sparkles")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(.black)
                    .frame(width: 46, height: 46)
                    .background(SubscriptionPlan.aeroGold, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Disband Aero").font(.headline).foregroundStyle(.white)
                    Text(aeroDetail).font(.subheadline).foregroundStyle(.white.opacity(0.75))
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .background {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .fill(LinearGradient(colors: [Color(hex: 0x4A3B0A), Color(hex: 0x1E1F22)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .strokeBorder(SubscriptionPlan.aeroGold.opacity(0.45), lineWidth: 1))
            }
        } else {
            Button {
                Haptics.tap()
                showPaywall = true
            } label: {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "sparkles").font(.system(size: 13, weight: .bold))
                        Text("DISBAND AERO").font(.system(size: 12, weight: .heavy)).tracking(1)
                        Spacer()
                        Text("From $2.99")
                            .font(.system(size: 12, weight: .bold))
                            .padding(.horizontal, 10).frame(height: 24)
                            .background(.white.opacity(0.16), in: Squircle())
                    }
                    .foregroundStyle(.white.opacity(0.85))
                    Text("More of everything, for the price of a coffee")
                        .font(.system(size: 20, weight: .heavy))
                        .foregroundStyle(.white)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("500 MB uploads, 1440p streams, animated profiles, every theme and 4 Catalysts a month.")
                        .font(.system(size: 14))
                        .foregroundStyle(.white.opacity(0.8))
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 6) {
                        Text("See the plans")
                        Image(systemName: "arrow.right")
                    }
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Color(hex: 0x2B2290))
                    .padding(.horizontal, 16).frame(height: 38)
                    .background(.white, in: Squircle())
                    .padding(.top, 4)
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background {
                    ZStack {
                        LinearGradient(colors: [Color(hex: 0x4B43E0), Color(hex: 0x33299F)], startPoint: .topLeading, endPoint: .bottomTrailing)
                        RadialGradient(colors: [Color(hex: 0xE055FF, alpha: 0.4), .clear], center: .topTrailing, startRadius: 0, endRadius: 220)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
            .buttonStyle(.plain)
        }
    }

    private var aeroDetail: String {
        guard let row = subscriptions.subscription else { return "Active" }
        // Where to fix a failed payment depends on who is billing. Sending an
        // App Store subscriber to the web billing page is a dead end: there is
        // no Stripe customer behind it, and only Apple can take a new card.
        if row.status == "past_due" {
            return row.isApple
                ? "Payment issue — update your Apple Account payment method"
                : "Payment issue — update your card on the web"
        }
        if let end = RelativeTime.date(from: row.currentPeriodEnd) {
            return "Active · renews \(end.formatted(date: .abbreviated, time: .omitted))"
        }
        return "Active"
    }

    private func upload(_ item: PhotosPickerItem, banner: Bool) async {
        uploading = true
        uploadError = await ProfilePicture.change(item, banner: banner, app: app)
        uploading = false
        if banner { bannerItem = nil } else { avatarItem = nil }
    }
}


// Owned cosmetics use the same authenticated inventory and equip API as web.
// Purchases are deliberately outside this screen.
private struct OwnedCosmeticsView: View {
    @Environment(AppState.self) private var app
    @State private var inventory: Inventory?
    @State private var busy = false
    @State private var error: String?

    private struct Inventory: Decodable {
        let owned: [String]
        let equipped: [String: String?]
    }

    var body: some View {
        List {
            if let inventory {
                Section("Avatar decorations") {
                    cosmeticRows(inventory, category: "ring", prefix: "ring-")
                }
                Section("Profile skins") {
                    cosmeticRows(inventory, category: "overlay", prefix: "fx-")
                }
            } else if busy {
                ProgressView()
            }
            if let error {
                Text(error).foregroundStyle(Brand.dnd)
            }
            Button("Refresh collection") { Task { await refresh() } }
                .disabled(busy)
        }
        .navigationTitle("Shop & cosmetics")
        .navigationBarTitleDisplayMode(.inline)
        .task { await refresh() }
    }

    @ViewBuilder
    private func cosmeticRows(_ inventory: Inventory, category: String, prefix: String) -> some View {
        let selected = inventory.equipped[category] ?? nil
        let items = inventory.owned.filter { $0.hasPrefix(prefix) }.sorted()
        if items.isEmpty {
            Text("No owned items").foregroundStyle(Brand.textMuted)
        }
        Button {
            Task { await equip(nil, category: category) }
        } label: {
            HStack {
                Text("None")
                Spacer()
                if selected == nil { Image(systemName: "checkmark") }
            }
        }
        .disabled(busy || selected == nil)
        ForEach(items, id: \.self) { item in
            Button {
                Task { await equip(item, category: category) }
            } label: {
                HStack {
                    if category == "ring" {
                        AvatarView(url: app.profile?.avatarUrl, name: app.profile?.name ?? "?",
                                   size: 42, decoration: item)
                    }
                    Text(String(item.dropFirst(prefix.count)).replacingOccurrences(of: "-", with: " ").capitalized)
                    Spacer()
                    if selected == item { Image(systemName: "checkmark") }
                }
            }
            .disabled(busy || selected == item)
        }
    }

    private func refresh() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            inventory = try JSONDecoder().decode(Inventory.self, from: await request())
        } catch {
            self.error = "Couldn't load your collection. Please try again."
        }
    }

    private func equip(_ item: String?, category: String) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let body: [String: Any] = ["item_id": item.map { $0 as Any } ?? NSNull(), "category": category]
            _ = try await request(body: body)
            await app.loadProfile()
            inventory = try JSONDecoder().decode(Inventory.self, from: await request())
        } catch {
            self.error = "Couldn't update or refresh your cosmetics. Please refresh and try again."
        }
    }

    private func request(body: [String: Any]? = nil) async throws -> Data {
        let token = try await SupabaseManager.client.auth.session.accessToken
        var request = URLRequest(url: AppConfig.webAppURL.appendingPathComponent("api/shop/equip"))
        request.httpMethod = body == nil ? "GET" : "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return data
    }
}
