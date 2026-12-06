package com.wsgpolar.disband.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// MARK: - Enums

@Serializable
enum class UserStatus {
    @SerialName("online") Online,
    @SerialName("idle") Idle,
    @SerialName("dnd") Dnd,
    @SerialName("offline") Offline,
    ;

    val raw: String
        get() = when (this) {
            Online -> "online"
            Idle -> "idle"
            Dnd -> "dnd"
            Offline -> "offline"
        }

    val label: String
        get() = when (this) {
            Online -> "Online"
            Idle -> "Idle"
            Dnd -> "Do Not Disturb"
            Offline -> "Offline / Invisible"
        }

    val shortLabel: String
        get() = when (this) {
            Online -> "Online"
            Idle -> "Away"
            Dnd -> "Busy"
            Offline -> "Invisible"
        }
}

@Serializable
enum class FriendshipStatus {
    @SerialName("pending") Pending,
    @SerialName("accepted") Accepted,
    @SerialName("blocked") Blocked,
}

@Serializable
enum class MemberRole {
    @SerialName("owner") Owner,
    @SerialName("admin") Admin,
    @SerialName("moderator") Moderator,
    @SerialName("member") Member,
}

@Serializable
enum class ChannelType {
    @SerialName("text") Text,
    @SerialName("voice") Voice,
    /** A forum: posts, each its own thread (a child text channel). */
    @SerialName("forum") Forum,
}

/**
 * What an attachment is.
 *
 * The server's vocabulary has grown past image/video/gif/file — the web
 * writes `poll` and `audio` too — and kotlinx.serialization THROWS on an enum
 * value it does not know. One audio attachment anywhere in a response failed
 * the whole decode, and because the callers wrap their loads in `runCatching`
 * it surfaced as an empty list rather than an error: a DM inbox with 160
 * conversations in it showed nothing at all, silently, because someone had
 * once sent a voice message.
 *
 * [Unknown] is the landing place for anything a future server adds, so an
 * older build degrades to "some kind of attachment" instead of losing the
 * conversation. iOS has had this guard since its own version of this bug;
 * Android never got it.
 */
@Serializable(with = AttachmentTypeSerializer::class)
enum class AttachmentType {
    Image, Video, Gif, File, Poll, Audio, Unknown;

    val raw: String
        get() = when (this) {
            Image -> "image"
            Video -> "video"
            Gif -> "gif"
            File -> "file"
            Poll -> "poll"
            Audio -> "audio"
            Unknown -> "file"
        }

    companion object {
        fun from(raw: String?): AttachmentType = when (raw?.lowercase()) {
            "image" -> Image
            "video" -> Video
            "gif" -> Gif
            "file" -> File
            "poll" -> Poll
            "audio" -> Audio
            else -> Unknown
        }
    }
}

/** Decodes any string, so a new server value can never fail a whole response. */
object AttachmentTypeSerializer : kotlinx.serialization.KSerializer<AttachmentType> {
    override val descriptor: kotlinx.serialization.descriptors.SerialDescriptor =
        kotlinx.serialization.descriptors.PrimitiveSerialDescriptor(
            "AttachmentType",
            kotlinx.serialization.descriptors.PrimitiveKind.STRING,
        )

    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): AttachmentType =
        AttachmentType.from(decoder.decodeString())

    override fun serialize(
        encoder: kotlinx.serialization.encoding.Encoder,
        value: AttachmentType,
    ) = encoder.encodeString(value.raw)
}

// MARK: - Profile

@Serializable
data class Profile(
    val id: String,
    var username: String? = null,
    @SerialName("display_name") var displayName: String? = null,
    @SerialName("avatar_url") var avatarUrl: String? = null,
    var bio: String? = null,
    var pronouns: String? = null,
    @SerialName("status_note") var statusNote: String? = null,
    @SerialName("status_expires_at") var statusExpiresAt: String? = null,
    var status: UserStatus = UserStatus.Offline,
    @SerialName("preferred_status") var preferredStatus: UserStatus? = null,
    @SerialName("banner_url") var bannerUrl: String? = null,
    @SerialName("accent_color") var accentColor: String? = null,
    @SerialName("accent_color_2") var accentColor2: String? = null,
    var theme: String? = null,
    @SerialName("show_owner_badge") var showOwnerBadge: Boolean? = null,
    @SerialName("show_staff_badge") var showStaffBadge: Boolean? = null,
    @SerialName("show_og_badge") var showOgBadge: Boolean? = null,
    @SerialName("show_bounty_badge") var showBountyBadge: Boolean? = null,
    @SerialName("sound_enabled") var soundEnabled: Boolean? = null,
    @SerialName("desktop_notifications_enabled") var desktopNotificationsEnabled: Boolean? = null,
    @SerialName("link_previews_enabled") var linkPreviewsEnabled: Boolean? = null,
    @SerialName("created_at") val createdAt: String? = null,
    /** The avatar decoration they wear (a shop item id such as "ring-angelic"). */
    @SerialName("equipped_ring_effect") var equippedRingEffect: String? = null,
    /** What they're playing on Spotify, published by whichever app is open. */
    var listening: Listening? = null,
    /** The game they're in, published by the desktop app. */
    var activity: ProfileActivity? = null,
    /** Name font id (`src/lib/nameFonts.ts`); null or unknown is the default font. */
    @SerialName("name_font") var nameFont: String? = null,
    /** Aero name colour, and the second stop of a gradient. */
    @SerialName("name_color") var nameColor: String? = null,
    @SerialName("name_color_2") var nameColor2: String? = null,
    @SerialName("name_gradient_dir") var nameGradientDir: String? = null,
    @SerialName("equipped_name_effect") var equippedNameEffect: String? = null,
    @SerialName("is_bot") var isBot: Boolean? = null,
) {
    /**
     * The web's `displayName()` exactly: `display_name || username || "Unknown"`.
     * JavaScript `||` only skips null and the empty string, so a name made of
     * invisible characters (Hangul fillers, zero-width marks) is shown as is,
     * blank-looking, exactly as the browser shows it. Never trim or isBlank here.
     */
    val name: String get() = displayName?.takeIf { it.isNotEmpty() } ?: username?.takeIf { it.isNotEmpty() } ?: "Unknown"
    val handle: String get() = username ?: "user"
    /** `displayName(p).slice(0, 2).toUpperCase()`, as the web's avatar fallback. */
    val initials: String get() = name.take(2).uppercase().ifEmpty { "?" }
    /** Custom status line, or null once expired — mirrors iOS activeStatusNote / web activeStatusNote. */
    val activeStatusNote: String?
        get() {
            val note = statusNote?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            // Expired notes linger server-side so every reader must check the expiry.
            val raw = statusExpiresAt ?: return note
            val expired = runCatching {
                java.time.OffsetDateTime.parse(raw).toInstant().isBefore(java.time.Instant.now())
            }.getOrElse {
                runCatching {
                    java.time.Instant.parse(raw).isBefore(java.time.Instant.now())
                }.getOrDefault(false)
            }
            return if (expired) null else note
        }
}

// MARK: - Friendship

@Serializable
data class Friendship(
    val id: String,
    @SerialName("requester_id") val requesterId: String,
    @SerialName("addressee_id") val addresseeId: String,
    var status: FriendshipStatus,
    @SerialName("created_at") val createdAt: String? = null,
    var requester: Profile? = null,
    var addressee: Profile? = null,
)

// MARK: - Servers & channels

@Serializable
data class Server(
    val id: String,
    var name: String,
    @SerialName("icon_url") var iconUrl: String? = null,
    @SerialName("banner_url") var bannerUrl: String? = null,
    var description: String? = null,
    @SerialName("owner_id") val ownerId: String,
    @SerialName("invite_code") var inviteCode: String? = null,
    /** Custom invite code; preferred over [inviteCode] in links when set. */
    @SerialName("vanity_code") var vanityCode: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    /// Official "verified by Disband" mark. Nullable so a row without the
    /// column still decodes, matching iOS.
    var verified: Boolean? = null,
    /// "Disband Partner"; shown only when the space isn't verified.
    var partner: Boolean? = null,
) {
    /** The link to share: disband.dev/server/<custom or generated code>. */
    val inviteUrl: String?
        get() = (vanityCode?.takeIf { it.isNotBlank() } ?: inviteCode)?.let { "${com.wsgpolar.disband.core.AppConfig.INVITE_BASE_URL}/server/$it" }
}

@Serializable
data class ChannelCategory(
    val id: String,
    @SerialName("server_id") val serverId: String,
    var name: String,
    var position: Int,
)

@Serializable
data class Channel(
    val id: String,
    @SerialName("server_id") val serverId: String,
    @SerialName("category_id") var categoryId: String? = null,
    var name: String,
    var type: ChannelType,
    var position: Int,
    @SerialName("created_at") val createdAt: String? = null,
    /// Announcement channel: only people who can manage channels may post.
    @SerialName("read_only") var readOnly: Boolean? = null,
    /// A stage: a voice channel where speakers talk and everyone else listens.
    @SerialName("is_stage") var isStage: Boolean? = null,
    /// Set while the stage is live.
    @SerialName("stage_topic") var stageTopic: String? = null,
    @SerialName("stage_started_at") var stageStartedAt: String? = null,
    /** Set on a forum post: its forum. Posts open from their forum, not the list. */
    @SerialName("parent_id") var parentId: String? = null,
)

@Serializable
data class ServerMember(
    @SerialName("server_id") val serverId: String,
    @SerialName("user_id") val userId: String,
    var role: MemberRole = MemberRole.Member,
    var profile: Profile? = null,
    /** Legacy single role, used when member_roles has none. */
    @SerialName("role_id") val roleId: String? = null,
) {
    val id: String get() = "$serverId:$userId"
}

// MARK: - Attachments

/**
 * One attachment as it is stored in the `attachments` jsonb column.
 *
 * The shape is not ours to choose: it has to match what the web writes, field
 * for field, or a message composed on a laptop arrives empty on a phone. The
 * authority is `StoredAttachment` in `src/lib/message-attachments.ts`.
 *
 * `type` is a plain string rather than the [AttachmentType] enum because the
 * web is free to add kinds we have never heard of, and an unknown value must
 * not fail the whole message's decode.
 */
@Serializable
data class StoredAttachment(
    val url: String,
    val key: String? = null,
    val type: String = "file",
    val name: String? = null,
    val size: Int? = null,
)

/** The ceiling the composer enforces, matching the database constraint. */
const val MAX_ATTACHMENTS = 10

/**
 * Everything a message carries, whichever column it came from.
 *
 * Messages written before the array column — and by any client that still
 * only knows the old one — set `attachment_url` alone, so those are presented
 * as a set of one rather than handled separately everywhere downstream. The
 * array wins when it has anything in it, because the web mirrors the *first*
 * attachment into the legacy columns for exactly this reason.
 */
fun resolveAttachments(
    array: List<StoredAttachment>?,
    url: String?,
    type: AttachmentType?,
    name: String?,
    size: Int?,
): List<StoredAttachment> {
    if (!array.isNullOrEmpty()) return array
    if (url == null) return emptyList()
    return listOf(
        StoredAttachment(
            url = url,
            type = type?.name?.lowercase() ?: "file",
            name = name,
            size = size,
        )
    )
}

// MARK: - Messages

@Serializable
data class Message(
    val id: String,
    @SerialName("channel_id") val channelId: String,
    @SerialName("author_id") val authorId: String,
    var content: String,
    @SerialName("attachment_url") var attachmentUrl: String? = null,
    @SerialName("attachment_type") var attachmentType: AttachmentType? = null,
    @SerialName("attachment_name") var attachmentName: String? = null,
    @SerialName("attachment_size") var attachmentSize: Int? = null,
    /** Every attachment. The legacy fields above mirror the first one. */
    var attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") var replyToId: String? = null,
    var mentions: List<String>? = null,
    /** It said @everyone or @here and its author had Mention @everyone (migration 0284). */
    @SerialName("mention_everyone") var mentionEveryone: Boolean = false,
    @SerialName("created_at") val createdAt: String,
    @SerialName("edited_at") var editedAt: String? = null,
    var author: Profile? = null,
    /** Rich cards from webhooks and bots (GitHub pushes, bot replies). */
    var embeds: List<Embed>? = null,
    /** Set when a webhook sent this: the name and picture it posts under. */
    var webhook: MessageWebhook? = null,
    /** A bot's buttons. Kept raw and read leniently (BotUi.parseButtons). */
    var components: kotlinx.serialization.json.JsonElement? = null,
    /** Who ran the command this bot message answers. Read leniently too. */
    var interaction: kotlinx.serialization.json.JsonElement? = null,
)

/*
 Rich embeds, in Discord's shape, as the web stores them in messages.embeds.
 Every field is optional so one odd embed can't fail the whole message.
*/
@Serializable
data class Embed(
    val title: String? = null,
    val description: String? = null,
    val url: String? = null,
    /** 0xRRGGBB as an integer. */
    val color: Long? = null,
    val timestamp: String? = null,
    val footer: EmbedFooter? = null,
    val image: EmbedMedia? = null,
    val thumbnail: EmbedMedia? = null,
    val author: EmbedAuthor? = null,
    val fields: List<EmbedField>? = null,
)

@Serializable
data class EmbedFooter(val text: String = "", @SerialName("icon_url") val iconUrl: String? = null)

@Serializable
data class EmbedMedia(val url: String = "", val width: Int? = null, val height: Int? = null)

@Serializable
data class EmbedAuthor(val name: String = "", val url: String? = null, @SerialName("icon_url") val iconUrl: String? = null)

@Serializable
data class EmbedField(val name: String = "", val value: String = "", val inline: Boolean = false)

@Serializable
data class MessageWebhook(
    val id: String? = null,
    val name: String = "Webhook",
    @SerialName("avatar_url") val avatarUrl: String? = null,
)

// MARK: - Direct messages

@Serializable
data class DmThread(
    val id: String,
    @SerialName("user_a") val userA: String,
    @SerialName("user_b") val userB: String,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("last_message_at") var lastMessageAt: String? = null,
    @SerialName("last_message_preview") var lastMessagePreview: String? = null,
    /** Message requests (migration 0193): who opened a non-friend thread; null for a normal DM. */
    @SerialName("requested_by") val requestedBy: String? = null,
    @SerialName("accepted_at") val acceptedAt: String? = null,
    @SerialName("request_ignored_at") val requestIgnoredAt: String? = null,
    var friend: Profile? = null,
) {
    /** A request someone else sent you that you haven't replied to or accepted. */
    fun isIncomingRequest(uid: String?): Boolean = requestedBy != null && uid != null && requestedBy != uid && acceptedAt == null

    /** A request you sent that hasn't been answered yet. */
    fun isOutgoingRequest(uid: String?): Boolean = requestedBy != null && uid != null && requestedBy == uid && acceptedAt == null
}

@Serializable
data class DmMessage(
    val id: String,
    @SerialName("thread_id") val threadId: String,
    @SerialName("author_id") val authorId: String,
    var content: String,
    @SerialName("attachment_url") var attachmentUrl: String? = null,
    @SerialName("attachment_type") var attachmentType: AttachmentType? = null,
    @SerialName("attachment_name") var attachmentName: String? = null,
    @SerialName("attachment_size") var attachmentSize: Int? = null,
    /** Every attachment. The legacy fields above mirror the first one. */
    var attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") var replyToId: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("edited_at") var editedAt: String? = null,
    var author: Profile? = null,
)

// MARK: - Group chats

@Serializable
data class GroupChat(
    val id: String,
    var name: String,
    @SerialName("owner_id") val ownerId: String,
    @SerialName("icon_url") var iconUrl: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    /** Kept current by a trigger (0176). Inbox recency sorts on this. */
    @SerialName("last_message_at") val lastMessageAt: String? = null,
    var members: List<Profile>? = null,
)

@Serializable
data class GroupMessage(
    val id: String,
    @SerialName("group_id") val groupId: String,
    @SerialName("author_id") val authorId: String,
    var content: String,
    @SerialName("attachment_url") var attachmentUrl: String? = null,
    @SerialName("attachment_type") var attachmentType: AttachmentType? = null,
    @SerialName("attachment_name") var attachmentName: String? = null,
    @SerialName("attachment_size") var attachmentSize: Int? = null,
    /** Every attachment. The legacy fields above mirror the first one. */
    var attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") var replyToId: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("edited_at") var editedAt: String? = null,
    var author: Profile? = null,
)

// MARK: - Reactions

@Serializable
data class MessageReaction(
    val id: String,
    @SerialName("context_type") val contextType: String,
    @SerialName("message_id") val messageId: String,
    @SerialName("user_id") val userId: String,
    val emoji: String,
)

data class ReactionSummary(
    val emoji: String,
    var count: Int,
    var reacted: Boolean,
)

// MARK: - Voice presence

@Serializable
data class VoiceParticipant(
    @SerialName("channel_id") val channelId: String,
    @SerialName("user_id") val userId: String,
    var profile: Profile? = null,
) {
    val id: String get() = "$channelId:$userId"
}

// MARK: - Notifications

@Serializable
data class AppNotification(
    val id: String,
    @SerialName("user_id") val userId: String,
    val type: String,
    val title: String,
    var body: String? = null,
    var link: String? = null,
    var read: Boolean,
    @SerialName("created_at") val createdAt: String? = null,
)

// MARK: - Notes

@Serializable
data class Note(
    val id: String,
    @SerialName("user_id") val userId: String,
    var content: String,
    @SerialName("attachment_url") var attachmentUrl: String? = null,
    @SerialName("attachment_type") var attachmentType: AttachmentType? = null,
    @SerialName("attachment_name") var attachmentName: String? = null,
    @SerialName("attachment_size") val attachmentSize: Int? = null,
    var pinned: Boolean = false,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("edited_at") var editedAt: String? = null,
)

// MARK: - Insert payloads

@Serializable
data class NewMessage(
    @SerialName("channel_id") val channelId: String,
    @SerialName("author_id") val authorId: String,
    val content: String,
    @SerialName("attachment_url") val attachmentUrl: String? = null,
    @SerialName("attachment_type") val attachmentType: String? = null,
    @SerialName("attachment_key") val attachmentKey: String? = null,
    /** Name and size of the first attachment, so a client that reads only
     *  the legacy columns still shows a proper file card. */
    @SerialName("attachment_name") val attachmentName: String? = null,
    @SerialName("attachment_size") val attachmentSize: Int? = null,
    /** Every attachment. Null for a single-attachment send, so the column
     *  is left alone and behaves exactly as it did before. */
    val attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") val replyToId: String? = null,
)

@Serializable
data class NewDmMessage(
    @SerialName("thread_id") val threadId: String,
    @SerialName("author_id") val authorId: String,
    val content: String,
    @SerialName("attachment_url") val attachmentUrl: String? = null,
    @SerialName("attachment_type") val attachmentType: String? = null,
    @SerialName("attachment_key") val attachmentKey: String? = null,
    /** Name and size of the first attachment, so a client that reads only
     *  the legacy columns still shows a proper file card. */
    @SerialName("attachment_name") val attachmentName: String? = null,
    @SerialName("attachment_size") val attachmentSize: Int? = null,
    /** Every attachment. Null for a single-attachment send, so the column
     *  is left alone and behaves exactly as it did before. */
    val attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") val replyToId: String? = null,
)

@Serializable
data class NewGroupMessage(
    @SerialName("group_id") val groupId: String,
    @SerialName("author_id") val authorId: String,
    val content: String,
    @SerialName("attachment_url") val attachmentUrl: String? = null,
    @SerialName("attachment_type") val attachmentType: String? = null,
    @SerialName("attachment_key") val attachmentKey: String? = null,
    /** Name and size of the first attachment, so a client that reads only
     *  the legacy columns still shows a proper file card. */
    @SerialName("attachment_name") val attachmentName: String? = null,
    @SerialName("attachment_size") val attachmentSize: Int? = null,
    /** Every attachment. Null for a single-attachment send, so the column
     *  is left alone and behaves exactly as it did before. */
    val attachments: List<StoredAttachment>? = null,
    @SerialName("reply_to_id") val replyToId: String? = null,
)

@Serializable
data class NewFriendship(
    @SerialName("requester_id") val requesterId: String,
    @SerialName("addressee_id") val addresseeId: String,
)

@Serializable
data class NewReaction(
    @SerialName("context_type") val contextType: String,
    @SerialName("message_id") val messageId: String,
    @SerialName("user_id") val userId: String,
    val emoji: String,
)

@Serializable
data class VoiceJoin(
    @SerialName("channel_id") val channelId: String,
    @SerialName("user_id") val userId: String,
)

/** A track playing on Spotify, as the web's `Listening` (`src/lib/presence.ts`). */
@Serializable
data class Listening(
    val source: String? = null,
    val track: String? = null,
    val artists: String? = null,
    val artwork: String? = null,
    @SerialName("track_url") val trackUrl: String? = null,
    val album: String? = null,
    @SerialName("duration_ms") val durationMs: Double? = null,
    @SerialName("started_at") val startedAt: String? = null,
) {
    val startedInstant: java.time.Instant? get() = startedAt?.let { TimeParse.instant(it) }

    /** Same song, whatever its progress. */
    val identity: String get() = "${trackUrl ?: ""}|${track ?: ""}|${artists ?: ""}"

    /**
     * Whether it still reads as playing. Nobody clears the row when a phone
     * closes the app, so a track drops out once its length (plus slack) has
     * run out, and anything without a length after six hours.
     */
    fun isCurrent(now: java.time.Instant = java.time.Instant.now()): Boolean {
        if (track.isNullOrBlank()) return false
        val started = startedInstant ?: return true
        val limitMs = durationMs?.takeIf { it > 0 }?.let { it + 90_000 } ?: (6 * 3_600_000.0)
        return now.toEpochMilli() - started.toEpochMilli() <= limitMs
    }
}

/** A game in progress, as the web's `ProfileActivity` (`src/lib/activity.ts`). */
@Serializable
data class ProfileActivity(
    val kind: String? = null,
    val name: String? = null,
    val details: String? = null,
    val state: String? = null,
    @SerialName("large_image") val largeImage: String? = null,
    @SerialName("small_image") val smallImage: String? = null,
    @SerialName("started_at") val startedAt: String? = null,
    @SerialName("ends_at") val endsAt: String? = null,
    @SerialName("expires_at") val expiresAt: String? = null,
    val buttons: List<ActivityButton>? = null,
    @SerialName("application_id") val applicationId: String? = null,
) {
    @Serializable
    data class ActivityButton(val label: String? = null, val url: String? = null)

    private companion object {
        val NOT_GAMES = setOf("epic online services", "easyanticheat", "battleye", "epic games launcher")
    }

    /** The desktop app keeps pushing expires_at forward while the game runs. */
    fun isLive(now: java.time.Instant = java.time.Instant.now()): Boolean {
        if (name.isNullOrBlank()) return false
        // Launchers and services older desktop builds reported as games.
        if ((kind ?: "playing") == "playing" && name.lowercase() in NOT_GAMES) return false
        val expires = expiresAt?.let { TimeParse.instant(it) } ?: return false
        return expires.isAfter(now)
    }

    val verb: String get() = when (kind) {
        "streaming" -> "Streaming"
        "listening" -> "Listening to"
        "watching" -> "Watching"
        "competing" -> "Competing in"
        else -> "Playing"
    }
}

/** ISO timestamps as Postgres and JavaScript write them. */
internal object TimeParse {
    fun instant(raw: String): java.time.Instant? =
        runCatching { java.time.OffsetDateTime.parse(raw).toInstant() }.getOrNull()
            ?: runCatching { java.time.Instant.parse(raw) }.getOrNull()
}

@Serializable
data class ProfilePatch(
    @SerialName("display_name") var displayName: String? = null,
    var bio: String? = null,
    var pronouns: String? = null,
    @SerialName("status_note") var statusNote: String? = null,
    @SerialName("status_expires_at") var statusExpiresAt: String? = null,
    @SerialName("avatar_url") var avatarUrl: String? = null,
    @SerialName("banner_url") var bannerUrl: String? = null,
    @SerialName("accent_color") var accentColor: String? = null,
    @SerialName("accent_color_2") var accentColor2: String? = null,
    @SerialName("sound_enabled") var soundEnabled: Boolean? = null,
    @SerialName("desktop_notifications_enabled") var desktopNotificationsEnabled: Boolean? = null,
    @SerialName("link_previews_enabled") var linkPreviewsEnabled: Boolean? = null,
)

@Serializable
data class NewNote(
    @SerialName("user_id") val userId: String,
    val content: String,
    @SerialName("attachment_url") val attachmentUrl: String? = null,
    @SerialName("attachment_type") val attachmentType: String? = null,
    @SerialName("attachment_key") val attachmentKey: String? = null,
)

/** A media attachment to send with a message. */
/** Just the id, for an insert that returns the row it wrote. */
@Serializable
data class InsertedId(val id: String)

/**
 * A sent message as the server saved it. The timestamp matters: an
 * optimistic row stamped with the phone's clock sorts wherever that clock
 * says, so a few seconds of skew put your reply above the message it answers.
 */
@Serializable
data class InsertedMessage(
    val id: String,
    @SerialName("created_at") val createdAt: String? = null,
)

data class OutgoingAttachment(
    val url: String,
    val type: String,
    val key: String?,
)

/** Result of uploading media. */
data class MediaUploadResult(
    val url: String,
    val key: String?,
)
// MARK: - Guild tags

enum class GuildTagIcon(val raw: String) {
    Star("star"), Heart("heart"), Bolt("bolt"), Crown("crown"),
    Skull("skull"), Moon("moon"), Leaf("leaf"), Flame("flame");

    companion object {
        fun from(raw: String?): GuildTagIcon =
            values().firstOrNull { it.raw == raw } ?: Star
    }
}

@Serializable
data class GuildTag(
    @SerialName("server_id") val serverId: String,
    val tag: String,
    val icon: String = "star",
    val color: String = "#5865f2",
    @SerialName("is_private") val isPrivate: Boolean? = null,
) {
    fun iconEnum(): GuildTagIcon = GuildTagIcon.from(icon)
}

@Serializable
data class ProfileGuildTagRow(
    @SerialName("user_id") val userId: String,
    @SerialName("server_id") val serverId: String,
    val tag: String,
    val icon: String = "star",
    val color: String = "#5865f2",
) {
    fun guildTag(): GuildTag = GuildTag(serverId = serverId, tag = tag, icon = icon, color = color)
}

@Serializable
data class GuildTagOption(
    @SerialName("server_id") val serverId: String,
    @SerialName("server_name") val serverName: String,
    @SerialName("server_icon_url") val serverIconUrl: String? = null,
    val tag: String,
    val icon: String = "star",
    val color: String = "#5865f2",
    @SerialName("is_private") val isPrivate: Boolean? = null,
    val equipped: Boolean = false,
) {
    fun guildTag(): GuildTag = GuildTag(serverId = serverId, tag = tag, icon = icon, color = color, isPrivate = isPrivate)
}

@Serializable
data class GuildTagSpace(
    @SerialName("private") val isPrivate: Boolean? = null,
    @SerialName("server_id") val serverId: String? = null,
    val name: String? = null,
    @SerialName("icon_url") val iconUrl: String? = null,
    @SerialName("banner_url") val bannerUrl: String? = null,
    val description: String? = null,
    val verified: Boolean? = null,
    val partner: Boolean? = null,
    val discoverable: Boolean? = null,
    val joined: Boolean? = null,
    @SerialName("member_count") val memberCount: Int? = null,
    @SerialName("online_count") val onlineCount: Int? = null,
) {
    val isPrivateSpace: Boolean get() = isPrivate == true
}

@Serializable
data class GuildTagSaveParams(
    @SerialName("p_server_id") val serverId: String,
    @SerialName("p_tag") val tag: String,
    @SerialName("p_icon") val icon: String,
    @SerialName("p_color") val color: String,
    @SerialName("p_private") val isPrivate: Boolean,
)
