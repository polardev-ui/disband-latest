import StoreKit
import Supabase
import SwiftUI
import UIKit

/// Subscription controls, notification and chat preferences, plus account
/// deletion. Status, the version and signing out live on the You page itself.
struct SettingsView: View {
    @Environment(AppState.self) private var app
    @Environment(SubscriptionService.self) private var subscriptions
    @Environment(MusicPresenceService.self) private var music
    @Environment(\.openURL) private var openURL

    @State private var sound = true
    @State private var notifications = true
    @State private var linkPreviews = true
    @State private var messageRequests = true
    @State private var showDeleteConfirm = false
    @State private var showEditProfile = false
    @State private var showPassword = false
    @State private var email: String?

    /// a•••@example.com, as the web masks it until revealed.
    private var maskedEmail: String? {
        guard let email, let at = email.firstIndex(of: "@") else { return email }
        let name = email[..<at]
        return "\(name.prefix(1))\(String(repeating: "•", count: max(1, name.count - 1)))\(email[at...])"
    }
    @State private var deleting = false
    @State private var error: String?
    @State private var loaded = false
    @State private var billingPrompt: BillingPrompt?
    @State private var billingBusy = false
    @State private var billingError: String?
    @State private var billingNote: String?
    @State private var spotifyBusy = false
    @State private var spotifyError: String?
    @State private var confirmSpotifyDisconnect = false
    @State private var streak = StreakService.shared
    @AppStorage("settings.showStreak") private var showStreak = true
    @AppStorage("settings.haptics") private var haptics = true
    @AppStorage(DoubleTapReaction.key) private var doubleTapReaction = DoubleTapReaction.standard
    @State private var showDoubleTap = false
    @State private var cacheCleared = false

    private static func hourLabel(_ hour: Int) -> String {
        var c = DateComponents()
        c.hour = hour
        c.minute = 0
        let date = Calendar.current.date(from: c) ?? Date()
        return date.formatted(date: .omitted, time: .shortened)
    }

    private static func cacheSize() -> String {
        let bytes = URLCache.shared.currentDiskUsage + URLCache.shared.currentMemoryUsage
        return ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    private enum BillingPrompt: String, Identifiable {
        case cancel, resume
        var id: String { rawValue }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                SectionCaption("Subscription")
                SettingsGroup {
                    SettingsRowLabel(
                        symbol: "sparkles",
                        tint: Color(hex: 0xB8860B),
                        title: subscriptions.plan == .aero ? "Disband Aero" : "Disband Free",
                        detail: subscriptionDetail,
                        showsChevron: false
                    )

                    if let sub = subscriptions.subscription {
                        if sub.isApple {
                            SettingsDivider()
                            Button { Task { await manageAppleSubscription() } } label: {
                                SettingsRowLabel(
                                    symbol: "creditcard.fill",
                                    tint: Color(hex: 0x007AFF),
                                    title: "Manage Apple subscription",
                                    detail: sub.isCancellationScheduled ? "Cancelled" : "Cancel or change"
                                )
                            }
                            .buttonStyle(.plain)
                            .disabled(billingBusy)
                        } else if canCancelStripe {
                            SettingsDivider()
                            if sub.isCancellationScheduled {
                                Button { billingPrompt = .resume } label: {
                                    SettingsRowLabel(
                                        symbol: "arrow.clockwise",
                                        tint: Brand.accent,
                                        title: "Resume subscription"
                                    )
                                }
                                .buttonStyle(.plain)
                                .disabled(billingBusy)
                            } else {
                                Button { billingPrompt = .cancel } label: {
                                    SettingsRowLabel(
                                        symbol: "xmark.circle.fill",
                                        tint: Brand.dnd,
                                        title: "Cancel subscription",
                                        showsChevron: false,
                                        destructive: true
                                    )
                                }
                                .buttonStyle(.plain)
                                .disabled(billingBusy)
                            }
                        }
                    }
                }

                if let footnote = billingFootnote {
                    Text(footnote)
                        .font(.footnote)
                        .foregroundStyle(Brand.textMuted)
                        .padding(.horizontal, 24)
                        .padding(.top, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let billingError {
                    Text(billingError)
                        .font(.footnote)
                        .foregroundStyle(Brand.dnd)
                        .padding(.horizontal, 24)
                        .padding(.top, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let billingNote {
                    Text(billingNote)
                        .font(.footnote)
                        .foregroundStyle(Brand.textMuted)
                        .padding(.horizontal, 24)
                        .padding(.top, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                SectionCaption("Notifications")
                SettingsGroup {
                    SettingsToggleRow(symbol: "speaker.wave.2.fill", tint: Color(hex: 0x4641D9),
                                      title: "Sound effects", isOn: $sound)
                    SettingsDivider()
                    SettingsToggleRow(symbol: "bell.fill", tint: Color(hex: 0xF23F43),
                                      title: "Push notifications", isOn: $notifications)
                }

                SectionCaption("Chat")
                SettingsGroup {
                    SettingsToggleRow(symbol: "link", tint: Color(hex: 0x1ABC9C),
                                      title: "Link previews", isOn: $linkPreviews)
                    SettingsDivider()
                    Button { showDoubleTap = true } label: {
                        SettingsRowLabel(symbol: "hand.tap.fill", tint: Color(hex: 0xF0B232),
                                         title: "Double-tap reaction",
                                         detail: doubleTapReaction.isEmpty ? "Off" : doubleTapReaction)
                    }
                    .buttonStyle(.plain)
                    .sheet(isPresented: $showDoubleTap) { DoubleTapReactionSheet() }
                }

                SectionCaption("Daily streak")
                SettingsGroup {
                    SettingsToggleRow(symbol: "flame.fill", tint: Color(hex: 0xFF7A45),
                                      title: "Daily reminder", isOn: $streak.reminderEnabled)
                    if streak.reminderEnabled {
                        SettingsDivider()
                        HStack(spacing: 12) {
                            SettingsRowLabel(symbol: "clock.fill", tint: Color(hex: 0xF0B232),
                                             title: "Remind me at", showsChevron: false)
                                .padding(.trailing, -14)
                            ChoiceRow(title: "Remind me at", selection: $streak.reminderHour,
                                      options: (8...22).map { ($0, Self.hourLabel($0)) }, showsTitle: false)
                                .font(.system(size: 15))
                            .padding(.trailing, 8)
                        }
                        .transition(.opacity)
                    }
                    SettingsDivider()
                    SettingsToggleRow(symbol: "eye.fill", tint: Color(hex: 0xEB459E),
                                      title: "Show streak on You", isOn: $showStreak)
                }
                .animation(Motion.quick, value: streak.reminderEnabled)

                SectionCaption("App")
                SettingsGroup {
                    SettingsToggleRow(symbol: "iphone.radiowaves.left.and.right", tint: Color(hex: 0x9B59B6),
                                      title: "Haptic feedback", isOn: $haptics)
                    SettingsDivider()
                    Button {
                        URLCache.shared.removeAllCachedResponses()
                        Haptics.success()
                        cacheCleared = true
                    } label: {
                        SettingsRowLabel(symbol: "internaldrive.fill", tint: Color(hex: 0x4E5058),
                                         title: "Clear image cache",
                                         detail: cacheCleared ? "Cleared" : Self.cacheSize(),
                                         showsChevron: false)
                    }
                    .buttonStyle(.plain)
                }

                SectionCaption("Connections")
                SettingsGroup {
                    Button {
                        if music.connected == true {
                            confirmSpotifyDisconnect = true
                        } else {
                            Task {
                                spotifyBusy = true
                                spotifyError = await music.connect()
                                spotifyBusy = false
                            }
                        }
                    } label: {
                        HStack {
                            SettingsRowLabel(symbol: "music.note", tint: Color(hex: 0x1DB954),
                                             title: "Spotify",
                                             detail: music.connected == true ? "Connected" : "Connect",
                                             showsChevron: false)
                            if spotifyBusy { ProgressView().controlSize(.small).padding(.trailing, 14) }
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(spotifyBusy)
                }
                Text(spotifyError ?? (music.connected == true && music.limited
                        ? "Spotify only lets Disband read music for a few accounts, and yours isn't one of them yet. Last.fm works for everyone: connect it at disband.dev, under Settings, Connections."
                        : "Shows what you're playing on your profile while Disband is open. One connection works on all your devices."))
                    .font(.footnote)
                    .foregroundStyle(spotifyError == nil ? Brand.textMuted : Brand.dnd)
                    .padding(.horizontal, 24)
                    .padding(.top, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)

                SectionCaption("Privacy & Safety")
                SettingsGroup {
                    SettingsToggleRow(symbol: "tray.fill", tint: Color(hex: 0x4641D9),
                                      title: "Allow message requests", isOn: $messageRequests)
                }
                Text("People who share a space with you can send you a message. It goes to Message Requests until you reply or accept. Friends can always message you, and the official Disband space doesn't count.")
                    .font(.footnote)
                    .foregroundStyle(Brand.textMuted)
                    .padding(.horizontal, 24)
                    .padding(.top, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)

                // The web's My Account basics (report 1083bd33): who you are
                // signed in as, your username (edited in Edit profile, the
                // same rules as the web), and your password.
                SectionCaption("Account")
                SettingsGroup {
                    SettingsRowLabel(symbol: "envelope.fill", tint: Brand.accent,
                                     title: "Email", detail: maskedEmail, showsChevron: false)
                    SettingsDivider()
                    Button { showEditProfile = true } label: {
                        SettingsRowLabel(symbol: "at", tint: Color(hex: 0x3BA55C),
                                         title: "Username", detail: app.profile?.username.map { "@\($0)" })
                    }
                    .buttonStyle(.plain)
                    SettingsDivider()
                    Button { showPassword = true } label: {
                        SettingsRowLabel(symbol: "key.fill", tint: Color(hex: 0xF1C40F),
                                         title: "Change password")
                    }
                    .buttonStyle(.plain)
                }

                SectionCaption("Danger zone")
                SettingsGroup {
                    Button { showDeleteConfirm = true } label: {
                        SettingsRowLabel(symbol: "trash.fill", tint: Brand.dnd,
                                         title: deleting ? "Deleting…" : "Delete account",
                                         showsChevron: false, destructive: true)
                    }
                    .buttonStyle(.plain)
                    .disabled(deleting)
                }

                if let error {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(Brand.dnd)
                        .padding(.horizontal, 24)
                        .padding(.top, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Brand.background)
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .solidNavigationBar()
        .onAppear(perform: loadToggles)
        // Only after the stored values are in, or seeding the toggles would
        // write them straight back.
        .onChange(of: sound) { _, v in if loaded { save(.init(soundEnabled: v)) } }
        .onChange(of: notifications) { _, v in if loaded { save(.init(desktopNotificationsEnabled: v)) } }
        .onChange(of: linkPreviews) { _, v in if loaded { save(.init(linkPreviewsEnabled: v)) } }
        .onChange(of: messageRequests) { _, v in if loaded { save(.init(allowMessageRequests: v)) } }
        .dialog(
            billingPrompt == .resume ? "Resume subscription?" : "Cancel subscription?",
            isPresented: Binding(
                get: { billingPrompt != nil },
                set: { if !$0 { billingPrompt = nil } }
            ),
            titleVisibility: .visible
        ) {
            if billingPrompt == .resume {
                Button("Resume") {
                    Task { await setCancellation(resume: true) }
                }
            } else {
                Button("Cancel subscription", role: .destructive) {
                    Task { await setCancellation(resume: false) }
                }
            }
            Button("Keep subscription", role: .cancel) {}
        } message: {
            Text(
                billingPrompt == .resume
                    ? "Renewal will restart. Your plan will continue after \(billingPeriodEndLabel)."
                    : "You'll keep your plan until \(billingPeriodEndLabel). Renewal stops after that, and payments already made are non-refundable."
            )
        }
        .dialog("Disconnect Spotify?", isPresented: $confirmSpotifyDisconnect,
                            titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                Task {
                    spotifyBusy = true
                    spotifyError = await music.disconnect() ? nil : "Couldn't disconnect Spotify. Try again."
                    spotifyBusy = false
                }
            }
        } message: {
            Text("This removes it from every device. You can connect it again any time.")
        }
        .sheet(isPresented: $showEditProfile) { EditProfileSheet() }
        .sheet(isPresented: $showPassword) { ChangePasswordSheet() }
        .task { email = try? await SupabaseManager.client.auth.session.user.email }
        .dialog("Delete Account?", isPresented: $showDeleteConfirm) {
            Button("Cancel", role: .cancel) { }
            Button("Delete", role: .destructive) {
                deleting = true
                Task { error = await app.deleteAccount(); deleting = false }
            }
        } message: {
            Text("This permanently deletes your account, profile, messages, and all associated data. This cannot be undone.")
        }
    }

    private var canCancelStripe: Bool {
        guard let sub = subscriptions.subscription, !sub.isApple else { return false }
        return ["active", "trialing", "past_due"].contains(sub.status)
    }

    private var subscriptionDetail: String {
        if billingBusy { return "Updating…" }
        guard let sub = subscriptions.subscription else {
            return subscriptions.plan == .aero ? "Gifted time" : "No active subscription"
        }
        if sub.isCancellationScheduled {
            return "Cancels \(formattedPeriodEnd)"
        }
        if sub.status == "past_due" { return "Payment issue" }
        if sub.status == "canceled" { return "Cancelled" }
        if let end = RelativeTime.date(from: sub.currentPeriodEnd) {
            return "Renews \(end.formatted(date: .abbreviated, time: .omitted))"
        }
        return sub.status.capitalized
    }

    private var billingPeriodEndLabel: String {
        guard let end = RelativeTime.date(from: subscriptions.subscription?.currentPeriodEnd) else {
            return "the end of the current billing period"
        }
        return end.formatted(date: .long, time: .omitted)
    }

    private var formattedPeriodEnd: String {
        guard let end = RelativeTime.date(from: subscriptions.subscription?.currentPeriodEnd) else {
            return "at period end"
        }
        return end.formatted(date: .abbreviated, time: .omitted)
    }

    private var billingFootnote: String? {
        if let sub = subscriptions.subscription {
            if sub.isApple {
                return "Apple manages this subscription. Cancelling stops renewal and keeps Aero until the period ends; Apple handles refund requests."
            }
            if sub.status == "canceled" {
                return "This subscription has ended."
            }
            return "Cancelling stops future renewals. You keep Aero until the end of the current billing period; payments already made are non-refundable."
        }
        if subscriptions.plan == .aero {
            return "This Aero time was gifted and does not renew."
        }
        return nil
    }

    private func setCancellation(resume: Bool) async {
        billingBusy = true
        billingError = nil
        billingNote = nil
        let message = await subscriptions.setCancellation(resume: resume)
        billingBusy = false
        if let message {
            billingError = message
        } else {
            billingNote = resume
                ? "Renewal resumed."
                : "Cancellation scheduled. Aero stays active until \(billingPeriodEndLabel)."
        }
    }

    private func manageAppleSubscription() async {
        billingError = nil
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive }) else {
            openURL(Self.appleSubscriptionsURL)
            return
        }
        do {
            try await AppStore.showManageSubscriptions(in: scene)
        } catch {
            openURL(Self.appleSubscriptionsURL)
        }
    }

    private static let appleSubscriptionsURL = URL(string: "https://apps.apple.com/account/subscriptions")!

    private func loadToggles() {
        sound = app.profile?.soundEnabled ?? true
        notifications = app.profile?.desktopNotificationsEnabled ?? true
        linkPreviews = app.profile?.linkPreviewsEnabled ?? true
        messageRequests = app.profile?.allowMessageRequests ?? true
        DispatchQueue.main.async { loaded = true }
    }

    private func save(_ patch: DatabaseService.ProfilePatch) {
        Task { error = await app.saveProfile(patch) }
    }
}


/// Change your password, as the web's `PasswordModal`: at least 6
/// characters, typed twice, saved with `auth.updateUser`.
struct ChangePasswordSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var confirm = ""
    @State private var saving = false
    @State private var error: String?
    @State private var done = false

    var body: some View {
        NavigationStack {
            AppForm {
                AppSection {
                    SecureField("New password", text: $password).textContentType(.newPassword)
                    SecureField("Confirm new password", text: $confirm).textContentType(.newPassword)
                } footer: {
                    Text(done ? "Password changed." : "At least 6 characters.")
                }
                FormError(text: error)
            }
            .navigationTitle("Change Password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) { CloseButton(label: "Cancel") { dismiss() } }
                BarItem(placement: .confirmationAction) {
                    ConfirmButton("Save", busy: saving) { Task { await save() } }.disabled(password.isEmpty || confirm.isEmpty)
                }
            }
        }
        .sheetDetents([.medium])
    }

    private func save() async {
        error = nil
        guard password.count >= 6 else { error = "Password must be at least 6 characters."; return }
        guard password == confirm else { error = "Passwords do not match."; return }
        saving = true
        defer { saving = false }
        do {
            try await SupabaseManager.client.auth.update(user: UserAttributes(password: password))
            done = true
            try? await Task.sleep(for: .seconds(1))
            dismiss()
        } catch {
            let text = error.localizedDescription
            self.error = text.localizedCaseInsensitiveContains("different from the old")
                ? "Choose a password you haven't used before."
                : (text.count < 140 ? text : "Couldn't change your password. Try again.")
        }
    }
}
