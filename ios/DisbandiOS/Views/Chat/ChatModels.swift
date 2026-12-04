import Foundation

/// A backend-agnostic message used by the shared chat UI. Channel, DM, and group
/// messages are all projected into this shape.
struct DisplayMessage: Identifiable, Hashable, Codable {
    /// Mutable so an optimistic row can take on the real row id the insert
    /// returns, instead of waiting to be matched by its text.
    var id: String
    /// The id this message was first shown under, kept when it is saved and
    /// takes on its real one, so the list sees one row changing rather than
    /// one going and another arriving.
    var localId: String? = nil
    var listId: String { localId ?? id }
    let authorId: String
    var author: Profile?
    var content: String
    var attachmentUrl: String?
    var attachmentType: AttachmentType?
    /// Original filename and byte size, for the file card and the upload row.
    var attachmentName: String? = nil
    var attachmentSize: Int? = nil
    /// Every attachment, from the `attachments` column when there is one and
    /// synthesised from the legacy fields when there is not — so the renderer
    /// only ever deals with a list.
    var attachments: [StoredAttachment] = []
    var replyToId: String?
    var createdAt: String
    var editedAt: String?
    /// True while an optimistic message is still being confirmed by the server.
    var pending: Bool = false
    /// 0...1 while the attachment is still uploading, nil once it has landed.
    var uploadProgress: Double? = nil
    /// User ids @mentioned here. Only channel messages carry these.
    var mentions: [String]? = nil
    /// It really pinged everyone: it said @everyone or @here and its author
    /// had Mention @everyone (migration 0284).
    var mentionEveryone: Bool = false
    /// Rich embeds from webhooks and bots (channel messages only).
    var embeds: [MessageEmbed] = []
    /// Set when a webhook posted this message.
    var webhook: MessageWebhook? = nil
    /// A bot's buttons.
    var components: [ActionRow] = []
    /// Who ran the command this bot message answers.
    var interaction: MessageInteraction? = nil

    init(id: String, authorId: String, author: Profile?, content: String,
         attachmentUrl: String?, attachmentType: AttachmentType?,
         attachmentName: String? = nil, attachmentSize: Int? = nil,
         attachments: [StoredAttachment] = [],
         replyToId: String?,
         createdAt: String, editedAt: String?, pending: Bool = false,
         uploadProgress: Double? = nil,
         mentions: [String]? = nil) {
        self.id = id
        self.authorId = authorId
        self.author = author
        self.content = content
        self.attachmentUrl = attachmentUrl
        self.attachmentType = attachmentType
        self.attachmentName = attachmentName
        self.attachmentSize = attachmentSize
        self.attachments = attachments
        self.replyToId = replyToId
        self.createdAt = createdAt
        self.editedAt = editedAt
        self.pending = pending
        self.uploadProgress = uploadProgress
        self.mentions = mentions
    }

    /// A row straight from the live feed.
    init(_ row: RawMessageRow, author: Profile?) {
        self.init(id: row.id, authorId: row.authorId, author: author, content: row.content ?? "",
                  attachmentUrl: row.attachmentUrl, attachmentType: row.attachmentType,
                  attachmentName: row.attachmentName, attachmentSize: row.attachmentSize,
                  attachments: resolveAttachments(array: row.attachments, url: row.attachmentUrl,
                                                  type: row.attachmentType, name: row.attachmentName,
                                                  size: row.attachmentSize),
                  replyToId: row.replyToId, createdAt: row.createdAt, editedAt: row.editedAt,
                  mentions: row.mentions)
        self.mentionEveryone = row.mentionEveryone ?? false
        self.embeds = row.embeds ?? []
        self.webhook = row.webhook
        self.components = row.components?.items ?? []
        self.interaction = row.interaction?.value
    }

    init(_ m: Message) {
        self.init(id: m.id, authorId: m.authorId, author: m.author, content: m.content,
                  attachmentUrl: m.attachmentUrl, attachmentType: m.attachmentType,
                  attachmentName: m.attachmentName, attachmentSize: m.attachmentSize,
                  attachments: resolveAttachments(array: m.attachments, url: m.attachmentUrl,
                                                  type: m.attachmentType, name: m.attachmentName,
                                                  size: m.attachmentSize),
                  replyToId: m.replyToId, createdAt: m.createdAt, editedAt: m.editedAt,
                  mentions: m.mentions)
        self.mentionEveryone = m.mentionEveryone ?? false
        self.embeds = m.embeds ?? []
        self.webhook = m.webhook
        self.components = m.components?.items ?? []
        self.interaction = m.interaction?.value
    }
    init(_ m: DmMessage) {
        self.init(id: m.id, authorId: m.authorId, author: m.author, content: m.content,
                  attachmentUrl: m.attachmentUrl, attachmentType: m.attachmentType,
                  attachmentName: m.attachmentName, attachmentSize: m.attachmentSize,
                  attachments: resolveAttachments(array: m.attachments, url: m.attachmentUrl,
                                                  type: m.attachmentType, name: m.attachmentName,
                                                  size: m.attachmentSize),
                  replyToId: m.replyToId, createdAt: m.createdAt, editedAt: m.editedAt)
    }
    init(_ m: GroupMessage) {
        self.init(id: m.id, authorId: m.authorId, author: m.author, content: m.content,
                  attachmentUrl: m.attachmentUrl, attachmentType: m.attachmentType,
                  attachmentName: m.attachmentName, attachmentSize: m.attachmentSize,
                  attachments: resolveAttachments(array: m.attachments, url: m.attachmentUrl,
                                                  type: m.attachmentType, name: m.attachmentName,
                                                  size: m.attachmentSize),
                  replyToId: m.replyToId, createdAt: m.createdAt, editedAt: m.editedAt)
    }
}

/// Minimal row used to decode realtime INSERT payloads across all message tables.
struct RawMessageRow: Decodable, Sendable {
    let id: String
    let authorId: String
    let content: String?
    let attachmentUrl: String?
    let attachmentType: AttachmentType?
    let attachmentName: String?
    let attachmentSize: Int?
    /// Stickers and sets of pictures live only here. Without it they arrived
    /// live as an empty message and only showed after a reload.
    let attachments: [StoredAttachment]?
    let replyToId: String?
    let createdAt: String
    let editedAt: String?
    /// User ids @mentioned in this message; nil on tables that have no such
    /// column (DMs and group chats, where a mention is meaningless).
    let mentions: [String]?
    let mentionEveryone: Bool?
    let embeds: [MessageEmbed]?
    let webhook: MessageWebhook?
    let components: LossyList<ActionRow>?
    let interaction: Lenient<MessageInteraction>?

    enum CodingKeys: String, CodingKey {
        case id, content, mentions, embeds, webhook, components, interaction, attachments
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case mentionEveryone = "mention_everyone"
        case authorId = "author_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case replyToId = "reply_to_id"
        case createdAt = "created_at"
        case editedAt = "edited_at"
    }

    // Realtime rows went through `try?` decoding, so one embed or webhook
    // shape this build didn't expect dropped the whole message and it never
    // appeared live. Only the fields a message can't do without may fail.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        authorId = try c.decode(String.self, forKey: .authorId)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        content = try? c.decodeIfPresent(String.self, forKey: .content)
        attachmentUrl = try? c.decodeIfPresent(String.self, forKey: .attachmentUrl)
        attachmentType = try? c.decodeIfPresent(AttachmentType.self, forKey: .attachmentType)
        attachmentName = try? c.decodeIfPresent(String.self, forKey: .attachmentName)
        attachmentSize = try? c.decodeIfPresent(Int.self, forKey: .attachmentSize)
        attachments = try? c.decodeIfPresent([StoredAttachment].self, forKey: .attachments)
        replyToId = try? c.decodeIfPresent(String.self, forKey: .replyToId)
        editedAt = try? c.decodeIfPresent(String.self, forKey: .editedAt)
        mentions = try? c.decodeIfPresent([String].self, forKey: .mentions)
        mentionEveryone = try? c.decodeIfPresent(Bool.self, forKey: .mentionEveryone)
        embeds = try? c.decodeIfPresent([MessageEmbed].self, forKey: .embeds)
        webhook = try? c.decodeIfPresent(MessageWebhook.self, forKey: .webhook)
        components = try? c.decodeIfPresent(LossyList<ActionRow>.self, forKey: .components)
        interaction = try? c.decodeIfPresent(Lenient<MessageInteraction>.self, forKey: .interaction)
    }
}

/// Identifies which conversation a chat screen is bound to.
enum ChatSource: Hashable {
    case channel(id: String, name: String)
    case dm(threadId: String, title: String)
    case group(id: String, name: String)

    var title: String {
        switch self {
        case .channel(_, let name): return "#\(name)"
        case .dm(_, let title): return title
        case .group(_, let name): return name
        }
    }

    var realtimeTable: String {
        switch self {
        case .channel: return "messages"
        case .dm: return "dm_messages"
        case .group: return "group_messages"
        }
    }

    var realtimeFilter: String {
        switch self {
        case .channel(let id, _): return "channel_id=eq.\(id)"
        case .dm(let threadId, _): return "thread_id=eq.\(threadId)"
        case .group(let id, _): return "group_id=eq.\(id)"
        }
    }

    var contextType: String {
        switch self {
        case .channel: return "channel"
        case .dm: return "dm"
        case .group: return "group"
        }
    }

    var cacheKey: String { "\(realtimeTable):\(realtimeFilter)" }

    /// The bare row id, matching the `source` a push notification carries, so
    /// the app can tell whether a notification is about the open conversation.
    var notificationSourceId: String {
        switch self {
        case .channel(let id, _): return id
        case .dm(let threadId, _): return threadId
        case .group(let id, _): return id
        }
    }
}

/// Process-wide cache so re-opening a conversation shows messages instantly
/// while a fresh copy loads in the background.
///
/// The newest 50 messages of each conversation are also kept on disk, per
/// account, so the first open after a launch paints at once instead of
/// waiting on the network. That first open was the slow one: the memory cache
/// is empty after every launch.
@MainActor
final class ChatCache {
    static let shared = ChatCache()
    private var messageStore: [String: [DisplayMessage]] = [:]
    private var reactionStore: [String: [String: [ReactionSummary]]] = [:]
    private var pendingWrites: [String: Task<Void, Never>] = [:]
    /// The account whose files are read and written. Set by the chat when it opens.
    var userId: String?

    static let diskCount = 50

    func messages(_ key: String) -> [DisplayMessage]? { messageStore[key] }
    func reactions(_ key: String) -> [String: [ReactionSummary]]? { reactionStore[key] }

    func store(_ key: String, messages: [DisplayMessage], reactions: [String: [ReactionSummary]]) {
        // Don't cache optimistic (pending) rows, and keep the cache bounded:
        // history now grows as the reader scrolls, so an unbounded cache
        // would pin every page of every conversation for the whole session.
        let cached = messages.filter { !$0.pending }.suffix(600)
        messageStore[key] = Array(cached)
        let ids = Set(cached.map(\.id))
        reactionStore[key] = reactions.filter { ids.contains($0.key) }
        scheduleDiskWrite(key, Array(cached.suffix(Self.diskCount)))
    }

    // MARK: Disk

    /// Copies saved before 1.25 ("chat-cache") can have messages missing from
    /// the middle, so they aren't read again.
    private static let folder = "chat-cache-2"

    private init() {
        guard let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
        try? FileManager.default.removeItem(at: base.appendingPathComponent("chat-cache", isDirectory: true))
    }

    private static func directory(for userId: String) -> URL? {
        guard let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        return base.appendingPathComponent(folder, isDirectory: true)
            .appendingPathComponent(userId, isDirectory: true)
    }

    private static func file(for key: String, userId: String) -> URL? {
        let safe = key.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? String($0) : "_" }.joined()
        return directory(for: userId)?.appendingPathComponent("\(safe).json")
    }

    /// The saved copy, read off the main thread. Nil when there is none.
    func loadFromDisk(_ key: String) async -> [DisplayMessage]? {
        guard let userId, let url = Self.file(for: key, userId: userId) else { return nil }
        let rows: [DisplayMessage]? = await Task.detached(priority: .userInitiated) {
            guard let data = try? Data(contentsOf: url) else { return nil }
            return try? JSONDecoder().decode([DisplayMessage].self, from: data)
        }.value
        guard let rows, !rows.isEmpty else { return nil }
        if messageStore[key] == nil { messageStore[key] = rows }
        return rows
    }

    /// Coalesced: a busy channel stores on every message, the disk once a second.
    private func scheduleDiskWrite(_ key: String, _ rows: [DisplayMessage]) {
        guard let userId, let url = Self.file(for: key, userId: userId) else { return }
        pendingWrites[key]?.cancel()
        pendingWrites[key] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            self?.pendingWrites[key] = nil
            await Task.detached(priority: .utility) {
                guard let data = try? JSONEncoder().encode(rows) else { return }
                try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                                         withIntermediateDirectories: true)
                try? data.write(to: url, options: .atomic)
            }.value
        }
    }

    /// Signing out: nothing of the old account stays readable.
    func clearAll() {
        messageStore = [:]
        reactionStore = [:]
        pendingWrites.values.forEach { $0.cancel() }
        pendingWrites = [:]
        if let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first {
            try? FileManager.default.removeItem(at: base.appendingPathComponent(Self.folder, isDirectory: true))
        }
        userId = nil
    }
}
