import Foundation
import Observation
import SwiftUI
import UserNotifications

/*
 The daily streak: open Disband on consecutive days to keep it going. Counted
 on the server (touch_streak, migration 0306) so the web, desktop and phone
 apps share one streak, by calendar day in the local time zone. The last
 answer is kept in UserDefaults so the card draws at once on launch.

 The streak badge levels up at 7, 30, 60, 90, 100, 180 and 365 days, and those
 are the milestones the card celebrates. A run that breaks can be restored
 within 3 days; the card offers it only where the app may link out to pay
 (the US App Store), and says nothing about it anywhere else.
*/

/// A broken run that can still be restored.
struct StreakOffer: Codable, Equatable {
    let streak: Int
    let missed: Int
    let brokenStart: String
    let brokenLastDay: String
    /// The last day (yyyy-MM-dd) it can be restored on.
    let until: String
    /// The streak after restoring: the old run, the missed days and the run since.
    let restoredTo: Int

    enum CodingKeys: String, CodingKey {
        case streak, missed, until
        case brokenStart = "broken_start"
        case brokenLastDay = "broken_last_day"
        case restoredTo = "restored_to"
    }
}

/// What touch_streak answers.
struct StreakSnapshot: Codable, Equatable {
    let current: Int
    let best: Int
    let level: Int
    let nextLevelDays: Int?
    let runStart: String?
    let lastDay: String?
    let today: String
    let restore: StreakOffer?

    enum CodingKeys: String, CodingKey {
        case current, best, level, today, restore
        case nextLevelDays = "next_level_days"
        case runStart = "run_start"
        case lastDay = "last_day"
    }
}

@MainActor
@Observable
final class StreakService {
    static let shared = StreakService()

    private(set) var current = 0
    private(set) var best = 0
    /// The streak badge's level, from the best run (0 below a week).
    private(set) var level = 0
    /// Set while a broken run can still be restored.
    private(set) var restore: StreakOffer?
    /// The current run's days, yyyy-MM-dd.
    private var runStart: String?
    private var lastDay: String?
    private var nextLevelDays: Int?
    /// Set when today's visit reached a milestone; the card celebrates once.
    var milestoneReached: Int?

    var reminderEnabled: Bool {
        didSet {
            defaults.set(reminderEnabled, forKey: Keys.reminder)
            Task { await scheduleReminder() }
        }
    }
    var reminderHour: Int {
        didSet {
            defaults.set(reminderHour, forKey: Keys.reminderHour)
            Task { await scheduleReminder() }
        }
    }

    /// The streak badge's levels, which are also the card's milestones.
    static let milestones = [7, 30, 60, 90, 100, 180, 365]
    /// What a restore costs. The checkout route charges the same.
    static let restorePrice = "$0.99"

    private let defaults = UserDefaults.standard
    private enum Keys {
        static func snapshot(_ userId: String) -> String { "streak.server.\(userId)" }
        static let reminder = "streak.reminder"
        static let reminderHour = "streak.reminderHour"
    }
    private static let reminderId = "disband.streak.reminder"

    private var userId: String?
    /// The local day this account was last counted on, so coming back to the
    /// front on the same day costs nothing.
    private var countedDay: String?
    private var touching = false

    private init() {
        reminderEnabled = defaults.object(forKey: Keys.reminder) as? Bool ?? false
        reminderHour = defaults.object(forKey: Keys.reminderHour) as? Int ?? 19
    }

    /// The signed-in account changed (nil when signed out): show its last
    /// known streak at once, then count today.
    func start(userId: String?) async {
        guard userId != self.userId else { return }
        self.userId = userId
        countedDay = nil
        milestoneReached = nil
        if let userId, let data = defaults.data(forKey: Keys.snapshot(userId)),
           let saved = try? JSONDecoder().decode(StreakSnapshot.self, from: data) {
            apply(saved, celebrate: false)
            // A saved run whose last day is before yesterday has lapsed.
            if let last = saved.lastDay, let lastDate = Self.date(last),
               let gap = Calendar.current.dateComponents([.day], from: lastDate, to: Self.startOfToday).day, gap > 1 {
                current = 0
            }
        } else {
            current = 0; best = 0; level = 0; restore = nil; runStart = nil; lastDay = nil; nextLevelDays = nil
        }
        if userId != nil { await touch() } else { await scheduleReminder() }
    }

    /// Count today. Call when the app becomes active.
    func recordVisit() {
        guard userId != nil, countedDay != Self.key(Date()) else { return }
        Task { await touch() }
    }

    /// Ask the server to count today and say where the streak stands.
    /// `force` asks again on a day already counted (after paying for a restore).
    func touch(force: Bool = false) async {
        guard let userId, !touching else { return }
        let today = Self.key(Date())
        if !force, countedDay == today { return }
        touching = true
        defer { touching = false }
        do {
            // Minutes ahead of UTC, so friend streaks count your messages by your own day.
            struct Params: Encodable { let p_day: String; let p_tz_offset: Int }
            let snapshot: StreakSnapshot = try await SupabaseManager.client
                .rpc("touch_streak", params: Params(p_day: today,
                                                    p_tz_offset: TimeZone.current.secondsFromGMT() / 60))
                .execute().value
            guard self.userId == userId else { return }
            let levelBefore = level
            countedDay = today
            apply(snapshot, celebrate: true)
            if let data = try? JSONEncoder().encode(snapshot) {
                defaults.set(data, forKey: Keys.snapshot(userId))
            }
            // A new level changes the badge on your profile.
            if snapshot.level != levelBefore { BadgeService.shared.invalidate(userId) }
            await scheduleReminder()
            // A milestone today (yours, or one with a friend) gets its screen.
            await StreakCelebrations.shared.check(userId: userId)
        } catch {
            // Offline: the next time the app comes forward tries again.
        }
    }

    private func apply(_ s: StreakSnapshot, celebrate: Bool) {
        let before = current
        current = s.current
        best = s.best
        level = s.level
        restore = s.restore
        runStart = s.runStart
        lastDay = s.lastDay
        nextLevelDays = s.nextLevelDays
        if celebrate, s.current != before, Self.milestones.contains(s.current) {
            milestoneReached = s.current
        }
    }

    /// Days opened in the current run that fall in the last two weeks.
    private var recentDays: Set<String> {
        guard current > 0, let runStart, let lastDay,
              let first = Self.date(runStart), let last = Self.date(lastDay) else { return [] }
        let cutoff = Calendar.current.date(byAdding: .day, value: -14, to: last) ?? last
        var days: Set<String> = []
        var day = max(first, cutoff)
        while day <= last {
            days.insert(Self.key(day))
            guard let next = Calendar.current.date(byAdding: .day, value: 1, to: day) else { break }
            day = next
        }
        return days
    }

    /// The days of the current week (Mon–Sun) and whether each was visited.
    var week: [(label: String, visited: Bool, isToday: Bool)] {
        var cal = Calendar.current
        cal.firstWeekday = 2
        let today = Date()
        guard let start = cal.dateInterval(of: .weekOfYear, for: today)?.start else { return [] }
        let symbols = ["M", "T", "W", "T", "F", "S", "S"]
        return (0..<7).compactMap { i in
            guard let day = cal.date(byAdding: .day, value: i, to: start) else { return nil }
            return (symbols[i], recentDays.contains(Self.key(day)), cal.isDate(day, inSameDayAs: today))
        }
    }

    /// The next milestone to aim for.
    var nextMilestone: Int { nextLevelDays ?? Self.milestones.first { $0 > current } ?? (current + 100) }

    // MARK: Reminder

    /// Tomorrow evening's nudge (or tonight's, if today isn't counted yet).
    /// Replaced on every visit, so it only fires on days you haven't opened
    /// the app.
    func scheduleReminder() async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.reminderId])
        guard reminderEnabled else { return }

        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }

        let visitedToday = countedDay == Self.key(Date())
        var day = Calendar.current.dateComponents([.year, .month, .day], from: visitedToday
            ? Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()
            : Date())
        day.hour = reminderHour
        day.minute = 0
        if let fire = Calendar.current.date(from: day), fire <= Date() { return }

        let content = UNMutableNotificationContent()
        content.title = current > 1 ? "Keep your \(current)-day streak going 🔥" : "Your people are talking"
        content.body = current > 1
            ? "Pop into Disband today so your streak doesn't reset."
            : "Catch up on what you missed in your spaces and DMs."
        content.sound = .default
        let trigger = UNCalendarNotificationTrigger(dateMatching: day, repeats: false)
        try? await center.add(UNNotificationRequest(identifier: Self.reminderId, content: content, trigger: trigger))
    }

    // MARK: Dates

    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    private static func key(_ date: Date) -> String { formatter.string(from: date) }
    private static func date(_ key: String) -> Date? { formatter.date(from: key) }
    private static var startOfToday: Date { Calendar.current.startOfDay(for: Date()) }
}

/// The streak on the You tab: the flame, this week's days, the next goal and,
/// in the US App Store, the offer to restore a streak that just broke.
struct DailyStreakCard: View {
    @State private var streak = StreakService.shared
    @State private var celebrate = false
    @State private var opening = false
    @State private var restoreError: String?
    @Environment(\.openURL) private var openURL

    /// Apple lets the app link out to its own checkout only in the US storefront.
    private var canRestore: Bool { CallKitAvailability.storefrontCountry == "USA" }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            summary
            if canRestore, let offer = streak.restore {
                Divider().overlay(Color.white.opacity(0.06))
                restoreRow(offer)
            }
        }
        .padding(16)
        .background(Brand.surface, in: .rect(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Color.white.opacity(0.06)))
        .onAppear(perform: celebrateIfNeeded)
        .onChange(of: streak.milestoneReached) { _, _ in celebrateIfNeeded() }
    }

    private func restoreRow(_ offer: StreakOffer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Your \(offer.streak)-day streak ended. Restore it by \(Self.dayLabel(offer.until)) and it comes back as \(offer.restoredTo) days.")
                .font(.system(size: 13))
                .foregroundStyle(Brand.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let restoreError {
                Text(restoreError).font(.system(size: 12)).foregroundStyle(Color(hex: 0xF23F43))
            }
            Button {
                Task { await openRestore() }
            } label: {
                Text(opening ? "Opening…" : "Restore for \(StreakService.restorePrice)")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .frame(height: 34)
                    .background(tier.flame, in: .capsule)
            }
            .buttonStyle(PressScaleStyle())
            .disabled(opening)
        }
    }

    private func openRestore() async {
        guard !opening else { return }
        opening = true
        restoreError = nil
        do {
            openURL(try await DatabaseService.streakCheckoutURL())
        } catch {
            restoreError = error.localizedDescription
            await streak.touch(force: true)
        }
        opening = false
    }

    /// "Thursday 10 December" for a yyyy-MM-dd day.
    private static func dayLabel(_ day: String) -> String {
        let parse = DateFormatter()
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.dateFormat = "yyyy-MM-dd"
        guard let date = parse.date(from: day) else { return day }
        let show = DateFormatter()
        show.locale = Locale(identifier: "en_GB")
        show.setLocalizedDateFormatFromTemplate("EEEEdMMMM")
        return show.string(from: date)
    }

    private var summary: some View {
        HStack(spacing: 14) {
            ZStack {
                // The flame burns hotter (a new colour) at every badge level.
                Circle()
                    .fill(tier.flame.opacity(0.18))
                    .frame(width: 52, height: 52)
                    .shadow(color: tier.flame.opacity(0.45), radius: celebrate ? 16 : 6)
                Image(StreakStyle.imageName(level: StreakStyle.level(streak.current)))
                    .resizable()
                    .interpolation(.high)
                    .frame(width: 32, height: 32)
                    .scaleEffect(celebrate ? 1.25 : 1)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(streak.current)")
                        .font(.system(size: 22, weight: .heavy))
                        .contentTransition(.numericText())
                    Text("day streak")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Brand.textSecondary)
                    Spacer(minLength: 0)
                    Text("Next: \(streak.nextMilestone)")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Brand.textMuted)
                }
                .foregroundStyle(Brand.textPrimary)
                HStack(spacing: 6) {
                    ForEach(Array(streak.week.enumerated()), id: \.offset) { _, day in
                        VStack(spacing: 4) {
                            Circle()
                                .fill(day.visited ? tier.flame : Brand.elevated)
                                .frame(width: 20, height: 20)
                                .overlay {
                                    if day.visited {
                                        Image(systemName: "checkmark").font(.system(size: 9, weight: .heavy)).foregroundStyle(.white)
                                    }
                                }
                                .overlay(Circle().strokeBorder(day.isToday ? Brand.textPrimary.opacity(0.6) : .clear, lineWidth: 1.5))
                            Text(day.label).font(.system(size: 10, weight: .semibold)).foregroundStyle(Brand.textMuted)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(streak.current) day streak. Best \(streak.best).")
    }

    private var tier: StreakStyle.Tier { StreakStyle.tier(days: streak.current) }

    private func celebrateIfNeeded() {
        guard streak.milestoneReached != nil else { return }
        streak.milestoneReached = nil
        Haptics.success()
        withAnimation(Motion.pop) { celebrate = true }
        withAnimation(Motion.settle.delay(0.6)) { celebrate = false }
    }
}
