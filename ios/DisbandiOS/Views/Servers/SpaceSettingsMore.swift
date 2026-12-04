import Charts
import PhotosUI
import Supabase
import SwiftUI

/*
 The newer pages of Space Settings, as on the web: welcome messages, insights,
 apps and webhooks. Emoji, stickers and sounds are in SpaceExpressionsAdmin.
*/

// MARK: - Welcome messages

/// Tether greets each new member in a channel, with words the space writes
/// (migration 0243).
struct WelcomeAdminView: View {
    let server: Server

    @State private var enabled = false
    @State private var channelId: String?
    @State private var message = ""
    @State private var channels: [Channel] = []
    @State private var preview: String?
    @State private var loaded = false
    @State private var saved: Settings?
    @State private var busy = false
    @State private var error: String?
    @ObservedObject private var expressions = ExpressionStore.shared

    struct Settings: Decodable, Equatable {
        var enabled: Bool?
        var channelId: String?
        var message: String?
        enum CodingKeys: String, CodingKey {
            case enabled = "welcome_enabled"
            case channelId = "welcome_channel_id"
            case message = "welcome_message"
        }
    }

    private struct Args: Encodable, Sendable {
        let p_server_id: String
        let p_enabled: Bool
        let p_channel_id: String?
        let p_message: String?
        enum CodingKeys: String, CodingKey { case p_server_id, p_enabled, p_channel_id, p_message }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(p_server_id, forKey: .p_server_id)
            try c.encode(p_enabled, forKey: .p_enabled)
            try c.encode(p_channel_id, forKey: .p_channel_id)
            try c.encode(p_message, forKey: .p_message)
        }
    }

    private static let placeholders: [(token: String, what: String)] = [
        ("$user", "Mentions them"), ("$username", "Their username"), ("$displayname", "Their display name"),
        ("$server", "This space's name"), ("$membercount", "Number of members"), ("$ordinal", "The same, as 42nd"),
        ("$owner", "The owner's username"), ("$date", "Today's date"),
    ]
    private static let standard = "**Welcome to $server, $user!** You're our $ordinal member."
    private static let limit = 1000

    /// Where it posts when no channel is chosen.
    private var automatic: Channel? {
        channels.first { ["welcome", "welcomes", "welcome-chat"].contains($0.name.lowercased()) }
    }

    private var current: Settings {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        return Settings(enabled: enabled, channelId: channelId, message: text.isEmpty ? nil : text)
    }

    var body: some View {
        AppForm {
            AppSection {
                Toggle(isOn: $enabled) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Send a welcome message")
                        Text("Tether greets each new member. Bots aren't greeted.")
                            .font(.system(size: 13)).foregroundStyle(Brand.textMuted)
                    }
                }
                ChoiceRow(title: "Channel", selection: $channelId,
                          options: [(String?.none, automatic.map { "#\($0.name) (automatic)" } ?? "A channel called #welcome")]
                              + channels.map { (Optional($0.id), "#\($0.name)") })
            } footer: {
                if enabled && loaded && channelId == nil && automatic == nil {
                    Text("There's no #welcome channel yet, so pick where to post.").foregroundStyle(Brand.idle)
                }
            }

            AppSection {
                TextField(Self.standard, text: $message, axis: .vertical)
                    .lineLimit(3...8)
                    .onChange(of: message) {
                        if message.count > Self.limit { message = String(message.prefix(Self.limit)) }
                    }
                FlowLayout(spacing: 7) {
                    ForEach(Self.placeholders, id: \.token) { item in
                        Button {
                            Haptics.tap()
                            let gap = message.isEmpty || message.hasSuffix(" ") || message.hasSuffix("\n") ? "" : " "
                            message += gap + item.token
                        } label: {
                            Text(item.token)
                                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                                .foregroundStyle(Brand.accentText)
                                .padding(.horizontal, 9)
                                .frame(height: 30)
                                .background(Brand.accent.opacity(0.14), in: Squircle())
                        }
                        .buttonStyle(PressScaleStyle(scale: 0.94))
                        .accessibilityLabel("\(item.token): \(item.what)")
                    }
                }
                .padding(.vertical, 2)
            } header: {
                Text("Message")
            } footer: {
                Text("Tap one to add it. They're filled in when someone joins.")
            }

            if let preview {
                AppSection("Preview") {
                    HStack(alignment: .top, spacing: 12) {
                        AvatarView(url: "https://api.joshclark.xyz/v1/images/tether.png", name: "Tether", size: 40)
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text("Tether").font(.system(size: 16, weight: .semibold))
                                AppTag()
                            }
                            CustomEmojiText.text(preview, store: expressions, font: .systemFont(ofSize: 15)) { part in
                                ChatMarkdown.render(part, baseFont: .systemFont(ofSize: 15),
                                                    baseColor: UIColor(Brand.textPrimary),
                                                    mentionColor: UIColor(Brand.accent), revealSpoilers: false)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            FormError(text: error)
        }
        .disabled(!loaded)
        .solidNavigationBar()
        .navigationTitle("Welcome Messages")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            BarItem(placement: .confirmationAction) {
                ConfirmButton("Save", busy: busy, action: save).disabled(!loaded || current == saved)
            }
        }
        .task { await load() }
        .task(id: message) {
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let text = message.isEmpty ? Self.standard : message
            if let filled: String = try? await SupabaseManager.client
                .rpc("preview_welcome_message", params: ["p_server_id": server.id, "p_message": text])
                .execute().value { preview = filled }
        }
    }

    private func load() async {
        async let rows: [Settings]? = try? SupabaseManager.client.from("servers")
            .select("welcome_enabled, welcome_channel_id, welcome_message")
            .eq("id", value: server.id).limit(1).execute().value
        async let all = try? DatabaseService.channels(serverId: server.id)
        channels = (await all ?? []).filter { $0.type == .text && $0.parentId == nil }.sorted { $0.position < $1.position }
        guard let row = await rows?.first else {
            error = "Couldn't load these settings. Check your connection and try again."
            return
        }
        enabled = row.enabled == true
        channelId = row.channelId
        message = row.message ?? ""
        saved = current
        loaded = true
    }

    private func save() {
        let next = current
        busy = true
        error = nil
        Task {
            do {
                try await SupabaseManager.client.rpc("set_welcome_settings", params: Args(
                    p_server_id: server.id, p_enabled: next.enabled == true,
                    p_channel_id: next.channelId, p_message: next.message
                )).execute()
                saved = next
                Haptics.success()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

// MARK: - Insights

/// How the space is doing, in totals only (migration 0281).
struct InsightsView: View {
    let server: Server

    struct Insights: Decodable {
        struct Day: Decodable, Identifiable {
            let day: String
            let messages: Int
            let joins: Int
            var id: String { day }
        }
        struct Busy: Decodable, Identifiable {
            let id: String
            let name: String
            let messages: Int
        }
        let members: Int
        let joins7d, joins30d, messages7d, messages30d, active7d, active30d: Int
        let daily: [Day]
        let topChannels: [Busy]
        enum CodingKeys: String, CodingKey {
            case members, daily
            case joins7d = "joins_7d", joins30d = "joins_30d"
            case messages7d = "messages_7d", messages30d = "messages_30d"
            case active7d = "active_7d", active30d = "active_30d"
            case topChannels = "top_channels"
        }
    }

    @State private var data: Insights?
    @State private var error: String?
    @State private var picked: String?

    var body: some View {
        AppForm {
            if let data {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                    tile("Members", data.members, "\(data.joins30d.formatted()) joined this month")
                    tile("New members", data.joins7d, "in the last 7 days")
                    tile("Messages", data.messages7d, "\(data.messages30d.formatted()) in 30 days")
                    tile("Active members", data.active7d, "\(data.active30d.formatted()) this month")
                }
                AppSection {
                    chart(data.daily)
                } header: {
                    Text("Messages per day")
                } footer: {
                    Text("The last 14 days. Tap a day for its numbers.")
                }
                AppSection("Busiest channels this week") {
                    if data.topChannels.isEmpty {
                        Text("No messages this week yet.").foregroundStyle(Brand.textMuted)
                    }
                    let top = max(1, data.topChannels.map(\.messages).max() ?? 1)
                    ForEach(data.topChannels) { channel in
                        VStack(alignment: .leading, spacing: 7) {
                            HStack {
                                Label(channel.name, systemImage: "number").lineLimit(1)
                                Spacer(minLength: 8)
                                Text(channel.messages.formatted()).monospacedDigit().foregroundStyle(Brand.textMuted)
                            }
                            .font(.system(size: 15, weight: .medium))
                            bar(Double(channel.messages) / Double(top))
                        }
                        .padding(.vertical, 2)
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .refreshable { await load() }
        .solidNavigationBar()
        .navigationTitle("Insights")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func tile(_ title: String, _ value: Int, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Brand.textSecondary)
            Text(value.formatted())
                .font(.system(size: 27, weight: .bold)).monospacedDigit()
                .foregroundStyle(Brand.textPrimary)
                .minimumScaleFactor(0.7).lineLimit(1)
            Text(detail).font(.system(size: 12)).foregroundStyle(Brand.textMuted).lineLimit(1).minimumScaleFactor(0.85)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.06)))
        .accessibilityElement(children: .combine)
    }

    private func bar(_ part: Double) -> some View {
        GeometryReader { box in
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 3, style: .continuous).fill(Brand.elevated)
                RoundedRectangle(cornerRadius: 3, style: .continuous).fill(Brand.accent)
                    .frame(width: max(4, box.size.width * part))
            }
        }
        .frame(height: 6)
    }

    private func chart(_ days: [Insights.Day]) -> some View {
        let shown = days.first { $0.day == picked } ?? days.last
        return VStack(alignment: .leading, spacing: 10) {
            if let shown {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(shown.messages.formatted()).font(.system(size: 20, weight: .bold)).monospacedDigit()
                    Text(shown.messages == 1 ? "message" : "messages").foregroundStyle(Brand.textSecondary)
                    if shown.joins > 0 {
                        Text("+\(shown.joins) joined").foregroundStyle(Brand.online)
                    }
                    Spacer(minLength: 4)
                    Text(shown.day == days.last?.day ? "Today" : Self.label(shown.day)).foregroundStyle(Brand.textMuted)
                }
                .font(.system(size: 14, weight: .medium))
            }
            Chart(days) { day in
                BarMark(x: .value("Day", day.day), y: .value("Messages", day.messages), width: .ratio(0.7))
                    .foregroundStyle(day.day == shown?.day ? Brand.accent : Brand.accent.opacity(0.4))
                    .cornerRadius(4)
                    .accessibilityLabel(Self.label(day.day))
                    .accessibilityValue("\(day.messages) messages, \(day.joins) joined")
            }
            .chartXAxis {
                AxisMarks(values: [days.first?.day, days.last?.day].compactMap { $0 }) { value in
                    AxisValueLabel(anchor: value.index == 0 ? .topLeading : .topTrailing) {
                        if let day = value.as(String.self) {
                            Text(day == days.last?.day ? "Today" : Self.label(day)).foregroundStyle(Brand.textMuted)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) { _ in
                    AxisGridLine().foregroundStyle(Brand.divider)
                    AxisValueLabel().foregroundStyle(Brand.textMuted)
                }
            }
            .chartXSelection(value: $picked)
            .frame(height: 170)
        }
        .padding(.vertical, 4)
    }

    private static func label(_ day: String) -> String {
        let reader = DateFormatter()
        reader.locale = Locale(identifier: "en_US_POSIX")
        reader.dateFormat = "yyyy-MM-dd"
        return reader.date(from: day)?.formatted(.dateTime.day().month(.abbreviated)) ?? day
    }

    private func load() async {
        do {
            data = try await SupabaseManager.client.rpc("server_insights", params: ["p_server_id": server.id]).execute().value
            error = nil
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Apps

/// The bots in this space, with a way to remove them.
struct AppsAdminView: View {
    let server: Server
    let canRemove: Bool

    private struct Row: Decodable, Identifiable {
        let userId: String
        let joinedAt: String?
        let profile: Profile
        var id: String { userId }
        enum CodingKeys: String, CodingKey {
            case profile
            case userId = "user_id", joinedAt = "joined_at"
        }
    }

    @State private var bots: [Row]?
    @State private var removing: Row?
    @State private var error: String?

    var body: some View {
        AppForm {
            if let bots {
                AppSection {
                    if bots.isEmpty {
                        FormEmptyState(symbol: "cpu", title: "No apps yet",
                                       message: "Bots added to this space show up here.")
                    }
                    ForEach(bots) { bot in
                        HStack(spacing: 12) {
                            AvatarView(url: bot.profile.avatarUrl, name: bot.profile.name, size: 40)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(bot.profile.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                                    AppTag()
                                }
                                if let added = RelativeTime.date(from: bot.joinedAt) {
                                    Text("Added \(added.formatted(.dateTime.day().month(.abbreviated).year()))")
                                        .font(.system(size: 13)).foregroundStyle(Brand.textMuted)
                                }
                            }
                            Spacer(minLength: 8)
                            if canRemove {
                                Button("Remove", role: .destructive) { removing = bot }
                                    .buttonStyle(AppButtonStyle(filled: false))
                            }
                        }
                    }
                } footer: {
                    Text("Find more in the Bot Marketplace on disband.dev, or open a bot's invite link here.")
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .refreshable { await load() }
        .solidNavigationBar()
        .navigationTitle("Apps")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .dialog("Remove \(removing?.profile.name ?? "this app")?", isPresented: Binding(
            get: { removing != nil }, set: { if !$0 { removing = nil } }
        )) {
            Button("Remove", role: .destructive) {
                guard let bot = removing else { return }
                Task {
                    do {
                        try await ServerAdmin.kick(serverId: server.id, userId: bot.userId)
                        bots?.removeAll { $0.id == bot.id }
                        error = nil
                    } catch { self.error = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It leaves the space and stops working here. You can add it again later.")
        }
    }

    private func load() async {
        do {
            let rows: [Row] = try await SupabaseManager.client.from("server_members")
                .select("user_id, joined_at, profile:profiles!server_members_user_id_fkey!inner(\(DatabaseService.profileColumns))")
                .eq("server_id", value: server.id).eq("profile.is_bot", value: true)
                .limit(200).execute().value
            bots = rows.filter { $0.userId != server.ownerId }.sorted { $0.profile.name.localizedCaseInsensitiveCompare($1.profile.name) == .orderedAscending }
            error = nil
        } catch { self.error = "Couldn't load this space's apps. Try again." }
    }
}

// MARK: - Webhooks

/// Addresses that post into a channel from outside Disband.
enum WebhookAdmin {
    struct Creator: Decodable, Hashable {
        let username: String?
        let displayName: String?
        enum CodingKeys: String, CodingKey { case username; case displayName = "display_name" }
    }

    struct Webhook: Decodable, Identifiable, Hashable {
        let id: String
        let name: String
        let avatarUrl: String?
        let channelId: String
        let createdAt: String?
        let lastUsedAt: String?
        let createdBy: Creator?
        let url: String
        enum CodingKeys: String, CodingKey {
            case id, name, url
            case avatarUrl = "avatar_url", channelId = "channel_id", createdAt = "created_at"
            case lastUsedAt = "last_used_at", createdBy = "created_by"
        }
    }

    private struct One: Decodable { let webhook: Webhook }
    private struct Many: Decodable { let webhooks: [Webhook] }

    static func list(serverId: String) async throws -> [Webhook] {
        let data = try await StaffAPI.request("/api/server-webhooks?serverId=\(serverId)")
        return try JSONDecoder().decode(Many.self, from: data).webhooks
    }

    static func create(serverId: String, channelId: String) async throws -> Webhook {
        let data = try await StaffAPI.request("/api/server-webhooks", method: "POST",
                                              body: ["serverId": serverId, "channelId": channelId])
        return try JSONDecoder().decode(One.self, from: data).webhook
    }

    static func update(_ id: String, _ changes: [String: Any]) async throws -> Webhook {
        let data = try await StaffAPI.request("/api/server-webhooks/\(id)", method: "PATCH", body: changes)
        return try JSONDecoder().decode(One.self, from: data).webhook
    }

    static func delete(_ id: String) async throws {
        _ = try await StaffAPI.request("/api/server-webhooks/\(id)", method: "DELETE")
    }
}

struct WebhooksAdminView: View {
    let server: Server

    @State private var hooks: [WebhookAdmin.Webhook]?
    @State private var channels: [Channel] = []
    @State private var opened: WebhookAdmin.Webhook?
    @State private var creating = false
    @State private var error: String?

    var body: some View {
        AppForm {
            if let hooks {
                AppSection {
                    if hooks.isEmpty {
                        FormEmptyState(symbol: "link", title: "No webhooks yet",
                                       message: channels.isEmpty ? "Create a text channel before adding a webhook."
                                           : "Create one to post messages here from another service.")
                    }
                    ForEach(hooks) { hook in
                        Button { opened = hook } label: {
                            HStack(spacing: 12) {
                                AvatarView(url: hook.avatarUrl, name: hook.name, size: 40)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(hook.name).font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(Brand.textPrimary).lineLimit(1)
                                    Text("#\(channels.first { $0.id == hook.channelId }?.name ?? "channel")")
                                        .font(.system(size: 13)).foregroundStyle(Brand.textMuted).lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(Brand.textMuted.opacity(0.7))
                            }
                        }
                    }
                } footer: {
                    Text("Webhooks post into a channel from services like GitHub. Treat a webhook's URL like a password: anyone who has it can post.")
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .refreshable { await load() }
        .solidNavigationBar()
        .navigationTitle("Integrations")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            BarItem(placement: .topBarTrailing) {
                ConfirmButton("New webhook", symbol: "plus", busy: creating, action: create)
                    .disabled(hooks == nil || channels.isEmpty)
            }
        }
        .navigationDestination(item: $opened) { hook in
            WebhookEditView(hook: hook, channels: channels) { updated in
                if let updated {
                    hooks = hooks?.map { $0.id == updated.id ? updated : $0 }
                } else {
                    hooks?.removeAll { $0.id == hook.id }
                }
            }
        }
        .task { await load() }
    }

    private func load() async {
        async let all = try? DatabaseService.channels(serverId: server.id)
        do {
            let list = try await WebhookAdmin.list(serverId: server.id)
            channels = (await all ?? []).filter { $0.type == .text && $0.parentId == nil }.sorted { $0.position < $1.position }
            hooks = list
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func create() {
        guard let channel = channels.first else { return }
        creating = true
        Task {
            do {
                let hook = try await WebhookAdmin.create(serverId: server.id, channelId: channel.id)
                hooks?.insert(hook, at: 0)
                opened = hook
                error = nil
            } catch { self.error = error.localizedDescription }
            creating = false
        }
    }
}

struct WebhookEditView: View {
    @State private var hook: WebhookAdmin.Webhook
    let channels: [Channel]
    /// The changed webhook, or nil once it's deleted.
    var onChange: (WebhookAdmin.Webhook?) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var channelId: String
    @State private var picture: PhotosPickerItem?
    @State private var busy = false
    @State private var copied = false
    @State private var confirmReset = false
    @State private var confirmDelete = false
    @State private var error: String?

    init(hook: WebhookAdmin.Webhook, channels: [Channel], onChange: @escaping (WebhookAdmin.Webhook?) -> Void) {
        _hook = State(initialValue: hook)
        _name = State(initialValue: hook.name)
        _channelId = State(initialValue: hook.channelId)
        self.channels = channels
        self.onChange = onChange
    }

    private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var dirty: Bool { clean != hook.name || channelId != hook.channelId }

    var body: some View {
        AppForm {
            VStack(spacing: 10) {
                PhotosPicker(selection: $picture, matching: .images) {
                    AvatarView(url: hook.avatarUrl, name: hook.name, size: 84)
                        .overlay(alignment: .bottomTrailing) { EditPip(symbol: "camera.fill") }
                }
                .buttonStyle(PressScaleStyle(scale: 0.96))
                .accessibilityLabel("Change picture")
                if hook.avatarUrl != nil {
                    Button("Remove picture") { change(["avatar_url": NSNull()]) }
                        .buttonStyle(AppButtonStyle(filled: false))
                }
            }
            .frame(maxWidth: .infinity)

            AppSection("Name") {
                TextField("Webhook name", text: $name)
                    .onChange(of: name) { if name.count > 80 { name = String(name.prefix(80)) } }
            }
            AppSection("Posts in") {
                ChoiceRow(title: "Channel", selection: $channelId, options: channels.map { ($0.id, "#\($0.name)") })
            }
            AppSection {
                Button {
                    UIPasteboard.general.string = hook.url
                    Haptics.success()
                    copied = true
                } label: {
                    Label(copied ? "Copied" : "Copy URL", systemImage: copied ? "checkmark" : "doc.on.doc")
                        .contentTransition(.symbolEffect(.replace))
                }
                Button { confirmReset = true } label: { Label("Reset URL", systemImage: "arrow.clockwise") }
            } footer: {
                Text(details)
            }
            AppSection {
                Button(role: .destructive) { confirmDelete = true } label: { Label("Delete Webhook", systemImage: "trash") }
            }
            FormError(text: error)
        }
        .disabled(busy)
        .solidNavigationBar()
        .navigationTitle(hook.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            BarItem(placement: .confirmationAction) {
                ConfirmButton("Save", busy: busy) { change(["name": clean, "channel_id": channelId]) }
                    .disabled(!dirty || clean.isEmpty)
            }
        }
        .onChange(of: picture) { _, item in
            guard let item else { return }
            picture = nil
            busy = true
            Task {
                if let data = try? await item.loadTransferable(type: Data.self),
                   let uploaded = try? await MediaService.uploadImage(data) {
                    change(["avatar_url": uploaded.url])
                } else {
                    error = "That image couldn't be uploaded. Try another."
                    busy = false
                }
            }
        }
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(2))
            copied = false
        }
        .dialog("Reset this URL?", isPresented: $confirmReset) {
            Button("Reset URL", role: .destructive) { change(["reset_token": true]) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The old URL stops working straight away. Anything using it needs the new one.")
        }
        .dialog("Delete \(hook.name)?", isPresented: $confirmDelete) {
            Button("Delete Webhook", role: .destructive, action: delete)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its URL stops working immediately. Messages it already posted stay in the channel.")
        }
    }

    private var details: String {
        var parts: [String] = []
        if let made = RelativeTime.date(from: hook.createdAt) {
            let by = hook.createdBy.flatMap { $0.displayName ?? $0.username }.map { " by \($0)" } ?? ""
            parts.append("Created \(made.formatted(.dateTime.day().month(.abbreviated).year()))\(by).")
        }
        parts.append(RelativeTime.date(from: hook.lastUsedAt).map {
            "Last used \($0.formatted(date: .abbreviated, time: .shortened))."
        } ?? "Not used yet.")
        return parts.joined(separator: " ")
    }

    private func change(_ changes: [String: Any]) {
        busy = true
        error = nil
        Task {
            do {
                hook = try await WebhookAdmin.update(hook.id, changes)
                name = changes["name"] == nil ? name : hook.name
                onChange(hook)
                Haptics.success()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }

    private func delete() {
        busy = true
        Task {
            do {
                try await WebhookAdmin.delete(hook.id)
                onChange(nil)
                dismiss()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// The small accent badge on a picture you can change.
struct EditPip: View {
    var symbol = "pencil"

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 12, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: 28, height: 28)
            .background(Brand.accent, in: Squircle())
            .overlay(Squircle().stroke(Brand.background, lineWidth: 3))
            .accessibilityHidden(true)
    }
}
