import type { Embed, MessageWebhookInfo } from "@/lib/embeds";
import type { ActionRow, MessageInteractionInfo } from "@/lib/bot-commands";

export type ThemePreference = "light" | "dark" | "midnight" | "sunset" | string;
export type UserStatus = "online" | "idle" | "dnd" | "offline";
export type FriendshipStatus = "pending" | "accepted" | "blocked";
export type MemberRole = "owner" | "admin" | "moderator" | "member";
/** "forum" splits the conversation into titled posts (migration 0240). */
export type ChannelType = "text" | "voice" | "forum";

export interface Profile {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  pronouns?: string | null;
  status_note?: string | null;

  status_expires_at?: string | null;
  status: UserStatus;
  preferred_status: UserStatus | null;
  banner_url: string | null;
  accent_color: string | null;
  accent_color_2: string | null;
  /** Optional custom display-name font (beta). Null/undefined = default. */
  name_font?: string | null;
  /** Optional custom display-name color (Aero only). */
  name_color?: string | null;
  /** Optional second color for a gradient name (Aero only). */
  name_color_2?: string | null;
  /** Gradient direction for name color (e.g. "90deg", "180deg"). */
  name_gradient_dir?: string | null;
  is_bot?: boolean;
  /** A bot made by Disband (e.g. Bruce); only the server can set it. Migration 0245. */
  verified_bot?: boolean;
  /** A bot that is running right now (checked in within 3 minutes). Migration 0246. */
  bot_online?: boolean;
  /** Privacy: people who share a space may send a message request. Migration 0193. */
  allow_message_requests?: boolean;
  /** "standard" | "anonymous" — anonymous accounts are throwaway; see migration 0125. */
  account_type?: string | null;
  /** Whether the user has access to the team support dashboard. */
  is_support_staff?: boolean;
  deletion_requested_at?: string | null;
  deletion_cancel_until?: string | null;
  deletion_purge_at?: string | null;
  theme: ThemePreference;
  avatar_crop: { zoom: number; x: number; y: number } | null;
  /** Disband Shop cosmetics currently worn. Null when the slot is empty. */
  equipped_name_effect?: string | null;
  equipped_ring_effect?: string | null;
  equipped_overlay_effect?: string | null;
  show_owner_badge: boolean;
  show_staff_badge: boolean;
  show_og_badge: boolean;
  show_bounty_badge: boolean;
  subscription_plan?: string;
  sound_enabled?: boolean;
  desktop_notifications_enabled?: boolean;
  link_previews_enabled?: boolean;
  /**
   * Live music presence ("listening to"), written by the connected Spotify /
   * SoundCloud integration and cleared when playback stops. Optional so
   * older profile rows (and every mock in tests) keep compiling.
   */
  /** What they're playing; see src/lib/activity.ts. Expires on its own. */
  activity?: import("@/lib/activity").Activity | null;
  activity_updated_at?: string | null;
  listening?: {
    source: "spotify" | "soundcloud" | "lastfm";
    track: string;
    artists: string;
    artwork: string | null;
    track_url?: string | null;
    album?: string | null;
    duration_ms?: number | null;
    started_at: string;
    /**
     * When the listener's app last confirmed it (about every minute while
     * playing). Viewers drop a track whose app stopped confirming, so a
     * closed app no longer leaves "249:23 elapsed" on the profile.
     */
    seen_at?: string | null;
  } | null;
  created_at: string;
  updated_at: string;
}

export interface DbFriendship {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: FriendshipStatus;
  created_at: string;
}

export interface Friendship extends DbFriendship {
  requester?: Profile;
  addressee?: Profile;
}

export interface Server {
  id: string;
  name: string;
  icon_url: string | null;
  banner_url: string | null;
  description: string | null;
  owner_id: string;
  invite_code?: string;

  vanity_code?: string | null;
  discoverable?: boolean;
  verified?: boolean;
  partner?: boolean;
  created_at: string;
}

export interface ChannelEffects {
  can_view: boolean;
  can_post: boolean;
  can_react: boolean;
  can_attach: boolean;
}

export type ServerPermissionKey =
  | "administrator"
  | "kick"
  | "ban"
  | "manage_roles"
  | "manage_server"
  | "manage_channels"
  | "manage_messages"
  | "manage_emojis"
  | "manage_webhooks"
  | "mention_everyone"
  | "send_messages"
  | "add_reactions"
  | "attach_files"
  | "timeout_members"
  | "pin_messages"
  | "view_audit_log"
  | "create_invites";

export type ServerPermissions = Partial<Record<ServerPermissionKey, boolean>>;

export interface ServerRole {
  id: string;
  server_id: string;
  name: string;
  color: string;
  icon?: string | null;
  gradient_to?: string | null;
  gradient_animated?: boolean;
  permissions: ServerPermissions;
  position: number;
  is_default: boolean;
  /** Members may add or remove this role from their own profile. */
  self_assignable?: boolean;
  /** Numeric id bots and the API use (migration 0242). Under 2^53, so a number is exact. */
  display_id?: number | string | null;
  created_at: string;
}

export interface ServerFolder {
  id: string;
  user_id: string;
  name: string;
  color: string;
  position: number;
  created_at: string;
}

export interface ServerListState {
  user_id: string;
  server_id: string;
  position: number;
  folder_id: string | null;
  updated_at: string;
}

export interface ServerTimeout {
  server_id: string;
  user_id: string;
  expires_at: string;
  reason: string;
  created_by: string | null;
  created_at: string;
}

export interface ServerBan {
  server_id: string;
  user_id: string;
  banned_by: string | null;
  reason: string | null;
  created_at: string;
  profile?: Profile;
}

export interface DbServerMember {
  server_id: string;
  user_id: string;
  role: MemberRole;
  role_id: string | null;
  joined_at: string;
}

export interface MemberRoleRow {
  server_id: string;
  user_id: string;
  role_id: string;
}

export interface ServerMember extends DbServerMember {
  profile?: Profile;

  role_ids?: string[];
}

export interface DbServerBoost {
  id: number;
  server_id: string;
  user_id: string;
  created_at: string;
}

export interface ChannelCategory {
  id: string;
  server_id: string;
  name: string;
  position: number;
}

export interface Channel {
  id: string;
  server_id: string;
  category_id: string | null;
  name: string;
  type: ChannelType;
  position: number;

  read_only?: boolean;
  /** Voice only: most people allowed in at once; null for no limit. */
  user_limit?: number | null;
  /** Voice only: nobody new can join. */
  locked?: boolean;
  /** Voice only: a stage, where speakers talk and the audience listens. */
  is_stage?: boolean;
  /** Set while the stage is open. */
  stage_topic?: string | null;
  stage_started_at?: string | null;
  /** Whether the audience can raise their hands. */
  stage_requests_enabled?: boolean;
  /** What the channel is for, shown in its header (migration 0239). */
  topic?: string | null;
  /** Seconds each member waits between messages; 0 = off (migration 0239). */
  slow_mode_seconds?: number;
  /** Set on a forum post: the forum it belongs to (migration 0240). */
  parent_id?: string | null;
  /** Forum posts: who started it, its tags, whether moderators pinned it. */
  post_author_id?: string | null;
  post_tags?: string[];
  post_pinned?: boolean;
  /** Forum posts: messages in the post, the opening one included. */
  message_count?: number;
  /** Forums: the tags people can put on posts. */
  available_tags?: string[];
  /** Newest message in the channel (migration 0229). */
  last_message_at?: string | null;
  created_at: string;
}

export interface DbMessage {
  id: string;
  channel_id: string;
  author_id: string;
  content: string;
  attachment_url: string | null;
  attachment_type: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
  attachment_key: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
  reply_to_id: string | null;
  reply_to_deleted?: boolean;
  mentions: string[];
  /** It said @everyone or @here and its author had Mention @everyone (migration 0284). */
  mention_everyone?: boolean;
  /** Discord-shaped rich embeds from a webhook or bot. */
  embeds?: Embed[] | null;
  /** Present when the message was posted by a webhook. */
  webhook?: MessageWebhookInfo | null;
  /** Rows of buttons on a bot's message. */
  components?: ActionRow[] | null;
  /** Set on a bot's answer to a slash command or button press. */
  interaction?: MessageInteractionInfo | null;
  /** Set on a private bot reply: the one person who can see it (migration 0248). */
  ephemeral_to?: string | null;
  created_at: string;
  edited_at: string | null;
  display_id: number;
}

export interface Message extends DbMessage {
  author?: Profile;

  sending?: boolean;
}

export interface DbDmMessage {
  id: string;
  thread_id: string;
  author_id: string;
  content: string;
  attachment_url: string | null;
  attachment_type: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
  attachment_key: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
  reply_to_id: string | null;
  reply_to_deleted?: boolean;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  display_id: number;
}

export interface DmMessage extends DbDmMessage {
  author?: Profile;
  sending?: boolean;
}

export interface DbNote {
  id: string;
  user_id: string;
  content: string;
  attachment_url: string | null;
  attachment_type: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
  attachment_key: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
  reply_to_id: string | null;
  reply_to_deleted?: boolean;
  pinned: boolean;
  created_at: string;
  edited_at: string | null;
}

export interface Note extends DbNote {
  sending?: boolean;
  uploadProgress?: number;
}

export interface DbDmThread {
  id: string;
  user_a: string;
  user_b: string;
  created_at: string;
  /** Who started it without being friends; null for a normal DM. Migration 0193. */
  requested_by?: string | null;
  /** When the recipient replied to or accepted the request. */
  accepted_at?: string | null;
  /** The recipient ignored the request: hidden from them. */
  request_ignored_at?: string | null;
  /** Friend streak: days in a row you've both sent a message. Migration 0307. */
  streak_count?: number | null;
  streak_best?: number | null;
  /** The pair's last counted day (yyyy-mm-dd); alive while today or yesterday. */
  streak_day?: string | null;
}

export interface DmThread extends DbDmThread {
  friend?: Profile;
}

export interface GroupChat {
  id: string;
  name: string;
  owner_id: string;
  icon_url: string | null;
  created_at: string;
  last_message_at?: string | null;
}

export interface GroupChatMember {
  group_id: string;
  user_id: string;
  joined_at: string;
}

export interface GroupMessage {
  id: string;
  group_id: string;
  author_id: string | null;
  content: string;
  attachment_url: string | null;
  attachment_type: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
  attachment_key: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
  reply_to_id: string | null;
  reply_to_deleted?: boolean;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  display_id: number;
  author?: Profile;
  sending?: boolean;
}

export interface GroupChatWithMembers extends GroupChat {
  members: Profile[];
}

export type PinnedSourceType = "dm" | "group" | "channel";

export interface PinnedMessage {
  id: string;
  message_id: string;
  content: string;
  author_id: string;
  pinner_id: string;
  created_at: string;
}

export interface DbVoicePresence {
  channel_id: string;
  user_id: string;
  joined_at: string;
  muted: boolean;
  deafened: boolean;
  /** "sfu" for apps that send through Cloudflare Realtime; older apps are "mesh". */
  transport?: "sfu" | "mesh";
  sfu_session_id?: string | null;
  /** What they are sending through the SFU right now. */
  sfu_tracks?: string[];
  /** Stages: on stage (heard), invited up, or asking to speak. */
  stage_speaker?: boolean;
  stage_invited?: boolean;
  stage_hand_raised_at?: string | null;
}

export interface VoicePresence extends DbVoicePresence {
  profile?: Profile;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;

  seen_at?: string | null;
  created_at: string;
}

export interface CustomEmoji {
  id: number;
  server_id: string;
  name: string;
  url: string;
  uploader_id: string | null;
  created_at: string;
}

export interface ServerSound {
  id: string;
  server_id: string;
  name: string;
  emoji: string;
  url: string;
  uploader_id: string | null;
  created_at: string;
}

export interface FavoriteServerSound {
  id: string;
  user_id: string;
  sound_id: string;
  created_at: string;
}

export type ViewMode = "home" | "space" | "dm" | "group" | "notes" | "discover";

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: {
          id: string;
          username?: string | null;
          display_name?: string | null;
          avatar_url?: string | null;
          bio?: string | null;
          pronouns?: string | null;
          status_note?: string | null;
          status_expires_at?: string | null;
          status?: UserStatus;
          preferred_status?: UserStatus | null;
          banner_url?: string | null;
          accent_color?: string | null;
          accent_color_2?: string | null;
          theme?: ThemePreference;
          sound_enabled?: boolean;
          desktop_notifications_enabled?: boolean;
          link_previews_enabled?: boolean;
        };
        Update: {
          username?: string | null;
          display_name?: string | null;
          avatar_url?: string | null;
          bio?: string | null;
          pronouns?: string | null;
          status_note?: string | null;
          status_expires_at?: string | null;
          status?: UserStatus;
          preferred_status?: UserStatus | null;
          banner_url?: string | null;
          accent_color?: string | null;
          accent_color_2?: string | null;
          theme?: ThemePreference;
          sound_enabled?: boolean;
          desktop_notifications_enabled?: boolean;
          link_previews_enabled?: boolean;
        };
        Relationships: [];
      };
      friendships: {
        Row: DbFriendship;
        Insert: {
          requester_id: string;
          addressee_id: string;
          status?: FriendshipStatus;
        };
        Update: { status?: FriendshipStatus };
        Relationships: [];
      };
      servers: {
        Row: Server;
        Insert: {
          name: string;
          owner_id: string;
          icon_url?: string | null;
          banner_url?: string | null;
          description?: string | null;
        };
        Update: {
          name?: string;
          icon_url?: string | null;
          banner_url?: string | null;
          description?: string | null;
        };
        Relationships: [];
      };
      server_boosts: {
        Row: DbServerBoost;
        Insert: { server_id: string; user_id: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      server_members: {
        Row: DbServerMember;
        Insert: { server_id: string; user_id: string; role?: MemberRole };
        Update: { role?: MemberRole };
        Relationships: [];
      };
      channel_categories: {
        Row: ChannelCategory;
        Insert: { server_id: string; name: string; position?: number };
        Update: Partial<ChannelCategory>;
        Relationships: [];
      };
      channels: {
        Row: Channel;
        Insert: {
          server_id: string;
          name: string;
          type: ChannelType;
          category_id?: string | null;
          position?: number;
        };
        Update: Partial<Channel>;
        Relationships: [];
      };
      messages: {
        Row: DbMessage;
        Insert: {
          channel_id: string;
          author_id: string;
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          mentions?: string[];
        };
        Update: {
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          mentions?: string[];
          edited_at?: string | null;
        };
        Relationships: [];
      };
      dm_threads: {
        Row: DbDmThread;
        Insert: { user_a: string; user_b: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      dm_messages: {
        Row: DbDmMessage;
        Insert: {
          thread_id: string;
          author_id: string;
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          mentions?: string[];
        };
        Update: {
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          mentions?: string[];
        };
        Relationships: [];
      };
      notes: {
        Row: DbNote;
        Insert: {
          user_id: string;
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          attachment_name?: string | null;
          attachment_size?: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
          reply_to_id?: string | null;
          pinned?: boolean;
        };
        Update: {
          content?: string;
          attachment_url?: string | null;
          attachment_type?: "image" | "video" | "gif" | "file" | "poll" | "audio" | "activity" | null;
          attachment_key?: string | null;
          attachment_name?: string | null;
          attachment_size?: number | null;
  /** Up to 10 attachments on one message; the legacy columns mirror the first. */
  attachments?: import("@/lib/message-attachments").StoredAttachment[] | null;
          reply_to_id?: string | null;
          pinned?: boolean;
          edited_at?: string | null;
        };
        Relationships: [];
      };
      voice_presence: {
        Row: DbVoicePresence;
        Insert: { channel_id: string; user_id: string; muted?: boolean; deafened?: boolean; transport?: "sfu" | "mesh"; sfu_tracks?: string[] };
        Update: { muted?: boolean; deafened?: boolean; last_seen_at?: string; transport?: "sfu" | "mesh"; sfu_tracks?: string[] };
        Relationships: [];
      };

      voice_presence_live: {
        Row: DbVoicePresence;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      notifications: {
        Row: AppNotification;
        Insert: {
          user_id: string;
          type: string;
          title: string;
          body?: string | null;
          link?: string | null;
        };
        Update: { read?: boolean };
        Relationships: [];
      };
      media_posts: {
        Row: {
          id: string;
          user_id: string;
          title: string | null;
          caption: string | null;
          media_type: "image" | "video";
          asset_url: string;
          asset_key: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          media_type: "image" | "video";
          asset_url: string;
          asset_key?: string | null;
          title?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      custom_emoji: {
        Row: CustomEmoji;
        Insert: { server_id: string; name: string; url: string; uploader_id: string | null };
        Update: Record<string, never>;
        Relationships: [];
      };
      server_sounds: {
        Row: ServerSound;
        Insert: { server_id: string; name: string; emoji: string; url: string; uploader_id?: string | null };
        Update: { name?: string; emoji?: string };
        Relationships: [];
      };
      favorite_server_sounds: {
        Row: FavoriteServerSound;
        Insert: { user_id: string; sound_id: string };
        Delete: { sound_id: string };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      create_server: {
        Args: {
          p_name: string;
          p_icon_url?: string | null;
          p_banner_url?: string | null;
          p_description?: string | null;
        };
        Returns: string;
      };
      delete_server: {
        Args: { p_server_id: string };
        Returns: undefined;
      };
      get_or_create_dm_thread: {
        Args: { p_friend_id: string };
        Returns: string;
      };
      respond_message_request: {
        Args: { p_thread_id: string; p_action: "accept" | "ignore" };
        Returns: undefined;
      };
      ensure_user_profile: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      complete_signup_profile: {
        Args: {
          p_username?: string | null;
          p_display_name?: string | null;
        };
        Returns: undefined;
      };
      create_group_chat: {
        Args: { p_name: string; p_member_ids: string[] };
        Returns: string;
      };
      create_channel: {
        Args: {
          p_server_id: string;
          p_name: string;
          p_type?: "text" | "voice";
          p_category_id?: string | null;
        };
        Returns: string;
      };
      rename_channel: {
        Args: { p_channel_id: string; p_name: string };
        Returns: undefined;
      };
      delete_channel: {
        Args: { p_channel_id: string };
        Returns: undefined;
      };
      delete_server_role: {
        Args: { p_role_id: string };
        Returns: undefined;
      };
      get_channel_permissions: {
        Args: { p_channel_id: string };
        Returns: {
          role_id: string;
          role_name: string;
          role_color: string;
          is_default: boolean;
          can_view: boolean | null;
          can_post: boolean | null;
          can_react: boolean | null;
          can_attach: boolean | null;
        }[];
      };
      get_channel_member_permissions: {
        Args: { p_channel_id: string };
        Returns: {
          user_id: string;
          username: string;
          can_view: boolean | null;
          can_post: boolean | null;
          can_react: boolean | null;
          can_attach: boolean | null;
        }[];
      };
      set_channel_member_permission: {
        Args: {
          p_channel_id: string;
          p_user_id: string;
          p_can_view?: boolean | null;
          p_can_post?: boolean | null;
          p_can_react?: boolean | null;
          p_can_attach?: boolean | null;
        };
        Returns: undefined;
      };
      remove_channel_member_permission: {
        Args: { p_channel_id: string; p_user_id: string };
        Returns: undefined;
      };
      my_channel_effects: {
        Args: { p_server_id: string };
        Returns: {
          channel_id: string;
          can_view: boolean;
          can_post: boolean;
          can_react: boolean;
          can_attach: boolean;
        }[];
      };
      move_role: {
        Args: { p_role_id: string; p_new_position: number };
        Returns: undefined;
      };
      my_server_permissions: {
        Args: { p_server_id: string };
        Returns: Record<string, boolean>;
      };
      get_server_members: {
        Args: { p_server_id: string; p_page?: number; p_page_size?: number };
        Returns: (Omit<DbServerMember, "role"> & {
          role: MemberRole;
          profile: Profile;
        })[];
      };
      resolve_server_mentions: {
        Args: { p_server_id: string; p_usernames: string[] };
        Returns: { user_id: string; username: string }[];
      };
      search_server_members: {
        Args: { p_server_id: string; p_query: string; p_limit?: number };
        Returns: { profile: Profile }[];
      };
      set_channel_role_permission: {
        Args: {
          p_channel_id: string;
          p_role_id: string;
          p_can_view?: boolean | null;
          p_can_post?: boolean | null;
          p_can_react?: boolean | null;
          p_can_attach?: boolean | null;
        };
        Returns: undefined;
      };
      remove_channel_role_permission: {
        Args: { p_channel_id: string; p_role_id: string };
        Returns: undefined;
      };
      create_category: {
        Args: { p_server_id: string; p_name: string };
        Returns: string;
      };
      rename_category: {
        Args: { p_category_id: string; p_name: string };
        Returns: undefined;
      };
      delete_category: {
        Args: { p_category_id: string };
        Returns: undefined;
      };
      move_channel: {
        Args: { p_channel_id: string; p_category_id: string | null; p_index: number };
        Returns: undefined;
      };
      move_category: {
        Args: { p_category_id: string; p_index: number };
        Returns: undefined;
      };
      pin_message: {
        Args: {
          p_source_type: "dm" | "group" | "channel";
          p_source_id: string;
          p_message_id: string;
          p_content?: string;
          p_author_id?: string | null;
        };
        Returns: string;
      };
      unpin_message: {
        Args: {
          p_source_type: "dm" | "group" | "channel";
          p_source_id: string;
          p_message_id: string;
        };
        Returns: undefined;
      };
      get_pinned_messages: {
        Args: {
          p_source_type: "dm" | "group" | "channel";
          p_source_id: string;
        };
        Returns: PinnedMessage[];
      };
      get_dm_unread: {
        Args: Record<string, never>;
        Returns: {
          thread_id: string;
          unread_count: number;
          last_read_at: string | null;
        }[];
      };
      get_group_unread: {
        Args: Record<string, never>;
        Returns: {
          group_id: string;
          unread_count: number;
          last_read_at: string | null;
        }[];
      };
      mark_dm_read: {
        Args: { p_thread_id: string };
        Returns: undefined;
      };
      mark_group_read: {
        Args: { p_group_id: string };
        Returns: undefined;
      };
      get_channel_mention_unread: {
        Args: Record<string, never>;
        Returns: {
          channel_id: string;
          server_id: string;
          mention_count: number;
        }[];
      };
      mark_channel_mentions_read: {
        Args: { p_channel_id: string };
        Returns: number;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}
