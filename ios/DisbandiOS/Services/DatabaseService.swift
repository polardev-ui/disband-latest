import Foundation
import Supabase

/// Thin async wrapper around the Supabase REST (PostgREST) API. Mirrors the
/// queries used by the web app's AppContext. RLS on the backend enforces access.
enum DatabaseService {
    private static var client: SupabaseClient { SupabaseManager.client }

    /// Exactly the columns `Profile` decodes. `profiles(*)` sent every column
    /// of the author's row with every message, about two thirds of a page.
    static let profileColumns = "id,username,display_name,avatar_url,bio,pronouns,status_note,"
        + "status_expires_at,status,preferred_status,banner_url,accent_color,accent_color_2,theme,"
        + "show_owner_badge,show_staff_badge,show_og_badge,show_bounty_badge,sound_enabled,"
        + "desktop_notifications_enabled,link_previews_enabled,created_at,is_bot,"
        + "allow_message_requests,equipped_ring_effect,name_font,name_color,name_color_2,name_gradient_dir"
    private static let authorEmbed = "*, author:profiles(\(profileColumns))"

    // MARK: - Servers

    static func myServers(currentUserId: String) async throws -> [Server] {
        let memberships: [ServerIdRow] = try await client
            .from("server_members")
            .select("server_id")
            .eq("user_id", value: currentUserId)
            .execute().value
        let ids = Array(Set(memberships.map(\.serverId)))
        guard !ids.isEmpty else { return [] }
        // Named columns, not `*`: the row also holds the space's webhook key,
        // which the app has no use for and shouldn't be carrying around.
        return try await client
            .from("servers")
            .select("id, name, icon_url, banner_url, description, owner_id, invite_code, vanity_code, created_at, verified, partner")
            .in("id", values: ids)
            .order("created_at")
            .execute().value
    }

    /// Friend requests waiting for this person's answer (the Friends badge).
    static func incomingFriendRequestCount(userId: String) async -> Int {
        (try? await client.from("friendships")
            .select("id", head: true, count: .exact)
            .eq("addressee_id", value: userId)
            .eq("status", value: "pending")
            .execute().count) ?? 0
    }

    static func channels(serverId: String) async throws -> [Channel] {
        try await client
            .from("channels")
            .select("*")
            .eq("server_id", value: serverId)
            .order("position")
            .execute().value
    }

    static func categories(serverId: String) async throws -> [ChannelCategory] {
        try await client
            .from("channel_categories")
            .select("*")
            .eq("server_id", value: serverId)
            .order("position")
            .execute().value
    }

    /// Embedded profiles via the `get_server_members` RPC: one short URL per
    /// server regardless of size. Embedding through `server_members` directly
    /// worked, but the prior "fetch ids then profiles(ids:)" fallback built a
    /// `profiles?select=*&id=in.(...)` URL past the proxy limit on big servers
    /// and 400'd, so this path never fetches profiles by id at all.
    ///
    /// Page through the RPC. A single call is capped at 1,000 rows, which made
    /// every member past the first thousand invisible on large spaces.
    static func members(serverId: String, pageSize: Int = 500) async throws -> [ServerMember] {
        struct Params: Encodable {
            let p_server_id: String
            let p_page: Int
            let p_page_size: Int
        }
        var all: [ServerMember] = []
        var seen = Set<String>()
        var page = 1
        // 30 * 500 = 15,000 members; enough headroom to avoid an accidental
        // infinite loop if the server ever ignores the offset.
        while page <= 30 {
            let rows: [ServerMember] = try await client
                .rpc("get_server_members", params: Params(
                    p_server_id: serverId,
                    p_page: page,
                    p_page_size: pageSize,
                ))
                .execute().value
            for row in rows where seen.insert(row.userId).inserted {
                all.append(row)
            }
            if rows.count < pageSize { break }
            page += 1
        }
        return all
    }

    /// One page of `members(serverId:)`, for screens that show the first
    /// page straight away and fetch the rest behind it.
    static func membersPage(serverId: String, page: Int, pageSize: Int = 500) async throws -> [ServerMember] {
        struct Params: Encodable {
            let p_server_id: String
            let p_page: Int
            let p_page_size: Int
        }
        return try await client
            .rpc("get_server_members", params: Params(p_server_id: serverId, p_page: page, p_page_size: pageSize))
            .execute().value
    }

    /// Public preview of a server behind an invite code, for the join card.
    /// Readable without being a member, which is the whole point of an invite.
    static func serverByInvite(code: String) async throws -> InvitePreview? {
        let rows: [InvitePreview] = try await client
            .rpc("get_server_by_invite", params: ["p_code": code])
            .execute().value
        return rows.first
    }

    struct InvitePreview: Codable, Sendable, Identifiable {
        let id: String
        let name: String
        let description: String?
        let iconUrl: String?
        let bannerUrl: String?
        let inviteCode: String?
        let memberCount: Int
        var verified: Bool?

        enum CodingKeys: String, CodingKey {
            case id, name, description
            case iconUrl = "icon_url"
            case bannerUrl = "banner_url"
            case inviteCode = "invite_code"
            case memberCount = "member_count"
            case verified
        }
    }

    @discardableResult
    static func joinServer(invite: String) async throws -> String {
        try await client.rpc("join_server_by_invite", params: ["p_code": invite])
            .execute().value
    }

    // MARK: - Discovery

    /// A public, browseable server row from `list_discoverable_servers`. The
    /// web app's discovery panel reads the same shape.
    struct DiscoverableServer: Codable, Sendable, Identifiable, Hashable {
        let id: String
        let name: String
        let iconUrl: String?
        let bannerUrl: String?
        let description: String?
        let ownerId: String
        let ownerName: String?
        let memberCount: Int
        let createdAt: String?
        var verified: Bool?
        /// "Disband Partner", shown when a space isn't verified.
        var partner: Bool?

        enum CodingKeys: String, CodingKey {
            case id, name, description, verified, partner
            case iconUrl = "icon_url"
            case bannerUrl = "banner_url"
            case ownerId = "owner_id"
            case ownerName = "owner_name"
            case memberCount = "member_count"
            case createdAt = "created_at"
        }
    }

    /// Servers with `discoverable = true`, most members first.
    static func discoverableServers() async throws -> [DiscoverableServer] {
        try await client.rpc("list_discoverable_servers").execute().value
    }

    /// Join a discoverable server directly by its id (no invite needed). The
    /// RPC refuses non-discoverable servers and duplicate joins.
    static func joinServerById(serverId: String) async throws {
        try await client.rpc("join_server_by_id", params: ["p_server_id": serverId]).execute()
    }

    static func leaveServer(serverId: String, userId: String) async throws {
        try await client.from("server_members").delete()
            .eq("server_id", value: serverId)
            .eq("user_id", value: userId)
            .execute()
    }

    /// `bannerUrl` was missing here even though `Server` has the field and the
    /// column exists, so a server banner could never be set from iOS.
    static func updateServer(serverId: String, name: String?, description: String?,
                             iconUrl: String?, bannerUrl: String? = nil) async throws {
        var patch: [String: String] = [:]
        if let name { patch["name"] = name }
        if let description { patch["description"] = description }
        if let iconUrl { patch["icon_url"] = iconUrl }
        if let bannerUrl { patch["banner_url"] = bannerUrl }
        guard !patch.isEmpty else { return }
        try await client.from("servers").update(patch).eq("id", value: serverId).execute()
    }

    // MARK: - Channel messages

    static func messages(channelId: String, limit: Int = 50, before: String? = nil) async throws -> [Message] {
        let rows: [Message]
        if let before {
            rows = try await client
                .from("messages")
                .select(authorEmbed)
                .eq("channel_id", value: channelId)
                .lt("created_at", value: before)
                .newestFirst()
                .limit(limit)
                .execute().value
        } else {
            rows = try await client
                .from("messages")
                .select(authorEmbed)
                .eq("channel_id", value: channelId)
                .newestFirst()
                .limit(limit)
                .execute().value
        }
        return rows.reversed()
    }

    static func sendMessage(channelId: String, authorId: String, content: String,
                            attachment: OutgoingAttachment? = nil,
                            replyToId: String? = nil) async throws -> String {
        let payload = NewMessage(channelId: channelId, authorId: authorId, content: content,
                                 attachmentUrl: attachment?.url, attachmentType: attachment?.type,
                                 attachmentKey: attachment?.key, replyToId: replyToId)
        // Return the row id so callers can fire follow-ups (e.g. a Tether
        // ask) against the exact message that was saved.
        let row: InsertedId = try await client.from("messages").insert(payload)
            .select("id").single().execute().value
        return row.id
    }

    /**
     Send one message carrying several attachments.

     The array goes in `attachments` AND the first one is mirrored into the
     legacy `attachment_*` columns. The mirror is not redundant: older clients
     — and the ones that never learn about the array — read only those, so
     without it a five-image message arrives as an empty bubble on anything
     that has not been updated. The web writes the same pair for the same
     reason (`legacyColumns` in `src/lib/message-attachments.ts`).
     */
    static func sendMessageWithAttachments(
        source: ChatSource, authorId: String, content: String,
        attachments: [StoredAttachment], replyToId: String? = nil
    ) async throws -> String {
        // A sticker stays out of the single-attachment columns: their
        // database check predates stickers and would reject the row.
        let first = attachments.first.flatMap { $0.type == .sticker ? nil : $0 }
        let row: InsertedId
        switch source {
        case .channel(let id, _):
            let payload = NewMessage(
                channelId: id, authorId: authorId, content: content,
                attachmentUrl: first?.url, attachmentType: first?.type.rawValue,
                attachmentKey: first?.key, attachmentName: first?.name,
                attachmentSize: first?.size, attachments: attachments,
                replyToId: replyToId)
            row = try await client.from("messages").insert(payload)
                .select("id").single().execute().value
        case .dm(let threadId, _):
            let payload = NewDmMessage(
                threadId: threadId, authorId: authorId, content: content,
                attachmentUrl: first?.url, attachmentType: first?.type.rawValue,
                attachmentKey: first?.key, attachmentName: first?.name,
                attachmentSize: first?.size, attachments: attachments,
                replyToId: replyToId)
            row = try await client.from("dm_messages").insert(payload)
                .select("id").single().execute().value
        case .group(let id, _):
            let payload = NewGroupMessage(
                groupId: id, authorId: authorId, content: content,
                attachmentUrl: first?.url, attachmentType: first?.type.rawValue,
                attachmentKey: first?.key, attachmentName: first?.name,
                attachmentSize: first?.size, attachments: attachments,
                replyToId: replyToId)
            row = try await client.from("group_messages").insert(payload)
                .select("id").single().execute().value
        }
        return row.id
    }

    static func message(byId id: String) async throws -> Message {
        try await client.from("messages").select(authorEmbed)
            .eq("id", value: id).single().execute().value
    }

    static func deleteChannelMessage(id: String) async throws {
        try await client.from("messages").delete().eq("id", value: id).execute()
    }
    static func deleteDmMessage(id: String) async throws {
        try await client.from("dm_messages").delete().eq("id", value: id).execute()
    }
    static func deleteGroupMessage(id: String) async throws {
        try await client.from("group_messages").delete().eq("id", value: id).execute()
    }

    /// Rewrite one of my own messages, as the web does: new text and when.
    /// `table` is messages, dm_messages or group_messages.
    static func editMessage(table: String, id: String, authorId: String, content: String, editedAt: String) async throws {
        struct Edit: Encodable { let content: String; let edited_at: String }
        try await client.from(table)
            .update(Edit(content: content, edited_at: editedAt))
            .eq("id", value: id)
            .eq("author_id", value: authorId)
            .execute()
    }

    // MARK: - Direct messages

    static func myDmThreads(currentUserId: String) async throws -> [DmThread] {
        let threads: [DmThread] = try await client
            .from("dm_threads")
            .select("*")
            .or("user_a.eq.\(currentUserId),user_b.eq.\(currentUserId)")
            .execute().value

        // Hydrate the "other" participant in a single batched query. Doing this
        // per-thread cost one request per row, and a `try?` there meant any
        // transient failure silently rendered the row as "Unknown" forever.
        let friendIds = threads.map { $0.userA == currentUserId ? $0.userB : $0.userA }
        async let profilesTask = profiles(ids: friendIds)
        async let previewsTask = latestDmMessages(threadIds: threads.map(\.id))
        let (byId, latest) = try await (profilesTask, previewsTask)

        return threads.map { thread in
            var thread = thread
            let friendId = thread.userA == currentUserId ? thread.userB : thread.userA
            thread.friend = byId[friendId]
            // `dm_threads` carries no cached preview, so derive it from the
            // newest message instead of leaving every row blank.
            if let message = latest[thread.id] {
                thread.lastMessageAt = message.createdAt
                thread.lastMessagePreview = DirectMessagesViewModel.previewText(for: message)
            }
            return thread
        }
    }

    /// Newest message per thread, fetched in one round-trip.
    ///
    /// Pulls a recent window across all the user's threads and keeps the first
    /// (newest) row seen for each, which avoids a per-thread query.
    static func latestDmMessages(threadIds: [String]) async throws -> [String: DmMessage] {
        guard !threadIds.isEmpty else { return [:] }
        let rows: [DmMessage] = try await client
            .from("dm_messages")
            .select("*")
            .in("thread_id", values: threadIds)
            .newestFirst()
            .limit(400)
            .execute().value

        var newest: [String: DmMessage] = [:]
        for row in rows where newest[row.threadId] == nil {
            newest[row.threadId] = row
        }
        return newest
    }

    @discardableResult
    static func getOrCreateDmThread(friendId: String) async throws -> String {
        try await client.rpc("get_or_create_dm_thread", params: ["p_friend_id": friendId])
            .execute().value
    }

    /// Accept or ignore a message request you received (migration 0193).
    static func respondMessageRequest(threadId: String, accept: Bool) async throws {
        try await client.rpc("respond_message_request", params: [
            "p_thread_id": threadId,
            "p_action": accept ? "accept" : "ignore",
        ]).execute()
    }

    // MARK: - Unread / read state

    struct DmUnreadRow: Decodable {
        let threadId: String
        let unreadCount: Int
        let lastReadAt: String?
        enum CodingKeys: String, CodingKey {
            case threadId = "thread_id"
            case unreadCount = "unread_count"
            case lastReadAt = "last_read_at"
        }
    }

    struct GroupUnreadRow: Decodable {
        let groupId: String
        let unreadCount: Int
        let lastReadAt: String?
        enum CodingKeys: String, CodingKey {
            case groupId = "group_id"
            case unreadCount = "unread_count"
            case lastReadAt = "last_read_at"
        }
    }

    /// Server-authoritative unread DM counts, keyed by thread id.
    static func unreadDmCounts() async throws -> [DmUnreadRow] {
        try await client.rpc("get_dm_unread").execute().value
    }

    /// Server-authoritative unread group counts, keyed by group id.
    static func unreadGroupCounts() async throws -> [GroupUnreadRow] {
        try await client.rpc("get_group_unread").execute().value
    }

    /// Persist the caller's read cursor for a DM thread (cross-device sync).
    static func markDmRead(threadId: String) async throws {
        try await client.rpc("mark_dm_read", params: ["p_thread_id": threadId]).execute()
    }

    /// Persist the caller's read cursor for a group chat (cross-device sync).
    static func markGroupRead(groupId: String) async throws {
        try await client.rpc("mark_group_read", params: ["p_group_id": groupId]).execute()
    }

    static func dmMessages(threadId: String, limit: Int = 50, before: String? = nil) async throws -> [DmMessage] {
        let rows: [DmMessage]
        if let before {
            rows = try await client
                .from("dm_messages")
                .select(authorEmbed)
                .eq("thread_id", value: threadId)
                .lt("created_at", value: before)
                .newestFirst()
                .limit(limit)
                .execute().value
        } else {
            rows = try await client
                .from("dm_messages")
                .select(authorEmbed)
                .eq("thread_id", value: threadId)
                .newestFirst()
                .limit(limit)
                .execute().value
        }
        return rows.reversed()
    }

    static func sendDmMessage(threadId: String, authorId: String, content: String,
                              attachment: OutgoingAttachment? = nil,
                              replyToId: String? = nil) async throws -> String {
        let payload = NewDmMessage(threadId: threadId, authorId: authorId, content: content,
                                   attachmentUrl: attachment?.url, attachmentType: attachment?.type,
                                   attachmentKey: attachment?.key, replyToId: replyToId)
        let row: InsertedId = try await client.from("dm_messages").insert(payload)
            .select("id").single().execute().value
        return row.id
    }

    // MARK: - Group chats

    static func myGroups(currentUserId: String) async throws -> [GroupChat] {
        let rows: [GroupIdRow] = try await client
            .from("group_chat_members")
            .select("group_id")
            .eq("user_id", value: currentUserId)
            .execute().value
        let ids = rows.map(\.groupId)
        guard !ids.isEmpty else { return [] }
        var groups: [GroupChat] = try await client
            .from("group_chats")
            .select("*")
            .in("id", values: ids)
            .order("created_at")
            .execute().value

        // `group_chats` has no members column, so `members` was always nil —
        // groups read "0 members" and a group call rang nobody. One query for
        // every group's roster, profiles embedded.
        struct MemberRow: Decodable {
            let groupId: String
            let profile: Profile?
            enum CodingKeys: String, CodingKey {
                case profile
                case groupId = "group_id"
            }
        }
        let members: [MemberRow] = (try? await client
            .from("group_chat_members")
            .select("group_id, profile:profiles(*)")
            .in("group_id", values: ids)
            .execute().value) ?? []
        let byGroup = Dictionary(grouping: members.compactMap { row in row.profile.map { (row.groupId, $0) } },
                                 by: \.0)
        for index in groups.indices {
            groups[index].members = byGroup[groups[index].id]?.map(\.1) ?? []
        }
        return groups
    }

    static func groupMessages(groupId: String, limit: Int = 50, before: String? = nil) async throws -> [GroupMessage] {
        let rows: [GroupMessage]
        if let before {
            rows = try await client
                .from("group_messages")
                .select(authorEmbed)
                .eq("group_id", value: groupId)
                .lt("created_at", value: before)
                .newestFirst()
                .limit(limit)
                .execute().value
        } else {
            rows = try await client
                .from("group_messages")
                .select(authorEmbed)
                .eq("group_id", value: groupId)
                .newestFirst()
                .limit(limit)
                .execute().value
        }
        return rows.reversed()
    }

    static func sendGroupMessage(groupId: String, authorId: String, content: String,
                                 attachment: OutgoingAttachment? = nil,
                                 replyToId: String? = nil) async throws -> String {
        let payload = NewGroupMessage(groupId: groupId, authorId: authorId, content: content,
                                      attachmentUrl: attachment?.url, attachmentType: attachment?.type,
                                      attachmentKey: attachment?.key, replyToId: replyToId)
        let row: InsertedId = try await client.from("group_messages").insert(payload)
            .select("id").single().execute().value
        return row.id
    }

    /// The id column echoed back by an insert-`.select("id")`, so follow-ups
    /// can target the exact row that was saved.
    struct InsertedId: Decodable {
        let id: String
    }

    // MARK: - Profiles & friends

    static func profile(id: String) async throws -> Profile {
        try await client.from("profiles").select("*").eq("id", value: id).single().execute().value
    }

    /// Fetch many profiles in one round-trip, keyed by id.
    ///
    /// Hydrating lists one profile at a time costs a request per row and turns a
    /// single transient failure into a permanently "Unknown" row.
    /// Look a profile up by its @username, for tapping a mention in chat.
    /// Case-insensitive, because a mention is typed by hand.
    static func profile(username: String) async throws -> Profile? {
        // `_` and `%` are wildcards to ilike: "x_t" matched "xzt", so tapping
        // @x_t opened someone else's profile. Escape them so it's exact.
        let rows: [Profile] = try await client
            .from("profiles")
            .select("*")
            .ilike("username", pattern: likeExact(username))
            .limit(1)
            .execute().value
        return rows.first
    }

    /// A value for `ilike` that matches itself exactly (ignoring case):
    /// `%`, `_` and `\\` are escaped so they aren't treated as wildcards.
    static func likeExact(_ value: String) -> String {
        value.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "%", with: "\\%")
            .replacingOccurrences(of: "_", with: "\\_")
    }

    /// Profiles are fetched in batches: every id lands in a single `in(...)`
    /// filter, so a server with a few hundred members builds a URL past what
    /// the proxies in front of PostgREST accept and the whole list comes back
    /// 400 — emptying the member list on exactly the servers big enough to
    /// need it. 100 ids keeps the worst case near 4 KB.
    private static let profileBatchSize = 100

    static func profiles(ids: [String]) async throws -> [String: Profile] {
        let unique = Array(Set(ids))
        guard !unique.isEmpty else { return [:] }
        let chunks = stride(from: 0, to: unique.count, by: profileBatchSize).map {
            Array(unique[$0 ..< min($0 + profileBatchSize, unique.count)])
        }
        var merged: [String: Profile] = [:]
        try await withThrowingTaskGroup(of: [Profile].self) { group in
            for chunk in chunks {
                group.addTask {
                    try await client
                        .from("profiles")
                        .select("*")
                        .in("id", values: chunk)
                        .execute().value
                }
            }
            for try await rows in group {
                for row in rows { merged[row.id] = row }
            }
        }
        return merged
    }

    /**
     Finds the one account with exactly this username.

     Substring matching turned the add-friend box into a directory: typing "a"
     listed twenty real people with their display names and avatars, so anyone
     could enumerate the platform and add strangers by accident. A username is
     something you are told, not something you browse for, so the match is
     exact — case-insensitively, since it is typed by hand — and a wildcard
     typed into the box is escaped rather than honoured.
     */
    static func searchProfiles(query: String) async throws -> [Profile] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "@"))
        guard !trimmed.isEmpty else { return [] }

        // `%` and `_` are wildcards to ilike; a username containing one must
        // match itself, not everything.
        let escaped = trimmed
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "%", with: "\\%")
            .replacingOccurrences(of: "_", with: "\\_")

        return try await client
            .from("profiles")
            .select("*")
            .ilike("username", pattern: escaped)
            .limit(1)
            .execute().value
    }

    static func friendships(currentUserId: String) async throws -> [Friendship] {
        try await client
            .from("friendships")
            .select("*, requester:profiles!friendships_requester_id_fkey(*), addressee:profiles!friendships_addressee_id_fkey(*)")
            .or("requester_id.eq.\(currentUserId),addressee_id.eq.\(currentUserId)")
            .execute().value
    }

    private struct PairRow: Decodable {
        let id: String
        let requesterId: String
        let status: String
        enum CodingKeys: String, CodingKey {
            case id, status
            case requesterId = "requester_id"
        }
    }

    /// Sends a request, or, when they have already asked you, accepts
    /// theirs. Only one row may exist per pair, so sending back used to fail
    /// and leave both people waiting on each other. Returns true when that
    /// made you friends.
    @discardableResult
    static func sendFriendRequest(from requesterId: String, to addresseeId: String) async throws -> Bool {
        let existing: [PairRow] = try await client.from("friendships")
            .select("id, requester_id, status")
            .or("and(requester_id.eq.\(requesterId),addressee_id.eq.\(addresseeId)),and(requester_id.eq.\(addresseeId),addressee_id.eq.\(requesterId))")
            .execute().value
        if let row = existing.first {
            if row.status == "pending", row.requesterId == addresseeId {
                try await respondToFriendRequest(id: row.id, accept: true)
                return true
            }
            if row.status == "accepted" { return true }
            if row.status == "pending" { return false }
        }
        let payload = NewFriendship(requesterId: requesterId, addresseeId: addresseeId)
        try await client.from("friendships").insert(payload).execute()
        return false
    }

    /// Takes back a request you sent that hasn't been answered.
    static func cancelFriendRequest(id: String) async throws {
        try await client.from("friendships").delete().eq("id", value: id).eq("status", value: "pending").execute()
    }

    static func respondToFriendRequest(id: String, accept: Bool) async throws {
        if accept {
            try await client.from("friendships")
                .update(["status": "accepted"]).eq("id", value: id).execute()
        } else {
            try await client.from("friendships").delete().eq("id", value: id).execute()
        }
    }

    /// Remove an existing friendship (unfriend), either direction.
    static func removeFriend(currentUserId: String, otherUserId: String) async throws {
        try await client.from("friendships").delete()
            .or("and(requester_id.eq.\(currentUserId),addressee_id.eq.\(otherUserId)),and(requester_id.eq.\(otherUserId),addressee_id.eq.\(currentUserId))")
            .execute()
    }

    static func blockUser(_ userId: String) async throws {
        try await client.rpc("block_user", params: ["p_user_id": userId]).execute()
    }

    static func unblockUser(_ userId: String) async throws {
        try await client.rpc("unblock_user", params: ["p_user_id": userId]).execute()
    }

    static func leaveGroup(groupId: String) async throws {
        try await client.rpc("leave_group_chat", params: ["p_group_id": groupId]).execute()
    }

    private struct GroupIconParams: Encodable {
        let p_group_id: String
        let p_icon_url: String?
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(p_group_id, forKey: .p_group_id)
            try c.encode(p_icon_url, forKey: .p_icon_url)  // null clears it
        }
        enum CodingKeys: String, CodingKey { case p_group_id, p_icon_url }
    }

    /// Set or clear (nil) a group chat's picture.
    static func setGroupIcon(groupId: String, iconUrl: String?) async throws {
        try await client.rpc("set_group_chat_icon", params: GroupIconParams(p_group_id: groupId, p_icon_url: iconUrl)).execute()
    }

    // MARK: - Guild tags

    /// Read the tags worn by a batch of profiles. Missing rows mean "no tag";
    /// callers cache that fact so a name row does not query repeatedly.
    static func guildTags(userIds: [String]) async throws -> [ProfileGuildTagRow] {
        let unique = Array(Set(userIds))
        guard !unique.isEmpty else { return [] }
        var rows: [ProfileGuildTagRow] = []
        for start in stride(from: 0, to: unique.count, by: 100) {
            let chunk = Array(unique[start ..< min(start + 100, unique.count)])
            let page: [ProfileGuildTagRow] = try await client
                .from("profile_guild_tags")
                .select("user_id, server_id, tag, icon, color")
                .in("user_id", values: chunk)
                .execute().value
            rows.append(contentsOf: page)
        }
        return rows
    }

    static func myGuildTagOptions() async throws -> [GuildTagOption] {
        let rows: [GuildTagOptionRow] = try await client.rpc("get_my_guild_tags").execute().value
        return rows.map(\.option)
    }

    static func equipGuildTag(serverId: String) async throws -> GuildTag {
        try await client.rpc("equip_guild_tag", params: ["p_server_id": serverId])
            .execute().value
    }

    static func clearGuildTag() async throws {
        try await client.rpc("clear_guild_tag").execute()
    }

    static func serverGuildTag(serverId: String) async throws -> GuildTag? {
        let rows: [GuildTag] = try await client
            .from("server_guild_tags")
            .select("server_id, tag, icon, color, is_private")
            .eq("server_id", value: serverId)
            .limit(1)
            .execute().value
        return rows.first
    }

    private struct SaveGuildTagParams: Encodable {
        let p_server_id: String
        let p_tag: String
        let p_icon: String
        let p_color: String
        let p_private: Bool
    }

    static func setServerGuildTag(serverId: String, tag: String, icon: GuildTagIcon,
                                  color: String, isPrivate: Bool) async throws -> GuildTag {
        try await client.rpc("set_server_guild_tag", params: SaveGuildTagParams(
            p_server_id: serverId,
            p_tag: tag,
            p_icon: icon.rawValue,
            p_color: color,
            p_private: isPrivate
        )).execute().value
    }

    static func removeServerGuildTag(serverId: String) async throws {
        try await client.rpc("remove_server_guild_tag", params: ["p_server_id": serverId]).execute()
    }

    static func guildTagSpace(serverId: String) async throws -> GuildTagSpace {
        try await client.rpc("get_guild_tag_space", params: ["p_server_id": serverId])
            .execute().value
    }

    /// Catalyst Level 3 is six Catalysts. The server enforces this; the count
    /// only decides whether the editor is worth showing.
    static func catalystCount(serverId: String) async throws -> Int {
        try await client
            .from("server_catalysts")
            .select("id", head: true, count: .exact)
            .eq("server_id", value: serverId)
            .execute()
            .count ?? 0
    }

    /// Live Catalysts per space for a set of spaces, in one request. Expired
    /// ones are already hidden by the table's read policy.
    static func catalystCounts(serverIds: [String]) async throws -> [String: Int] {
        guard !serverIds.isEmpty else { return [:] }
        struct Row: Decodable { let server_id: String }
        let rows: [Row] = try await client
            .from("server_catalysts")
            .select("server_id")
            .in("server_id", values: serverIds)
            .execute()
            .value
        return rows.reduce(into: [:]) { counts, row in counts[row.server_id, default: 0] += 1 }
    }

    // MARK: - Profile & settings updates

    struct ProfilePatch: Encodable {
        var displayName: String? = nil
        var bio: String? = nil
        var avatarUrl: String? = nil
        var bannerUrl: String? = nil
        var accentColor: String? = nil
        var accentColor2: String? = nil
        var soundEnabled: Bool? = nil
        var desktopNotificationsEnabled: Bool? = nil
        var linkPreviewsEnabled: Bool? = nil
        var allowMessageRequests: Bool? = nil

        enum CodingKeys: String, CodingKey {
            case bio
            case displayName = "display_name"
            case avatarUrl = "avatar_url"
            case bannerUrl = "banner_url"
            case accentColor = "accent_color"
            case accentColor2 = "accent_color_2"
            case soundEnabled = "sound_enabled"
            case desktopNotificationsEnabled = "desktop_notifications_enabled"
            case linkPreviewsEnabled = "link_previews_enabled"
            case allowMessageRequests = "allow_message_requests"
        }

        // Only encode the fields that were actually set. Encoding every nil as
        // `null` made a partial update (e.g. just a new avatar) overwrite the
        // other columns with NULL and trip NOT NULL constraints, so profile
        // pictures silently failed to save.
        func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            if let displayName { try container.encode(displayName, forKey: .displayName) }
            if let bio { try container.encode(bio, forKey: .bio) }
            if let avatarUrl { try container.encode(avatarUrl, forKey: .avatarUrl) }
            if let bannerUrl { try container.encode(bannerUrl, forKey: .bannerUrl) }
            if let accentColor { try container.encode(accentColor, forKey: .accentColor) }
            if let accentColor2 { try container.encode(accentColor2, forKey: .accentColor2) }
            if let soundEnabled { try container.encode(soundEnabled, forKey: .soundEnabled) }
            if let desktopNotificationsEnabled { try container.encode(desktopNotificationsEnabled, forKey: .desktopNotificationsEnabled) }
            if let linkPreviewsEnabled { try container.encode(linkPreviewsEnabled, forKey: .linkPreviewsEnabled) }
            if let allowMessageRequests { try container.encode(allowMessageRequests, forKey: .allowMessageRequests) }
        }
    }

    static func updateProfile(userId: String, patch: ProfilePatch) async throws {
        try await client.from("profiles").update(patch).eq("id", value: userId).execute()
    }

    /// Avatar decorations in the shop, newest first.
    static func shopDecorations() async throws -> [ShopDecoration] {
        try await client.from("shop_items").select("id,name,description,price_cents,sale_price_cents")
            .eq("category", value: "ring").eq("active", value: true)
            .order("created_at", ascending: false).order("id")
            .execute().value
    }

    /// A Stripe checkout for one decoration, on Stripe's own page, to open in
    /// the browser. Stripe sends the buyer to disband.dev/shop/purchased, which
    /// gives the item and has a button back to the app.
    static func shopCheckoutURL(itemId: String) async throws -> URL {
        try await stripeCheckoutURL("api/stripe/create-shop-checkout", body: ["item_id": itemId])
    }

    /// A Stripe page to restore a broken streak ($0.99). US App Store only,
    /// like every other link out to pay. It's for the break the server has
    /// on record, as of today where the person is.
    static func streakCheckoutURL() async throws -> URL {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return try await stripeCheckoutURL("api/stripe/create-streak-checkout", body: ["day": f.string(from: Date())])
    }

    /// A Stripe page for Aero or Lite, monthly or yearly. US App Store only:
    /// elsewhere the paywall sells through Apple.
    static func planCheckoutURL(plan: String, yearly: Bool) async throws -> URL {
        try await stripeCheckoutURL("api/stripe/create-checkout", body: ["plan": plan, "interval": yearly ? "year" : "month"])
    }

    /// A Stripe page for `quantity` Catalysts that boost the space at once.
    static func catalystCheckoutURL(serverId: String, quantity: Int) async throws -> URL {
        try await stripeCheckoutURL("api/stripe/create-catalyst-checkout", body: ["server_id": serverId, "quantity": quantity])
    }

    /// Plan prices in cents from the server, so a change there needs no new build.
    struct PlanPrices: Decodable {
        struct Pair: Decodable { let month: Int; let year: Int }
        let aero: Pair
        let lite: Pair
        static let fallback = PlanPrices(aero: .init(month: 899, year: 8999), lite: .init(month: 299, year: 2900))
    }

    static func planPrices() async -> PlanPrices {
        let url = AppConfig.webAppURL.appendingPathComponent("api/stripe/create-checkout")
        guard let (data, _) = try? await URLSession.shared.data(from: url),
              let prices = try? JSONDecoder().decode(PlanPrices.self, from: data) else { return .fallback }
        return prices
    }

    /// One Catalyst's price in cents, from Stripe through the server.
    static func catalystUnitCents() async -> Int? {
        struct Reply: Decodable { let unitAmount: Int? }
        let url = AppConfig.webAppURL.appendingPathComponent("api/stripe/create-catalyst-checkout")
        guard let (data, _) = try? await URLSession.shared.data(from: url),
              let cents = (try? JSONDecoder().decode(Reply.self, from: data))?.unitAmount, cents > 0 else { return nil }
        return cents
    }

    /// Asks the website for a checkout page Stripe hosts (`from: "app"`),
    /// which the app opens in the browser. Paying there comes back to
    /// disband.dev/shop/purchased, which gives what was bought and links
    /// back into the app.
    private static func stripeCheckoutURL(_ path: String, body: [String: Any]) async throws -> URL {
        let token = try await client.auth.session.accessToken
        var req = URLRequest(url: AppConfig.webAppURL.appendingPathComponent(path))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload = body
        payload["from"] = "app"
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, response) = try await URLSession.shared.data(for: req)
        struct Reply: Decodable { let url: String?; let error: String? }
        let reply = try? JSONDecoder().decode(Reply.self, from: data)
        let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
        guard ok, let link = reply?.url, let url = URL(string: link) else {
            throw ShopCheckoutError(message: reply?.error ?? "Couldn't open the checkout. Please try again.")
        }
        return url
    }

    struct ShopCheckoutError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static func ownedShopItems(userId: String) async throws -> Set<String> {
        struct Row: Decodable { let item_id: String }
        let rows: [Row] = try await client.from("user_shop_items").select("item_id")
            .eq("user_id", value: userId).execute().value
        return Set(rows.map(\.item_id))
    }

    /// Puts an avatar decoration on, or takes it off with nil. The database
    /// refuses one you don't own.
    static func wearDecoration(_ item: String?, userId: String) async throws {
        try await client.from("profiles").update(NullableFields(["equipped_ring_effect": item]))
            .eq("id", value: userId).execute()
    }

    /// Change the signed-in user's username.
    ///
    /// Goes through `complete_signup_profile` rather than updating `profiles`
    /// directly: that function normalises the value, enforces the blocked-word
    /// and format policy, and checks availability. A raw UPDATE would skip all
    /// of that and surface the CHECK-constraint failure as an opaque error.
    ///
    /// Changed to the web's path (`updateProfile` in `AppContext.tsx`): the
    /// name is trimmed and lower-cased, checked against the web's
    /// `usernameFormatError`, and written straight to `profiles.username`,
    /// where the database's own rules (uniqueness, change limits) apply.
    /// `complete_signup_profile` is a sign-up helper: given a name that
    /// didn't fit its pattern it quietly invented a different one from the
    /// display name, so a rename could "succeed" to a username you never
    /// typed (report 1083bd33).
    static func updateUsername(_ username: String, displayName: String? = nil) async throws {
        let norm = username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let problem = usernameFormatError(norm) {
            throw NSError(domain: "Username", code: 1, userInfo: [NSLocalizedDescriptionKey: problem])
        }
        if let reason = await usernameUnavailableReason(norm) {
            throw NSError(domain: "Username", code: 2, userInfo: [NSLocalizedDescriptionKey: reason])
        }
        guard let uid = client.auth.currentUser?.id.uuidString.lowercased() else { return }
        var patch: [String: String] = ["username": norm]
        if let displayName, !displayName.isEmpty { patch["display_name"] = displayName }
        try await client.from("profiles").update(patch).eq("id", value: uid).execute()
    }

    /// The web's `usernameFormatError` (`lib/username-policy.ts`), format part.
    /// Blocked words are answered by `check_username_available`.
    static func usernameFormatError(_ username: String) -> String? {
        let norm = username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if norm.isEmpty { return "Enter a username" }
        if norm.range(of: "^[a-z0-9_]{2,25}$", options: .regularExpression) == nil {
            return "Use 2–25 letters, numbers, or underscores"
        }
        return nil
    }

    /// Live availability check for a candidate username.
    /// Returns nil when the name is free, or a reason to show the user.
    static func usernameUnavailableReason(_ username: String) async -> String? {
        struct Params: Encodable { let p_username: String }
        struct Result: Decodable {
            let available: Bool
            let reason: String?
        }
        do {
            let result: Result
            if client.auth.currentSession == nil {
                // Sign-up has no session yet, and the RPC is members-only: it
                // was refused every time and read as "available". The web's
                // rate-limited endpoint answers for signed-out callers.
                var components = URLComponents(
                    url: AppConfig.webAppURL.appendingPathComponent("api/profile/check-username"),
                    resolvingAgainstBaseURL: false
                )
                components?.queryItems = [URLQueryItem(name: "username", value: username)]
                guard let url = components?.url else { return nil }
                let (data, _) = try await URLSession.shared.data(from: url)
                result = try JSONDecoder().decode(Result.self, from: data)
            } else {
                result = try await client
                    .rpc("check_username_available", params: Params(p_username: username))
                    .execute().value
            }
            return result.available ? nil : (result.reason ?? "That username is taken.")
        } catch {
            // Network/permission trouble: don't block the save here — the RPC
            // is the authority when the user actually submits.
            return nil
        }
    }

    // MARK: - Voice presence

    static func voiceParticipants(channelId: String) async throws -> [VoiceParticipant] {
        try await client.from("voice_presence")
            .select("*, profile:profiles(*)")
            .eq("channel_id", value: channelId)
            .execute().value
    }

    static func joinVoice(channelId: String, userId: String) async throws {
        let payload = VoiceJoin(channelId: channelId, userId: userId)
        try await client.from("voice_presence").upsert(payload).execute()
    }

    static func leaveVoice(channelId: String, userId: String) async throws {
        try await client.from("voice_presence").delete()
            .eq("channel_id", value: channelId)
            .eq("user_id", value: userId)
            .execute()
    }

    // MARK: - Reactions

    static func reactions(context: String, messageIds: [String]) async throws -> [MessageReaction] {
        guard !messageIds.isEmpty else { return [] }
        return try await client
            .from("message_reactions")
            .select("*")
            .eq("context_type", value: context)
            .in("message_id", values: messageIds)
            .execute().value
    }

    static func toggleReaction(context: String, messageId: String, userId: String,
                               emoji: String, currentlyReacted: Bool) async throws {
        if currentlyReacted {
            try await client.from("message_reactions").delete()
                .eq("context_type", value: context)
                .eq("message_id", value: messageId)
                .eq("user_id", value: userId)
                .eq("emoji", value: emoji)
                .execute()
        } else {
            let payload = NewReaction(contextType: context, messageId: messageId,
                                      userId: userId, emoji: emoji)
            try await client.from("message_reactions").insert(payload).execute()
        }
    }

    // MARK: - Notifications

    /// How many mentions are still unread, for the app icon badge.
    ///
    /// A count, not the rows: the badge needs one number and the inbox this
    /// would otherwise populate does not exist on iOS yet.
    static func unreadMentionCount(currentUserId: String) async throws -> Int {
        let response = try await client
            .from("notifications")
            .select("id", head: true, count: .exact)
            .eq("user_id", value: currentUserId)
            .eq("type", value: "mention")
            .eq("read", value: false)
            .execute()
        return response.count ?? 0
    }

    /// Mark the unread mention notifications behind these links read: the
    /// web's `markDmReadNow` / `markGroupReadNow` (`dm:<thread>`,
    /// `/group/<group>` and `group:<group>`), so a ping seen on the phone
    /// stops showing as unread in the desktop inbox.
    static func markMentionNotificationsRead(links: [String], currentUserId: String) async {
        guard !links.isEmpty else { return }
        _ = try? await client.from("notifications")
            .update(["read": true])
            .eq("user_id", value: currentUserId)
            .eq("type", value: "mention")
            .eq("read", value: false)
            .in("link", values: links)
            .execute()
    }

    /// Mark one notification read.
    static func markNotificationRead(id: String, currentUserId: String) async throws {
        try await client.from("notifications")
            .update(["read": true])
            .eq("id", value: id)
            .eq("user_id", value: currentUserId)
            .execute()
    }

    /// Mark everything read — the "clear" the inbox offers.
    static func markAllNotificationsRead(currentUserId: String) async throws {
        try await client.from("notifications")
            .update(["read": true])
            .eq("user_id", value: currentUserId)
            .eq("read", value: false)
            .execute()
    }

    /// How many are still unread, for the bell's badge.
    static func unreadNotificationCount(currentUserId: String) async throws -> Int {
        let response = try await client
            .from("notifications")
            .select("id", head: true, count: .exact)
            .eq("user_id", value: currentUserId)
            .eq("read", value: false)
            .execute()
        return response.count ?? 0
    }

    static func notifications(currentUserId: String) async throws -> [AppNotification] {
        try await client
            .from("notifications")
            .select("*")
            .eq("user_id", value: currentUserId)
            .newestFirst()
            .limit(50)
            .execute().value
    }
}

// MARK: - Insert / helper payloads

private struct ServerIdRow: Decodable { let serverId: String
    enum CodingKeys: String, CodingKey { case serverId = "server_id" } }

private struct GroupIdRow: Decodable { let groupId: String
    enum CodingKeys: String, CodingKey { case groupId = "group_id" } }

/// A media attachment to send with a message.
struct OutgoingAttachment {
    let url: String
    let type: String   // "image" | "video" | "gif" | "file"
    let key: String?
}

struct NewMessage: Encodable {
    let channelId: String
    let authorId: String
    let content: String
    let attachmentUrl: String?
    let attachmentType: String?
    let attachmentKey: String?
    /// Original filename and byte size of the first attachment, so a client
    /// that only reads the legacy columns still shows a proper file card.
    var attachmentName: String? = nil
    var attachmentSize: Int? = nil
    /// Every attachment. Nil for a single-attachment send, so the column is
    /// left alone and behaves exactly as it did before.
    var attachments: [StoredAttachment]? = nil
    let replyToId: String?
    enum CodingKeys: String, CodingKey {
        case content
        case channelId = "channel_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentKey = "attachment_key"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
    }
}

struct NewDmMessage: Encodable {
    let threadId: String
    let authorId: String
    let content: String
    let attachmentUrl: String?
    let attachmentType: String?
    let attachmentKey: String?
    /// Original filename and byte size of the first attachment, so a client
    /// that only reads the legacy columns still shows a proper file card.
    var attachmentName: String? = nil
    var attachmentSize: Int? = nil
    /// Every attachment. Nil for a single-attachment send, so the column is
    /// left alone and behaves exactly as it did before.
    var attachments: [StoredAttachment]? = nil
    let replyToId: String?
    enum CodingKeys: String, CodingKey {
        case content
        case threadId = "thread_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentKey = "attachment_key"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
    }
}

struct NewGroupMessage: Encodable {
    let groupId: String
    let authorId: String
    let content: String
    let attachmentUrl: String?
    let attachmentType: String?
    let attachmentKey: String?
    /// Original filename and byte size of the first attachment, so a client
    /// that only reads the legacy columns still shows a proper file card.
    var attachmentName: String? = nil
    var attachmentSize: Int? = nil
    /// Every attachment. Nil for a single-attachment send, so the column is
    /// left alone and behaves exactly as it did before.
    var attachments: [StoredAttachment]? = nil
    let replyToId: String?
    enum CodingKeys: String, CodingKey {
        case content
        case groupId = "group_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentKey = "attachment_key"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
    }
}

struct VoiceJoin: Encodable {
    let channelId: String
    let userId: String
    enum CodingKeys: String, CodingKey {
        case channelId = "channel_id"
        case userId = "user_id"
    }
}

struct NewFriendship: Encodable {
    let requesterId: String
    let addresseeId: String
    enum CodingKeys: String, CodingKey {
        case requesterId = "requester_id"
        case addresseeId = "addressee_id"
    }
}

struct NewReaction: Encodable {
    let contextType: String
    let messageId: String
    let userId: String
    let emoji: String
    enum CodingKeys: String, CodingKey {
        case emoji
        case contextType = "context_type"
        case messageId = "message_id"
        case userId = "user_id"
    }
}
