import SwiftUI

/// The full app. Started by `AppEntry`, unless Disband has shut down.
struct DisbandiOSApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var appState: AppState
    @State private var call: CallManager
    @State private var dmUnread: DmUnreadStore
    @State private var closedDms: ClosedDmStore
    @State private var subscriptions: SubscriptionService
    @State private var presence: PresenceService
    @State private var notes: NotesService
    @State private var directMessages: DirectMessagesViewModel
    @State private var themeManager: ThemeManager
    @State private var voice: VoiceSession
    @State private var music = MusicPresenceService()
    @State private var showReviewPrompt = false
    @Environment(\.scenePhase) private var scenePhase

    init() {
        CallAudioSession.prepare()
        NameFont.registerAll()

        let appState = AppState()
        let presence = PresenceService()
        appState.presence = presence
        _appState = State(initialValue: appState)
        _call = State(initialValue: CallManager(app: appState))
        _dmUnread = State(initialValue: DmUnreadStore())
        _closedDms = State(initialValue: ClosedDmStore())
        _subscriptions = State(initialValue: SubscriptionService())
        _presence = State(initialValue: presence)
        _notes = State(initialValue: NotesService())
        _directMessages = State(initialValue: DirectMessagesViewModel())
        _themeManager = State(initialValue: ThemeManager.shared)
        _voice = State(initialValue: VoiceSession())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .environment(call)
                .environment(dmUnread)
                .environment(closedDms)
                .environment(subscriptions)
                .environment(presence)
                .environment(notes)
                .environment(directMessages)
                .environment(themeManager)
                .environment(voice)
                .environment(music)
                .preferredColorScheme(themeManager.palette.colorScheme)
                .tint(themeManager.palette.accent)
                .toggleStyle(AppToggleStyle())
                // Back to Disband, after buying from the shop in the browser.
                .onOpenURL { url in
                    guard url.scheme == "disband" else { return }
                    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
                    switch url.host {
                    case "shop":
                        let item = query.first { $0.name == "item" }?.value
                        NotificationCenter.default.post(name: .shopPurchaseReturned, object: item)
                    case "purchased":
                        // Back from paying for Aero, Catalysts or a streak restore in the browser.
                        Task { await subscriptions.reload() }
                        if query.contains(where: { $0.name == "streak" }) {
                            Task { await StreakService.shared.touch(force: true) }
                        }
                        let space = query.first { $0.name == "space" }?.value
                        NotificationCenter.default.post(name: .stripePurchaseReturned, object: space)
                    default:
                        break
                    }
                }
                .task(id: appState.currentUserId) {
                    await subscriptions.start(userId: appState.currentUserId)
                }
                .task(id: appState.currentUserId) {
                    await presence.start(userId: appState.currentUserId,
                                         status: appState.profile?.chosenStatus ?? .online)
                    // Spotify "listening to", while the app is in front.
                    music.start(userId: scenePhase == .active ? appState.currentUserId : nil,
                                presence: presence)
                }
                // The streak is counted on the server, once a day.
                .task(id: appState.currentUserId) {
                    await StreakService.shared.start(userId: appState.currentUserId)
                }
                .task(id: appState.currentUserId) {
                    ProfileLive.shared.start(userId: appState.currentUserId)
                    ProfileLive.shared.put(appState.profile)
                }
                .onChange(of: appState.profile) { _, profile in
                    // Your own copy everywhere it is drawn (member list,
                    // profile sheet, chat), the moment it is saved.
                    ProfileLive.shared.put(profile)
                    PushManager.shared.doNotDisturb =
                        profile?.status == .dnd || profile?.preferredStatus == .dnd
                    // Presence starts as soon as the account is known, often
                    // before the profile has loaded, so it went out as Online
                    // even when the saved status was Do Not Disturb. The app
                    // then showed Online while every push was muted as DND.
                    if let chosen = profile?.chosenStatus, presence.ownStatus != nil,
                       presence.ownStatus != chosen {
                        Task { await presence.update(chosen) }
                    }
                }
                .task(id: appState.currentUserId) {
                    await call.start(userId: appState.currentUserId)
                    // Relay credentials in hand before the first call, not
                    // during the dial.
                    if appState.currentUserId != nil { await TurnService.shared.prewarm() }
                }
                // Warm the Messages tab while the user is still looking at
                // whatever they opened first. A TabView builds a tab's content
                // lazily, so this work used to start on the tap that opened the
                // tab — which is exactly when it is most visible.
                .task(id: appState.currentUserId) {
                    // Also runs on sign-out (nil) so the next account starts clean.
                    closedDms.activate(currentUserId: appState.currentUserId)
                    guard appState.currentUserId != nil else { return }
                    await directMessages.start(currentUserId: appState.currentUserId,
                                               unread: dmUnread,
                                               closed: closedDms)
                }
                // Voice channels and group calls; also listens for group rings.
                .task(id: appState.currentUserId) {
                    voice.start(userId: appState.currentUserId, displayName: appState.profile?.name)
                }
                // The icon badge. DM and group counts are maintained locally by
                // DmUnreadStore; server mentions have no inbox on iOS yet, so
                // their count is fetched — on sign-in, and again whenever the
                // app comes forward, which is when a push-written badge most
                // likely needs correcting.
                .task(id: appState.currentUserId) {
                    guard let uid = appState.currentUserId else {
                        dmUnread.reset()
                        return
                    }
                    await refreshMentionBadge(uid)
                }
                // A ping read here, on another device, or a new one: the
                // icon follows (debounced inside the store's own refresh).
                .onReceive(NotificationCenter.default.publisher(for: ChannelUnreadStore.mentionsChanged)) { _ in
                    guard let uid = appState.currentUserId else { return }
                    Task { await refreshMentionBadge(uid) }
                }
                .onChange(of: scenePhase) { _, phase in
                    // iOS suspends the app in the background anyway; stopping
                    // first means no half-finished poll lands after it wakes.
                    if phase == .background {
                        music.stop()
                        // Closing or backgrounding the app takes us offline
                        // straight away; the chosen status stays saved.
                        presence.stop()
                    }
                    if phase == .active, appState.currentUserId != nil { StreakService.shared.recordVisit() }
                    guard phase == .active, let uid = appState.currentUserId else { return }
                    // Coming back: re-read the status chosen on any device
                    // (Online set on desktop shows here too), then rejoin.
                    Task {
                        await appState.loadProfile()
                        await presence.start(userId: uid, status: appState.profile?.chosenStatus ?? .online)
                        music.start(userId: uid, presence: presence)
                    }
                    Task { await refreshMentionBadge(uid) }
                    // A streak milestone with a friend while you were away.
                    Task { await StreakCelebrations.shared.check(userId: uid) }
                    // Review prompt: recorded on every activation, shown only
                    // when every gate in ReviewPrompter passes (signed in,
                    // established user, long since last asked, never declined).
                    ReviewPrompter.shared.recordLaunch()
                    if appState.currentUserId != nil,
                       ReviewPrompter.shared.shouldPrompt() {
                        showReviewPrompt = true
                    }
                }
                .onChange(of: appState.profile?.theme) { _, _ in
                    themeManager.adopt(from: appState.profile)
                }
                // Streak milestones (yours and with friends), with a picture to share.
                .streakCelebrations(userId: appState.currentUserId)
                .sheet(isPresented: $showReviewPrompt) {
                    ReviewPromptSheet()
                        .sheetDetents([.medium])
                }
        }
    }

    private func refreshMentionBadge(_ userId: String) async {
        guard let count = try? await DatabaseService.unreadMentionCount(currentUserId: userId) else {
            return
        }
        dmUnread.setMentionCount(count)
    }
}
