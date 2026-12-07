import Foundation

// MARK: - Enums

enum UserStatus: String, Codable, CaseIterable {
    case online, idle, dnd, offline

    var label: String {
        switch self {
        case .online: return "Online"
        case .idle: return "Idle"
        case .dnd: return "Do Not Disturb"
        case .offline: return "Offline / Invisible"
        }
    }
}

enum FriendshipStatus: String, Codable {
    case pending, accepted, blocked
}

enum MemberRole: String, Codable {
    case owner, admin, moderator, member
}

enum ChannelType: String, Codable {
    case text, voice
    /// A forum: posts, each its own thread (a child text channel).
    case forum

    /// A kind this build doesn't know yet reads as text, rather than
    /// failing to decode and emptying the whole channel list.
    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = ChannelType(rawValue: raw) ?? .text
    }
}

enum AttachmentType: String, Codable {
    case image, video, gif, file, poll, audio
    /// A sticker: only ever in the `attachments` array, `url` holding its id.
    case sticker
    /// Anything the server stores that this build doesn't know about yet
    /// (new kinds ship on the web first). Decoding into this instead of
    /// throwing keeps older clients from bricking a whole conversation.
    case unknown

    /// Raw values on the server have grown beyond `image/video/gif/file` (the
    /// web writes `poll` and `audio`). Without this, decoding one such message
    /// threw `dataCorrupted` and the entire channel failed with "The data
    /// couldn't be read because it isn't in the correct format."
    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = AttachmentType(rawValue: raw) ?? .unknown
    }
}

// MARK: - Profile

struct Profile: Codable, Identifiable, Hashable {
    let id: String
    var username: String?
    var displayName: String?
    var avatarUrl: String?
    var bio: String?
    var pronouns: String?
    /// The custom status line ("low-key lurking"). Read through
    /// `activeStatusNote`, which respects `statusExpiresAt`.
    var statusNote: String?
    var statusExpiresAt: String?
    /// The stored `status` column. Read `status`, which shows bots by
    /// `bot_online` the way the web's `effectiveStatus` does; a bot's own
    /// status column is never updated, so it read offline on the phone.
    var rawStatus: UserStatus
    var status: UserStatus {
        get {
            if isBot == true { return botOnline == true ? .online : .offline }
            return rawStatus
        }
        set { rawStatus = newValue }
    }
    var botOnline: Bool? = nil
    var preferredStatus: UserStatus?
    /// The status they picked. `status` reads offline once every app has
    /// closed, so the choice itself lives in `preferred_status`.
    var chosenStatus: UserStatus {
        if let preferredStatus { return preferredStatus }
        return status == .offline ? .online : status
    }
    var bannerUrl: String?
    var accentColor: String?
    var accentColor2: String?
    var theme: String?
    var showOwnerBadge: Bool?
    var showStaffBadge: Bool?
    var showOgBadge: Bool?
    var showBountyBadge: Bool?
    var soundEnabled: Bool?
    var desktopNotificationsEnabled: Bool?
    var linkPreviewsEnabled: Bool?
    var createdAt: String?
    /// Bots and webhooks; shown with an APP tag beside their name.
    var isBot: Bool? = nil
    /// Privacy: people who share a space may send a message request (migration 0193).
    var allowMessageRequests: Bool? = nil
    /// The avatar decoration they wear (a shop item id such as
    /// "ring-angelic"). Drawn by `AvatarView` from the web's exported art.
    var equippedRingEffect: String? = nil
    /// Display-name style, as on the web (`DisplayName.tsx`): a font id from
    /// `NameFont`, and for Aero a colour or two-colour gradient.
    var nameFont: String? = nil
    var nameColor: String? = nil
    var nameColor2: String? = nil
    var nameGradientDir: String? = nil
    /// Live music and game presence. Only loaded where a full profile is
    /// fetched (the profile sheet), not on every chat author.
    var listening: Listening? = nil
    var activity: ProfileActivity? = nil

    enum CodingKeys: String, CodingKey {
        case id, username, bio, theme, pronouns
        case rawStatus = "status"
        case botOnline = "bot_online"
        case statusNote = "status_note"
        case statusExpiresAt = "status_expires_at"
        case displayName = "display_name"
        case avatarUrl = "avatar_url"
        case preferredStatus = "preferred_status"
        case bannerUrl = "banner_url"
        case accentColor = "accent_color"
        case accentColor2 = "accent_color_2"
        case showOwnerBadge = "show_owner_badge"
        case showStaffBadge = "show_staff_badge"
        case showOgBadge = "show_og_badge"
        case showBountyBadge = "show_bounty_badge"
        case soundEnabled = "sound_enabled"
        case desktopNotificationsEnabled = "desktop_notifications_enabled"
        case linkPreviewsEnabled = "link_previews_enabled"
        case createdAt = "created_at"
        case isBot = "is_bot"
        case allowMessageRequests = "allow_message_requests"
        case equippedRingEffect = "equipped_ring_effect"
        case nameFont = "name_font"
        case nameColor = "name_color"
        case nameColor2 = "name_color_2"
        case nameGradientDir = "name_gradient_dir"
        case listening, activity
    }

    /// The web's `displayName()` exactly: `display_name || username || "Unknown"`.
    ///
    /// JavaScript's `||` only skips null and the empty string. It does not
    /// trim, and a name of Hangul fillers or a lone U+200E is shown as it is
    /// (blank) on the web. iOS used to treat such names as missing and show
    /// the username instead, so one person read as "spam" (their username, in
    /// their Matcha name font) on the phone and as blank on the desktop.
    var name: String { Profile.resolvedName(displayName, username) }

    static func resolvedName(_ displayName: String?, _ username: String?, fallback: String = "Unknown") -> String {
        if let displayName, !displayName.isEmpty { return displayName }
        if let username, !username.isEmpty { return username }
        return fallback
    }

    /// The custom status, or nil once it has expired — the port of the web's
    /// `activeStatusNote`. Expired notes are not deleted server-side the
    /// instant they lapse, so every reader has to check.
    var activeStatusNote: String? {
        guard let note = statusNote?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty else {
            return nil
        }
        if let expires = RelativeTime.date(from: statusExpiresAt), expires <= Date() { return nil }
        return note
    }
    var handle: String { username ?? "user" }
    /// The web's `initials()`: the first two characters of the name, upper-cased.
    var initials: String { Profile.initials(of: name) }

    static func initials(of name: String) -> String {
        let two = String(name.prefix(2)).uppercased()
        return two.isEmpty ? "?" : two
    }
}

// MARK: - Friendship

struct Friendship: Codable, Identifiable, Hashable {
    let id: String
    let requesterId: String
    let addresseeId: String
    var status: FriendshipStatus
    let createdAt: String?
    var requester: Profile?
    var addressee: Profile?

    enum CodingKeys: String, CodingKey {
        case id, status, requester, addressee
        case requesterId = "requester_id"
        case addresseeId = "addressee_id"
        case createdAt = "created_at"
    }
}

// MARK: - Servers & Channels

struct Server: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var iconUrl: String?
    var bannerUrl: String?
    var description: String?
    let ownerId: String
    var inviteCode: String?
    /// Custom invite code; preferred over `inviteCode` in links when set.
    var vanityCode: String?
    let createdAt: String?
    /// Official "This server is verified by Disband" mark. Optional so older
    /// payloads that omit it still decode.
    var verified: Bool?
    /// "Disband Partner"; shown only when the space isn't verified.
    var partner: Bool?

    enum CodingKeys: String, CodingKey {
        case id, name, description, verified, partner
        case iconUrl = "icon_url"
        case bannerUrl = "banner_url"
        case ownerId = "owner_id"
        case inviteCode = "invite_code"
        case vanityCode = "vanity_code"
        case createdAt = "created_at"
    }

    /// The link to share: disband.dev/server/<custom or generated code>.
    var inviteURL: String? {
        guard let code = (vanityCode?.isEmpty == false ? vanityCode : inviteCode), !code.isEmpty else { return nil }
        return "\(AppConfig.inviteBaseURL.absoluteString)/server/\(code)"
    }
}

struct ChannelCategory: Codable, Identifiable, Hashable {
    let id: String
    let serverId: String
    var name: String
    var position: Int

    enum CodingKeys: String, CodingKey {
        case id, name, position
        case serverId = "server_id"
    }
}

struct Channel: Codable, Identifiable, Hashable {
    let id: String
    let serverId: String
    var categoryId: String?
    var name: String
    var type: ChannelType
    var position: Int
    let createdAt: String?
    /// Announcement channel: only people who can manage channels may post.
    var readOnly: Bool?
    /// A stage: a voice channel where speakers talk and everyone else listens.
    var isStage: Bool?
    /// Set while the stage is live.
    var stageTopic: String?
    /// Set on a forum post: the forum it belongs to. Posts aren't listed
    /// among the channels; they open from their forum.
    var parentId: String?

    enum CodingKeys: String, CodingKey {
        case id, name, type, position
        case parentId = "parent_id"
        case readOnly = "read_only"
        case isStage = "is_stage"
        case stageTopic = "stage_topic"
        case serverId = "server_id"
        case categoryId = "category_id"
        case createdAt = "created_at"
    }
}

struct ServerMember: Codable, Identifiable, Hashable {
    let serverId: String
    let userId: String
    var role: MemberRole
    var profile: Profile?
    /// The legacy single role, used when they hold no `member_roles`.
    var roleId: String? = nil

    var id: String { "\(serverId):\(userId)" }

    enum CodingKeys: String, CodingKey {
        case role, profile
        case serverId = "server_id"
        case userId = "user_id"
        case roleId = "role_id"
    }
}

// MARK: - Messages

struct Message: Codable, Identifiable, Hashable {
    let id: String
    let channelId: String
    let authorId: String
    var content: String
    var attachmentUrl: String?
    var attachmentType: AttachmentType?
    var attachmentName: String?
    var attachmentSize: Int?
    /// Every attachment on the message. The legacy `attachment*` fields
    /// above mirror the first one for clients that predate this column.
    var attachments: [StoredAttachment]?
    var replyToId: String?
    var mentions: [String]?
    /// It said @everyone or @here and its author had Mention @everyone (migration 0284).
    var mentionEveryone: Bool?
    let createdAt: String
    var editedAt: String?
    var author: Profile?
    /// Rich embeds from webhooks and bots.
    var embeds: [MessageEmbed]?
    /// Set when a webhook posted this; carries the name and picture to show.
    var webhook: MessageWebhook?
    /// A bot's buttons.
    var components: LossyList<ActionRow>?
    /// Who ran the command this bot message answers ("kai used /fact").
    var interaction: Lenient<MessageInteraction>?

    enum CodingKeys: String, CodingKey {
        case id, content, mentions, author, embeds, webhook, components, interaction
        case channelId = "channel_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
        case mentionEveryone = "mention_everyone"
        case createdAt = "created_at"
        case editedAt = "edited_at"
    }
}

// MARK: - Direct messages

struct DmThread: Codable, Identifiable, Hashable {
    let id: String
    let userA: String
    let userB: String
    let createdAt: String?
    var lastMessageAt: String?
    var lastMessagePreview: String?
    /// Message requests (migration 0193): who started it without being
    /// friends (nil for a normal DM), and whether the recipient accepted or
    /// ignored it.
    var requestedBy: String?
    var acceptedAt: String?
    var requestIgnoredAt: String?
    /// The friend streak (migration 0307): days in a row you've both sent a
    /// message, and the last day (yyyy-MM-dd) that counted.
    var streakCount: Int?
    var streakDay: String?
    var friend: Profile?

    enum CodingKeys: String, CodingKey {
        case id
        case userA = "user_a"
        case userB = "user_b"
        case createdAt = "created_at"
        case lastMessageAt = "last_message_at"
        case lastMessagePreview = "last_message_preview"
        case requestedBy = "requested_by"
        case acceptedAt = "accepted_at"
        case requestIgnoredAt = "request_ignored_at"
        case streakCount = "streak_count"
        case streakDay = "streak_day"
    }

    /// A request someone else sent you that you haven't replied to or accepted.
    func isIncomingRequest(for uid: String?) -> Bool {
        guard let requestedBy, let uid else { return false }
        return requestedBy != uid && acceptedAt == nil
    }

    /// A request you sent that hasn't been answered yet.
    func isOutgoingRequest(for uid: String?) -> Bool {
        guard let requestedBy, let uid else { return false }
        return requestedBy == uid && acceptedAt == nil
    }
}

struct DmMessage: Codable, Identifiable, Hashable {
    let id: String
    let threadId: String
    let authorId: String
    var content: String
    var attachmentUrl: String?
    var attachmentType: AttachmentType?
    var attachmentName: String?
    var attachmentSize: Int?
    /// Every attachment on the message. The legacy `attachment*` fields
    /// above mirror the first one for clients that predate this column.
    var attachments: [StoredAttachment]?
    var replyToId: String?
    let createdAt: String
    var editedAt: String?
    var author: Profile?

    enum CodingKeys: String, CodingKey {
        case id, content, author
        case threadId = "thread_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
        case createdAt = "created_at"
        case editedAt = "edited_at"
    }
}

// MARK: - Group chats

struct GroupChat: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    let ownerId: String
    var iconUrl: String?
    let createdAt: String?
    var members: [Profile]?

    enum CodingKeys: String, CodingKey {
        case id, name, members
        case ownerId = "owner_id"
        case iconUrl = "icon_url"
        case createdAt = "created_at"
    }
}

struct GroupMessage: Codable, Identifiable, Hashable {
    let id: String
    let groupId: String
    let authorId: String
    var content: String
    var attachmentUrl: String?
    var attachmentType: AttachmentType?
    var attachmentName: String?
    var attachmentSize: Int?
    /// Every attachment on the message. The legacy `attachment*` fields
    /// above mirror the first one for clients that predate this column.
    var attachments: [StoredAttachment]?
    var replyToId: String?
    let createdAt: String
    var editedAt: String?
    var author: Profile?

    enum CodingKeys: String, CodingKey {
        case id, content, author
        case groupId = "group_id"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case attachments
        case replyToId = "reply_to_id"
        case createdAt = "created_at"
        case editedAt = "edited_at"
    }
}

// MARK: - Reactions

struct MessageReaction: Codable, Identifiable, Hashable {
    let id: String
    let contextType: String
    let messageId: String
    let userId: String
    let emoji: String

    enum CodingKeys: String, CodingKey {
        case id, emoji
        case contextType = "context_type"
        case messageId = "message_id"
        case userId = "user_id"
    }
}

struct ReactionSummary: Identifiable, Hashable {
    var id: String { emoji }
    let emoji: String
    var count: Int
    var reacted: Bool
    /// Who reacted, in the order the reactions arrived. Carried so a long
    /// press can name them without another round trip per chip.
    var userIds: [String] = []
}

// MARK: - Voice presence

struct VoiceParticipant: Codable, Identifiable, Hashable {
    let channelId: String
    let userId: String
    var profile: Profile?

    var id: String { "\(channelId):\(userId)" }

    enum CodingKeys: String, CodingKey {
        case profile
        case channelId = "channel_id"
        case userId = "user_id"
    }
}

// MARK: - Notifications

struct AppNotification: Codable, Identifiable, Hashable {
    let id: String
    let userId: String
    let type: String
    let title: String
    var body: String?
    var link: String?
    var read: Bool
    let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, type, title, body, link, read
        case userId = "user_id"
        case createdAt = "created_at"
    }
}
