import SwiftUI

extension Notification.Name {
    /// Posted after you show or hide one of your badges, so badge rows that
    /// are already on screen reload.
    static let ownBadgesChanged = Notification.Name("disband.ownBadgesChanged")
}

/// Choose which of your badges appear beside your name. Hiding one only takes
/// it off your profile; you keep it and can show it again any time.
struct BadgeSettingsView: View {
    @Environment(AppState.self) private var app

    @State private var badges: [(badge: AwardedBadge, visible: Bool)] = []
    @State private var loading = true
    @State private var busyKey: String?
    @State private var error: String?

    var body: some View {
        AppForm {
            if loading {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            } else {
                AppSection {
                    if badges.isEmpty {
                        FormEmptyState(symbol: "rosette", title: "No badges yet")
                    }
                    ForEach(badges, id: \.badge.id) { entry in
                        Toggle(isOn: binding(for: entry.badge.def.key)) {
                            HStack(spacing: 12) {
                                BadgeIcon(key: entry.badge.def.key, color: entry.badge.def.color, size: 24)
                                    .frame(width: 42, height: 42)
                                    .background(Brand.elevated, in: Squircle())
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.badge.def.name)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(Brand.textPrimary)
                                    Text(entry.badge.def.description)
                                        .font(.system(size: 13))
                                        .foregroundStyle(Brand.textMuted)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                        .disabled(busyKey == entry.badge.def.key)
                    }
                } footer: {
                    if !badges.isEmpty { Text("Hidden badges stay yours. Turn them back on whenever you like.") }
                }
                AppSection {
                    Link(destination: AppConfig.webAppURL.appendingPathComponent("badges")) {
                        Label("Every badge and how to get it", systemImage: "arrow.up.right")
                    }
                }
            }
            FormError(text: error)
        }
        .solidNavigationBar()
        .navigationTitle("Badges")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        guard let uid = app.currentUserId else { return }
        badges = await BadgeService.shared.ownBadges(uid)
        loading = false
    }

    private func binding(for key: String) -> Binding<Bool> {
        Binding(
            get: { badges.first { $0.badge.def.key == key }?.visible ?? true },
            set: { value in Task { await set(key, visible: value) } }
        )
    }

    private func set(_ key: String, visible: Bool) async {
        guard let uid = app.currentUserId,
              let index = badges.firstIndex(where: { $0.badge.def.key == key }) else { return }
        let previous = badges[index].visible
        badges[index].visible = visible
        busyKey = key
        error = nil
        if await BadgeService.shared.setVisible(uid, key: key, visible: visible) {
            NotificationCenter.default.post(name: .ownBadgesChanged, object: nil)
        } else {
            badges[index].visible = previous
            error = "Couldn't update that badge. Try again."
        }
        busyKey = nil
    }
}
