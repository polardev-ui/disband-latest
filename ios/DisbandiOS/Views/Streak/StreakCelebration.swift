import Photos
import SwiftUI
import UIKit

/*
 Streak colours, friend streaks in the DM list, and the milestone screen.

 The flame burns a new colour at each badge level (7, 30, 60, 90, 100, 180 and
 365 days), the same as the web (STREAK_COLOURS in src/lib/streak.ts) and the
 badge_streak0 … badge_streak7 emblems generated from BadgeArt.tsx.

 Milestones are notifications the server writes (migrations 0306 and 0307):
 `streak:me:<days>` for your own run and `streak:dm:<thread>:<days>` for one
 with a friend. A fresh unread one opens the celebration screen once, with a
 picture to save or share (to Snapchat, Instagram and so on).
*/

enum StreakStyle {
    struct Tier {
        let flame: Color
        let core: Color
    }

    /// The days each badge level is reached at. Matches streak_levels().
    static let levels = [7, 30, 60, 90, 100, 180, 365]
    /// Friend streaks show in the DM list from this many days.
    static let friendShownFrom = 3

    private static let colours: [(flame: UInt32, core: UInt32)] = [
        (0xFF9F43, 0xFFE29A),
        (0xFF7A45, 0xFFD166),
        (0xF5455C, 0xFFC4A3),
        (0xE83E8C, 0xFFC2DF),
        (0xA259FF, 0xE4D2FF),
        (0x3D8BFF, 0xC6E0FF),
        (0x19C3B3, 0xC9FFF5),
        (0xFFC233, 0xFFF8DC),
    ]

    /// The level a run of `days` reaches: 0 under a week, 7 at a year.
    static func level(_ days: Int) -> Int { levels.filter { $0 <= days }.count }

    /// The badge-art key for a level ("streak" is level 1, the badge's own key).
    static func artKey(level: Int) -> String {
        let l = max(0, min(7, level))
        return l == 1 ? "streak" : "streak\(l)"
    }

    /// The asset name of a level's flame.
    static func imageName(level: Int) -> String { "badge_" + artKey(level: level) }

    static func tier(level: Int) -> Tier {
        let c = colours[max(0, min(7, level))]
        return Tier(flame: Color(hex: c.flame), core: Color(hex: c.core))
    }

    static func tier(days: Int) -> Tier { tier(level: level(days)) }

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func dayKey(_ date: Date) -> String { dayFormatter.string(from: date) }
}

extension DmThread {
    /// The friend streak as the list shows it: the count while it's alive
    /// (the pair's last day was today or yesterday), else 0.
    var liveStreak: Int {
        guard let count = streakCount, count > 0, let streakDay,
              let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: Date()) else { return 0 }
        return streakDay >= StreakStyle.dayKey(yesterday) ? count : 0
    }
}

/// A flame and the streak's days, in the streak's colour.
struct FriendStreakChip: View {
    let days: Int

    var body: some View {
        let level = StreakStyle.level(days)
        HStack(spacing: 2) {
            Image(StreakStyle.imageName(level: level))
                .resizable()
                .interpolation(.high)
                .frame(width: 13, height: 13)
            Text("\(days)")
                .font(.system(size: 12, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(StreakStyle.tier(level: level).flame)
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(days)-day streak")
    }
}

// MARK: - Milestones

/// One milestone to celebrate, from its notification.
struct StreakMoment: Identifiable {
    /// The notification's id.
    let id: String
    let days: Int
    let title: String
    let body: String?
    /// Set for a streak with a friend.
    let threadId: String?
    var me: Profile?
    var friend: Profile?
}

@MainActor
@Observable
final class StreakCelebrations {
    static let shared = StreakCelebrations()

    /// The milestone on screen.
    var showing: StreakMoment?
    private var queue: [StreakMoment] = []
    private var userId: String?
    private var current: StreakMoment?
    private var checking = false

    private init() {}

    private func shownKey(_ uid: String) -> String { "streak.celebrated.\(uid)" }

    /// Open any milestone from the last three days that hasn't had its screen
    /// on this device. Called after the day is counted and when the app comes
    /// back to the front.
    func check(userId: String) async {
        if self.userId != userId { queue = []; self.userId = userId }
        guard !checking else { return }
        checking = true
        defer { checking = false }
        let iso = ISO8601DateFormatter()
        let since = iso.string(from: Date().addingTimeInterval(-3 * 86_400))
        let rows: [AppNotification] = (try? await SupabaseManager.client
            .from("notifications")
            .select("*")
            .eq("user_id", value: userId)
            .eq("type", value: "streak")
            .eq("read", value: false)
            .gte("created_at", value: since)
            .newestFirst()
            .limit(5)
            .execute().value) ?? []
        let seen = Set(UserDefaults.standard.stringArray(forKey: shownKey(userId)) ?? [])
        let waiting = Set(queue.map(\.id) + [showing?.id].compactMap { $0 })
        // Oldest first, so a 3-day streak comes before the 7-day one.
        for row in rows.reversed() where !seen.contains(row.id) && !waiting.contains(row.id) {
            guard self.userId == userId, let moment = await moment(for: row, userId: userId) else { continue }
            enqueue(moment)
        }
    }

    /// Show a streak notification's screen again (from the notifications list).
    func open(_ row: AppNotification, userId: String) async {
        self.userId = userId
        guard let moment = await moment(for: row, userId: userId) else { return }
        if showing == nil { showing = moment } else { queue.insert(moment, at: 0) }
    }

    /// The screen is up: it won't open by itself again.
    func appeared(_ moment: StreakMoment) {
        current = moment
        guard let userId else { return }
        var shown = UserDefaults.standard.stringArray(forKey: shownKey(userId)) ?? []
        guard !shown.contains(moment.id) else { return }
        shown.append(moment.id)
        UserDefaults.standard.set(Array(shown.suffix(60)), forKey: shownKey(userId))
    }

    /// The screen closed: mark its notification read and show the next.
    func finished() {
        if let moment = current, let userId {
            Task { try? await DatabaseService.markNotificationRead(id: moment.id, currentUserId: userId) }
        }
        current = nil
        guard !queue.isEmpty else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            if showing == nil, !queue.isEmpty { showing = queue.removeFirst() }
        }
    }

    private func enqueue(_ moment: StreakMoment) {
        if showing == nil { showing = moment } else { queue.append(moment) }
    }

    private func moment(for row: AppNotification, userId: String) async -> StreakMoment? {
        guard let link = Self.parse(row.link) else { return nil }
        var friendId: String?
        if let threadId = link.threadId {
            struct Pair: Decodable { let user_a: String; let user_b: String }
            if let pair: Pair = try? await SupabaseManager.client
                .from("dm_threads")
                .select("user_a, user_b")
                .eq("id", value: threadId)
                .single()
                .execute().value {
                friendId = pair.user_a == userId ? pair.user_b : pair.user_a
            }
        }
        let profiles = (try? await DatabaseService.profiles(ids: [userId] + [friendId].compactMap { $0 })) ?? [:]
        return StreakMoment(id: row.id, days: link.days, title: row.title, body: row.body,
                            threadId: link.threadId, me: profiles[userId],
                            friend: friendId.flatMap { profiles[$0] })
    }

    /// `streak:me:<days>` or `streak:dm:<thread>:<days>`.
    static func parse(_ link: String?) -> (days: Int, threadId: String?)? {
        guard let link, link.hasPrefix("streak:") else { return nil }
        let parts = link.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        if parts.count == 3, parts[1] == "me", let days = Int(parts[2]), days > 0 { return (days, nil) }
        if parts.count == 4, parts[1] == "dm", !parts[2].isEmpty, let days = Int(parts[3]), days > 0 {
            return (days, parts[2])
        }
        return nil
    }
}

extension View {
    /// Shows milestone screens over the app for the signed-in account.
    func streakCelebrations(userId: String?) -> some View {
        modifier(StreakCelebrationHost(userId: userId))
    }
}

private struct StreakCelebrationHost: ViewModifier {
    let userId: String?
    @State private var center = StreakCelebrations.shared

    func body(content: Content) -> some View {
        content
            .sheet(item: $center.showing, onDismiss: { center.finished() }) { moment in
                StreakCelebrationSheet(moment: moment)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
    }
}

/// The milestone screen: the flame, what you reached and the picture to share.
struct StreakCelebrationSheet: View {
    let moment: StreakMoment
    @Environment(\.dismiss) private var dismiss
    @State private var image: UIImage?
    @State private var lit = false
    @State private var saveState: SaveState = .idle

    private enum SaveState { case idle, saving, saved, failed }

    private var level: Int { StreakStyle.level(moment.days) }
    private var tier: StreakStyle.Tier { StreakStyle.tier(level: level) }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                ZStack {
                    Circle()
                        .fill(RadialGradient(colors: [tier.flame.opacity(0.45), tier.flame.opacity(0)],
                                             center: .center, startRadius: 0, endRadius: 90))
                        .frame(width: 180, height: 180)
                        .scaleEffect(lit ? 1 : 0.5)
                    Image(StreakStyle.imageName(level: level))
                        .resizable()
                        .interpolation(.high)
                        .frame(width: 92, height: 92)
                        .scaleEffect(lit ? 1 : 0.3)
                        .shadow(color: tier.flame.opacity(0.6), radius: 18)
                }
                .padding(.top, 18)

                VStack(spacing: 8) {
                    Text(moment.title)
                        .font(.system(size: 26, weight: .heavy))
                        .foregroundStyle(Brand.textPrimary)
                        .multilineTextAlignment(.center)
                    if let body = moment.body {
                        Text(body)
                            .font(.system(size: 15))
                            .foregroundStyle(Brand.textSecondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 24)

                Group {
                    if let image {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                    } else {
                        RoundedRectangle(cornerRadius: 18)
                            .fill(Brand.elevated)
                            .aspectRatio(9.0 / 16.0, contentMode: .fit)
                            .overlay(ProgressView())
                    }
                }
                .frame(height: 340)
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .shadow(color: .black.opacity(0.35), radius: 14, y: 6)

                actions
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .background(Brand.background.ignoresSafeArea())
        .task { image = await StreakShareImage.render(moment) }
        .onAppear {
            StreakCelebrations.shared.appeared(moment)
            Haptics.success()
            withAnimation(Motion.pop.delay(0.1)) { lit = true }
        }
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if let image {
                let picture = Image(uiImage: image)
                ShareLink(item: picture, preview: SharePreview(moment.title, image: picture)) {
                    Label("Share", systemImage: "square.and.arrow.up")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(tier.flame, in: .capsule)
                }
                .buttonStyle(PressScaleStyle())

                Button {
                    Task { await save(image) }
                } label: {
                    Label(saveLabel, systemImage: saveState == .saved ? "checkmark" : "arrow.down.to.line")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Brand.textPrimary)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(Brand.elevated, in: .capsule)
                }
                .buttonStyle(PressScaleStyle())
                .disabled(saveState == .saving || saveState == .saved)
            }

            if let threadId = moment.threadId, let friend = moment.friend {
                Button {
                    dismiss()
                    NotificationRouter.shared.handleTap(source: threadId)
                } label: {
                    Text("Message \(friend.name)")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Brand.textPrimary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }

            Button("Done") { dismiss() }
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Brand.textMuted)
                .frame(maxWidth: .infinity, minHeight: 40)
        }
    }

    private var saveLabel: String {
        switch saveState {
        case .idle: "Save to Photos"
        case .saving: "Saving…"
        case .saved: "Saved to Photos"
        case .failed: "Couldn't save. Try again"
        }
    }

    private func save(_ image: UIImage) async {
        saveState = .saving
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited, let data = image.pngData() else {
            saveState = .failed
            return
        }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }
            saveState = .saved
            Haptics.success()
        } catch {
            saveState = .failed
        }
    }
}

// MARK: - The picture to share

/// A 1080×1920 story-sized PNG of the streak: the flame in its colour, the
/// count, both faces and where to get Disband.
enum StreakShareImage {
    @MainActor
    static func render(_ moment: StreakMoment) async -> UIImage? {
        async let mine = face(moment.me)
        async let theirs = face(moment.friend)
        let (me, friend) = await (mine, theirs)
        let card = StreakShareCard(days: moment.days, me: me,
                                   friend: moment.threadId == nil ? nil : friend)
        let renderer = ImageRenderer(content: card)
        renderer.proposedSize = ProposedViewSize(width: 1080, height: 1920)
        renderer.scale = 1
        return renderer.uiImage
    }

    private static func face(_ profile: Profile?) async -> StreakShareCard.Face? {
        guard let profile else { return nil }
        var picture: UIImage?
        if let raw = profile.avatarUrl, let url = URL(string: raw),
           let (data, _) = try? await URLSession.shared.data(from: url) {
            picture = UIImage(data: data)
        }
        return StreakShareCard.Face(name: profile.name, picture: picture)
    }
}

struct StreakShareCard: View {
    struct Face {
        let name: String
        let picture: UIImage?
    }

    let days: Int
    let me: Face?
    let friend: Face?

    /// Sparks around the flame, placed the same way every time.
    private static let embers: [(x: CGFloat, y: CGFloat, r: CGFloat, o: Double)] = [
        (180, 520, 9, 0.7), (900, 460, 12, 0.6), (260, 820, 6, 0.5), (840, 760, 8, 0.65),
        (120, 1080, 7, 0.45), (960, 1040, 10, 0.5), (330, 380, 5, 0.55), (760, 330, 6, 0.6),
        (980, 1300, 6, 0.35), (90, 1380, 8, 0.35), (620, 300, 4, 0.5), (430, 1000, 5, 0.3),
    ]

    var body: some View {
        let level = StreakStyle.level(days)
        let tier = StreakStyle.tier(level: level)
        ZStack {
            Color(hex: 0x0B0B12)
            RadialGradient(colors: [tier.flame.opacity(0.55), tier.flame.opacity(0)],
                           center: UnitPoint(x: 0.5, y: 0.36), startRadius: 0, endRadius: 900)
            ForEach(Array(Self.embers.enumerated()), id: \.offset) { _, e in
                Circle()
                    .fill(tier.core.opacity(e.o))
                    .frame(width: e.r * 2, height: e.r * 2)
                    .position(x: e.x, y: e.y)
            }

            VStack(spacing: 0) {
                HStack(spacing: 22) {
                    Image("DisbandMark")
                        .renderingMode(.template)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 78, height: 78)
                    Text("Disband")
                        .font(.system(size: 62, weight: .heavy))
                }
                .foregroundStyle(.white)
                .padding(.top, 140)

                Spacer(minLength: 0)

                Image(StreakStyle.imageName(level: level))
                    .resizable()
                    .interpolation(.high)
                    .frame(width: 500, height: 500)
                    .shadow(color: tier.flame.opacity(0.85), radius: 70)

                Text("\(days)")
                    .font(.system(size: 280, weight: .black, design: .rounded))
                    .foregroundStyle(LinearGradient(colors: [tier.core, tier.flame],
                                                    startPoint: .top, endPoint: .bottom))
                    .padding(.top, -30)
                Text(friend == nil ? "DAYS IN A ROW" : "DAY STREAK")
                    .font(.system(size: 54, weight: .heavy))
                    .tracking(12)
                    .foregroundStyle(.white.opacity(0.92))
                    .padding(.top, -24)
                if level > 0 {
                    Text("LEVEL \(level)")
                        .font(.system(size: 32, weight: .heavy))
                        .tracking(6)
                        .foregroundStyle(tier.core)
                        .padding(.horizontal, 30)
                        .padding(.vertical, 12)
                        .background(tier.flame.opacity(0.25), in: .capsule)
                        .overlay(Capsule().strokeBorder(tier.flame, lineWidth: 3))
                        .padding(.top, 28)
                }

                faces(tier)
                    .padding(.top, 56)

                Spacer(minLength: 0)

                Image("AppStoreBadge")
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
                    .frame(height: 140)
                    .accessibilityLabel("Download Disband on the App Store")
                Text("disband.dev")
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.6))
                    .padding(.top, 24)
                    .padding(.bottom, 120)
            }
        }
        .frame(width: 1080, height: 1920)
        .environment(\.colorScheme, .dark)
    }

    @ViewBuilder private func faces(_ tier: StreakStyle.Tier) -> some View {
        let people = [me, friend].compactMap { $0 }
        if !people.isEmpty {
            VStack(spacing: 22) {
                HStack(spacing: -34) {
                    ForEach(Array(people.enumerated()), id: \.offset) { _, face in
                        avatar(face, tier)
                    }
                }
                Text(people.map(\.name).joined(separator: " & "))
                    .font(.system(size: 44, weight: .bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .padding(.horizontal, 80)
            }
        }
    }

    private func avatar(_ face: Face, _ tier: StreakStyle.Tier) -> some View {
        Group {
            if let picture = face.picture {
                Image(uiImage: picture).resizable().scaledToFill()
            } else {
                Circle()
                    .fill(Color(seed: face.name))
                    .overlay(Text(Profile.initials(of: face.name))
                        .font(.system(size: 64, weight: .bold))
                        .foregroundStyle(.white))
            }
        }
        .frame(width: 170, height: 170)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(tier.flame, lineWidth: 8))
        .overlay(Circle().strokeBorder(Color(hex: 0x0B0B12), lineWidth: 2).padding(-1))
    }
}
