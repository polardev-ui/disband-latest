import Foundation
import Supabase

/**
 Folders and the order of spaces on the rail, saved per account by the web
 and desktop (`server_folders`, `server_list_state`). iOS listed every space
 loose in join order, so folders made on the desktop never showed here.
 Layout follows the web's `computeRailLayout`: loose spaces first by their
 saved position, then each folder (by position) with its spaces.
 Spaces can be moved here too (`move`), in and out of folders; folders
 themselves are still made on the desktop.
 */
enum ServerFolders {
    struct Folder: Decodable, Hashable, Sendable {
        let id: String
        var name: String
        var color: String
        var position: Int

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "Folder"
            color = (try? c.decodeIfPresent(String.self, forKey: .color)) ?? "#5865f2"
            position = (try? c.decodeIfPresent(Int.self, forKey: .position)) ?? 0
        }
        enum CodingKeys: String, CodingKey { case id, name, color, position }
    }

    struct Slot: Decodable, Hashable, Sendable {
        let serverId: String
        let position: Int?
        let folderId: String?
        enum CodingKeys: String, CodingKey {
            case position
            case serverId = "server_id"
            case folderId = "folder_id"
        }
    }

    struct Layout {
        var top: [Server]
        var folders: [(folder: Folder, servers: [Server])]
    }

    static func load() async -> (folders: [Folder], slots: [Slot])? {
        let client = SupabaseManager.client
        async let foldersCall: [Folder]? = try? client.from("server_folders")
            .select("id, name, color, position").order("position").execute().value
        async let slotsCall: [Slot]? = try? client.from("server_list_state")
            .select("server_id, position, folder_id").execute().value
        let (folders, slots) = await (foldersCall, slotsCall)
        guard let folders, let slots else { return nil }
        return (folders, slots)
    }

    static func layout(servers: [Server], folders: [Folder], states: [Slot]) -> Layout {
        let byServer = Dictionary(states.map { ($0.serverId, $0) }, uniquingKeysWith: { a, _ in a })
        let live = Set(folders.map(\.id))
        func position(_ s: Server) -> Int { byServer[s.id]?.position ?? .max }
        func ordered(_ list: [Server]) -> [Server] {
            list.sorted { a, b in
                position(a) != position(b) ? position(a) < position(b) : (a.createdAt ?? "") < (b.createdAt ?? "")
            }
        }
        let top = ordered(servers.filter { s in
            guard let folder = byServer[s.id]?.folderId else { return true }
            return !live.contains(folder)
        })
        let grouped = folders.sorted { $0.position < $1.position }.compactMap { folder -> (Folder, [Server])? in
            let members = ordered(servers.filter { byServer[$0.id]?.folderId == folder.id })
            return members.isEmpty ? nil : (folder, members)
        }
        return Layout(top: top, folders: grouped.map { (folder: $0.0, servers: $0.1) })
    }

    // MARK: - Moving a space

    enum Drop: Hashable {
        case space(String, before: Bool)
        /// The end of a folder.
        case folder(String)
        /// The end of the loose spaces.
        case topEnd
    }

    /// The new slots after dropping a space: the web's `resolveServerDrop`.
    /// Nil when that leaves everything where it was.
    static func move(_ id: String, to drop: Drop, in layout: Layout) -> [Slot]? {
        let top = layout.top.map(\.id)
        let members = Dictionary(uniqueKeysWithValues: layout.folders.map { ($0.folder.id, $0.servers.map(\.id)) })
        func folder(of id: String) -> String? { members.first { $0.value.contains(id) }?.key }
        func ids(_ folder: String?) -> [String] { folder.map { members[$0] ?? [] } ?? top }

        let source = folder(of: id)
        let target: String?
        var list: [String]
        switch drop {
        case .space(let other, let before):
            guard other != id else { return nil }
            target = folder(of: other)
            list = ids(target).filter { $0 != id }
            let index = list.firstIndex(of: other) ?? list.endIndex
            list.insert(id, at: before ? index : min(index + 1, list.endIndex))
        case .folder(let folder):
            target = folder
            list = ids(folder).filter { $0 != id } + [id]
        case .topEnd:
            target = nil
            list = top.filter { $0 != id } + [id]
        }
        if source == target, list == ids(source) { return nil }

        func slots(_ ids: [String], _ folder: String?) -> [Slot] {
            ids.enumerated().map { Slot(serverId: $1, position: $0, folderId: folder) }
        }
        return slots(list, target) + (source == target ? [] : slots(ids(source).filter { $0 != id }, source))
    }

    static func save(_ slots: [Slot], userId: String) async throws {
        struct Row: Encodable {
            let userId: String
            let slot: Slot
            let updatedAt: String

            enum CodingKeys: String, CodingKey {
                case userId = "user_id", serverId = "server_id", position, folderId = "folder_id", updatedAt = "updated_at"
            }

            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                try c.encode(userId, forKey: .userId)
                try c.encode(slot.serverId, forKey: .serverId)
                try c.encode(slot.position ?? 0, forKey: .position)
                try c.encode(slot.folderId, forKey: .folderId)  // null takes it out of its folder
                try c.encode(updatedAt, forKey: .updatedAt)
            }
        }
        let now = ISO8601DateFormatter().string(from: Date())
        try await SupabaseManager.client.from("server_list_state")
            .upsert(slots.map { Row(userId: userId, slot: $0, updatedAt: now) }, onConflict: "user_id,server_id")
            .execute()
    }
}
