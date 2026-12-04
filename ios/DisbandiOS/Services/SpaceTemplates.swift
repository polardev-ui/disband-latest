import Foundation
import Supabase

/// Channels and roles a new space starts with, in the shape the database's
/// `create_server_from_template` takes (the web builds the same one from a
/// Discord template).
struct SpaceStarter: Identifiable {
    let id: String
    let name: String
    let detail: String
    let symbol: String
    let tint: UInt32
    /// Nil makes the plain space: a couple of text channels and one for voice.
    let groups: [Group]?

    struct Group {
        let name: String
        let channels: [Channel]
    }

    struct Channel: Hashable {
        enum Kind { case text, notice, forum, voice, stage }
        let name: String
        var kind: Kind = .text

        var symbol: String {
            switch kind {
            case .text: return "number"
            case .notice: return "megaphone.fill"
            case .forum: return "bubble.left.and.text.bubble.right.fill"
            case .voice: return "speaker.wave.2.fill"
            case .stage: return "dot.radiowaves.left.and.right"
            }
        }
    }

    var channels: [Channel] { groups?.flatMap(\.channels) ?? Self.plain }

    private static let plain = [Channel(name: "general"), Channel(name: "welcome"), Channel(name: "General", kind: .voice)]

    static let all: [SpaceStarter] = [
        SpaceStarter(id: "friends", name: "Friends", detail: "A place to hang out and call", symbol: "person.2.fill", tint: 0xEB459E, groups: [
            Group(name: "Hangout", channels: [Channel(name: "general"), Channel(name: "photos"), Channel(name: "plans")]),
            Group(name: "Voice", channels: [Channel(name: "Lounge", kind: .voice), Channel(name: "Movie night", kind: .voice)]),
        ]),
        SpaceStarter(id: "gaming", name: "Gaming", detail: "Find a squad and share clips", symbol: "gamecontroller.fill", tint: 0x4641D9, groups: [
            Group(name: "Text", channels: [Channel(name: "general"), Channel(name: "looking-to-play"), Channel(name: "clips")]),
            Group(name: "Voice", channels: [Channel(name: "Lobby", kind: .voice), Channel(name: "Squad 1", kind: .voice), Channel(name: "Squad 2", kind: .voice)]),
        ]),
        SpaceStarter(id: "study", name: "Study group", detail: "Homework, notes and quiet rooms", symbol: "book.fill", tint: 0x23A55A, groups: [
            Group(name: "Study", channels: [Channel(name: "general"), Channel(name: "homework-help"), Channel(name: "notes")]),
            Group(name: "Rooms", channels: [Channel(name: "Study room", kind: .voice), Channel(name: "Quiet room", kind: .voice)]),
        ]),
        SpaceStarter(id: "community", name: "Community", detail: "Rules, news, ideas and events", symbol: "globe.europe.africa.fill", tint: 0xE67E22, groups: [
            Group(name: "Info", channels: [Channel(name: "rules", kind: .notice), Channel(name: "announcements", kind: .notice)]),
            Group(name: "Chat", channels: [Channel(name: "general"), Channel(name: "introductions"), Channel(name: "ideas", kind: .forum)]),
            Group(name: "Voice", channels: [Channel(name: "Lounge", kind: .voice), Channel(name: "Events", kind: .stage)]),
        ]),
        SpaceStarter(id: "plain", name: "Start from scratch", detail: "Two channels and a voice room", symbol: "sparkles", tint: 0x5C5F6B, groups: nil),
    ]

    /// The template the database reads, or nil for the plain space.
    var template: AnyJSON? {
        guard let groups else { return nil }
        var categories: [AnyJSON] = []
        var rows: [AnyJSON] = []
        for (index, group) in groups.enumerated() {
            let key = "c\(index)"
            categories.append(["key": .string(key), "name": .string(group.name), "position": .integer(index)])
            for channel in group.channels {
                let voice = channel.kind == .voice || channel.kind == .stage
                // Everyone reads a notice channel; only the owner and roles they make can post.
                let locked: AnyJSON = ["role": "everyone", "view": true, "post": false, "react": true, "attach": false]
                rows.append([
                    "key": .string("ch\(rows.count)"),
                    "name": .string(channel.name),
                    "type": .string(voice ? "voice" : channel.kind == .forum ? "forum" : "text"),
                    "stage": .bool(channel.kind == .stage),
                    "category": .string(key),
                    "position": .integer(rows.count),
                    "topic": nil, "slow_mode": 0, "user_limit": nil, "tags": [],
                    "overwrites": channel.kind == .notice ? [locked] : [],
                ])
            }
        }
        return [
            "everyone": ["send_messages": true, "add_reactions": true, "attach_files": true],
            "roles": [],
            "categories": .array(categories),
            "channels": .array(rows),
        ]
    }
}

/// A Discord template (discord.new/…), read and translated by the website.
struct DiscordTemplate: Decodable {
    struct Counts: Decodable { let roles: Int; let categories: Int; let channels: Int }
    let title: String
    let serverName: String
    let description: String?
    let template: AnyJSON
    let counts: Counts

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    static func load(_ link: String) async throws -> DiscordTemplate {
        struct Refusal: Decodable { let error: String? }
        let token = try await SupabaseManager.client.auth.session.accessToken
        var url = URLComponents(url: AppConfig.webAppURL.appendingPathComponent("api/discord/template"), resolvingAgainstBaseURL: false)!
        url.queryItems = [URLQueryItem(name: "code", value: link.trimmingCharacters(in: .whitespacesAndNewlines))]
        var request = URLRequest(url: url.url!)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            let said = try? JSONDecoder().decode(Refusal.self, from: data).error
            throw Failure(errorDescription: said ?? "That template couldn't be loaded. Try again in a moment.")
        }
        return try JSONDecoder().decode(DiscordTemplate.self, from: data)
    }
}

extension DatabaseService {
    private struct NewSpace: Encodable {
        let p_name: String
        let p_template: AnyJSON?
        let p_icon_url: String?
        let p_description: String?
    }

    /// Make a space, with the channels and roles of a template if there is one.
    static func createSpace(name: String, iconUrl: String?, template: AnyJSON?) async throws -> Server {
        let id: String = try await SupabaseManager.client
            .rpc(template == nil ? "create_server" : "create_server_from_template",
                 params: NewSpace(p_name: name, p_template: template, p_icon_url: iconUrl, p_description: nil))
            .execute().value
        return try await SupabaseManager.client.from("servers")
            .select("id, name, icon_url, banner_url, description, owner_id, invite_code, vanity_code, created_at, verified, partner")
            .eq("id", value: id).single().execute().value
    }

    /// Which of these people are already in a space.
    static func members(of serverId: String, among ids: [String]) async -> Set<String> {
        struct Row: Decodable { let user_id: String }
        guard !ids.isEmpty else { return [] }
        let rows: [Row] = (try? await SupabaseManager.client.from("server_members").select("user_id")
            .eq("server_id", value: serverId).in("user_id", values: ids).execute().value) ?? []
        return Set(rows.map(\.user_id))
    }
}
