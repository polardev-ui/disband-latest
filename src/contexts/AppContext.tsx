"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { inVoiceOrder } from "@/lib/voice-order";
import { TOS_VERSION } from "@/lib/legal";
import { playDeafenToggle, playMuteToggle } from "@/lib/call-sounds";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { exchangeRefreshToken, getSupabaseClient, isAccessTokenExpired, isSupabaseConfigured, refreshSessionOnce, resetRefreshState, resetSupabaseClient } from "@/lib/supabase/client";
import { fetchIceServers } from "@/lib/ice-servers";
import { getSavedSessions, getSavedSessionTokens, clearSavedSessionTokens, saveSession as persistSavedSession, removeSavedSession as dropSavedSession, type SavedSession } from "@/lib/saved-sessions";
import { memberIconRole } from "@/lib/role-icons";
import { getSavedRefreshToken, saveSwitchRefreshToken, clearSavedRefreshToken } from "@/lib/switch-refresh-tokens";
import { isTauri } from "@/lib/platform";
import { notifyUser, alertIncomingDm, alertMention, setNotificationFocusState, parseNotificationLink, primeNotificationPermission, isAppInBackground, setCurrentUserStatus } from "@/lib/notifications";
import { requestUnreadJump } from "@/lib/notification-jump";
import { syncUserSettings } from "@/lib/user-settings";
import { startVoiceSettingsSync } from "@/lib/voice-settings-sync";
import { getAuthRedirectUrl } from "@/lib/auth-redirect";
import { preloadImages } from "@/lib/preload-images";
import { readRestriction, rememberRestriction } from "@/lib/network-restriction-client";
import { mayBeAnimated, thumbImageUrl } from "@/lib/safe-url";
import { mapProfileError, mapGroupChatError, mapMessageError } from "@/lib/profileErrors";
import { messageCharLimitError, bioLengthError } from "@/lib/word-limit";
import { getMfaAssurance, sessionSignedInAt } from "@/lib/mfa";
import { mapAuthError, TURNSTILE_REQUIRED, type SignUpResult } from "@/lib/authErrors";
import {
  normalizeAccountNumber,
  type AnonAuthResult,
  type AnonSessionPayload,
  type AnonTier,
} from "@/lib/anon-accounts";
import { uploadMedia } from "@/lib/media/uploadMedia";
import { getLastChannelId, setLastChannelId } from "@/lib/server-last-channel";
import { getCached, setCache } from "@/lib/app-cache";
import { refreshOwnBadges } from "@/lib/badge-store";
import { parseMentions, parseMentionTokens, parseRoleMentionTokens, roleMentionSlug, normalizeMessageContent, displayName } from "@/lib/utils";
import {
  AWAY_AFTER_MS,
  flattenPresenceListening,
  flattenPresenceState,
  PRESENCE_CHANNEL,
  presenceRank,
  type ListeningMap,
  type PresenceMap,
  type PresencePayload,
} from "@/lib/presence";
import {
  fetchDesktopSpotify,
  fetchLastfmNowPlaying,
  fetchSpotifyNowPlaying,
  readLastfmUsername,
  readsDesktopSpotify,
  type Listening,
} from "@/lib/music-presence";
import {
  appendLiveMessage,
  fallbackAuthor,
  legacyAttachment,
  matchesOptimisticRow,
  mergeFetchedRows,
  type MessageContext,
  type MessageReaction,
  type MessageSendOptions,
} from "@/lib/messages";
import {
  MESSAGE_PAGE_SIZE,
  capHistoryRows,
  loadReactionsForMessages,
  mergeReactions,
  paginateDescendingRows,
  replaceReactionsForContext,
  trimToLatestWindow,
} from "@/lib/message-pagination";
import { apiFetch } from "@/lib/api";
import { checkMentionSend } from "@/lib/mention-guard";
import {
  MAX_ATTACHMENTS,
  attachmentKind,
  legacyColumns,
  uploadAttachments,
  type StoredAttachment,
} from "@/lib/message-attachments";
import { useSubscription } from "@/hooks/useSubscription";
import type { SubscriptionPlan } from "@/lib/subscription";
import { askTether, fetchTetherInfo, mentionsTether, type TetherSurface } from "@/lib/tether-client";
import { clearAppBadge, setAppBadge } from "@/lib/app-badge";
import { fetchProfilesByIds } from "@/lib/fetch-profiles";
import { publishProfilePatch } from "@/lib/profile-store";
import { flattenPresenceActivity, type Activity, type ActivityMap } from "@/lib/activity";
import type {
  AppNotification,
  Channel,
  ChannelCategory,
  ChannelEffects,
  DbFriendship,
  DmMessage,
  DmThread,
  Friendship,
  GroupChat,
  GroupChatWithMembers,
  GroupMessage,
  Message,
  Note,
  Profile,
  Server,
  ServerBan,
  ServerFolder,
  ServerListState,
  ServerMember,
  ServerPermissionKey,
  ServerRole,
  ServerTimeout,
  UserStatus,
  ViewMode,
  VoicePresence,
  ChannelType,
  PinnedMessage,
  PinnedSourceType,
} from "@/lib/supabase/types";
import { friendlyMessage } from "@/lib/friendly-errors";

export interface AddAccountPrefill {
  email?: string | null;
  notice?: string | null;
}

interface AppContextValue {
  ready: boolean;

  hydrated: boolean;
  configured: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  tetherProfile: Profile | null;
  officialProfile: Profile | null;
  subscriptionPlan: SubscriptionPlan;
  servers: Server[];
  categories: ChannelCategory[];
  channels: Channel[];
  members: (ServerMember & { profile: Profile })[];
  serverRoles: ServerRole[];
  messages: (Message & { author: Profile })[];
  dmThreads: (DmThread & { friend: Profile })[];
  dmMessages: (DmMessage & { author: Profile })[];
  notes: Note[];
  groupChats: GroupChatWithMembers[];
  groupMessages: (GroupMessage & { author?: Profile | null })[];
  messagesLoading: boolean;
  dmLoading: boolean;
  groupLoading: boolean;
  membersLoading: boolean;
  membersHasMore: boolean;
  loadMoreMembers: () => Promise<void>;
  loadAllMembers: () => Promise<void>;
  friendships: Friendship[];
  friends: Profile[];
  pendingIncoming: Friendship[];
  pendingOutgoing: Friendship[];
  notifications: AppNotification[];
  voicePresence: (VoicePresence & { profile: Profile })[];
  viewMode: ViewMode;
  activeServerId: string | null;
  activeChannelId: string | null;
  activeDmThreadId: string | null;
  activeGroupChatId: string | null;
  activeChannel: Channel | null;
  activeServer: Server | null;
  micMuted: boolean;
  deafened: boolean;
  setMicMuted: (v: boolean) => void;
  setDeafened: (v: boolean) => void;
  signIn: (email: string, password: string, turnstileToken?: string | null) => Promise<string | null>;
  signUp: (email: string, password: string, username: string, referralCode?: string | null, turnstileToken?: string | null, birthdate?: string | null) => Promise<SignUpResult>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  requestAccountDeletion: () => Promise<{ ok?: boolean; error?: string; instant?: boolean; cancel_until?: string; purge_at?: string }>;
  cancelAccountDeletion: () => Promise<{ ok?: boolean; error?: string }>;
  mfaRequired: boolean;
  refreshMfaStatus: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  savedSessions: SavedSession[];
  switchAccount: (account: SavedSession) => Promise<string | null>;
  removeSavedAccount: (userId: string) => void;
  registerAnonymousAccount: (tier: AnonTier, turnstileToken?: string | null) => Promise<AnonAuthResult>;
  adoptAnonymousSession: (session: AnonSessionPayload) => Promise<string | null>;
  loginAnonymousAccount: (accountNumber: string, turnstileToken?: string | null) => Promise<AnonAuthResult>;
  exportAnonymousData: (accountNumber: string, turnstileToken?: string | null) => Promise<AnonAuthResult>;
  purgeAnonymousAccount: (accountNumber: string, turnstileToken?: string | null) => Promise<AnonAuthResult>;

  addingAccount: boolean;
  /** Open the add-account sheet; `prefill` names the account to sign back in to. */
  beginAddAccount: (prefill?: AddAccountPrefill) => void;
  cancelAddAccount: () => void;
  addAccountPrefill: AddAccountPrefill | null;
  updateProfile: (patch: Partial<Profile>) => Promise<string | null>;
  setViewHome: () => void;
  setViewDiscover: () => void;
  setViewNotes: () => Promise<void>;
  selectServer: (serverId: string) => Promise<void>;
  selectChannel: (channelId: string) => void;
  /** Starts loading a channel the pointer is on, so the click paints at once. */
  prefetchChannel: (channelId: string) => void;
  /** The same for a DM. */
  prefetchDm: (threadId: string) => void;
  selectDmThread: (threadId: string) => Promise<void>;
  selectGroupChat: (groupId: string) => Promise<void>;
  refreshGroupChats: () => Promise<void>;
  createGroupChat: (name: string, memberIds: string[]) => Promise<string | null>;
  leaveGroupChat: (groupId: string) => Promise<string | null>;
  inviteToGroup: (groupId: string, memberIds: string[]) => Promise<string | null>;
  renameGroupChat: (groupId: string, name: string) => Promise<string | null>;
  /** Set (a picked image) or clear (null) a group chat's picture. */
  setGroupChatIcon: (groupId: string, file: File | null) => Promise<string | null>;
  deleteGroupMessage: (messageId: string) => Promise<void>;
  groupCallCounts: Map<string, number>;
  /** Opens (or starts) a DM. Returns an error message, or null on success. */
  openDmWithFriend: (friendId: string) => Promise<string | null>;
  /** Incoming message requests: DMs from people you share a space with, not yet accepted. */
  messageRequests: { threadId: string; friend: Profile; unreadCount: number; sortAt: string; preview: string | null }[];
  /** True when the thread is a message request you received and haven't accepted. */
  isIncomingRequest: (threadId: string | null | undefined) => boolean;
  /** True when the thread is a request you sent that hasn't been answered yet. */
  isOutgoingRequest: (threadId: string | null | undefined) => boolean;
  respondMessageRequest: (threadId: string, action: "accept" | "ignore") => Promise<string | null>;
  sendInviteToFriend: (friendId: string, inviteUrl: string, serverName: string) => Promise<string | null>;
  sendFriendRequest: (username: string) => Promise<string | null>;
  respondFriendRequest: (id: string, accept: boolean) => Promise<void>;
  removeFriend: (friendId: string) => Promise<void>;
  blockUser: (userId: string) => Promise<string | null>;
  unblockUser: (userId: string) => Promise<string | null>;
  blockedUserIds: Set<string>;
  isBlocked: (userId: string) => boolean;
  isBlockedEitherWay: (userId: string) => boolean;
  createServer: (data: { name: string; iconUrl?: string; bannerUrl?: string; description?: string; template?: import("@/lib/discord-template").DisbandTemplate }) => Promise<string | null>;
  updateServer: (serverId: string, patch: Partial<Server>) => Promise<string | null>;
  deleteServer: (serverId: string) => Promise<string | null>;
  leaveServer: (serverId: string) => Promise<string | null>;
  joinServerByInvite: (code: string) => Promise<string | null>;
  joinServerById: (serverId: string) => Promise<string | null>;
  kickMember: (userId: string) => Promise<string | null>;
  transferOwnership: (userId: string) => Promise<string | null>;
  banMember: (userId: string, reason?: string) => Promise<string | null>;
  unbanMember: (userId: string) => Promise<string | null>;
  timeoutMember: (userId: string, seconds: number, reason?: string) => Promise<string | null>;
  removeMemberTimeout: (userId: string) => Promise<string | null>;
  removeGroupMember: (groupId: string, userId: string) => Promise<string | null>;
  loadMutuals: (userId: string) => Promise<{ serverIds: string[]; friendIds: string[] }>;
  serverTimeouts: ServerTimeout[];
  /** Bumped when the active space's members, roles or channel permissions change. */
  rosterVersion: number;
  serverBans: ServerBan[];
  serverFolders: ServerFolder[];
  serverListState: ServerListState[];
  loadServerOrganization: () => Promise<void>;
  createFolder: (name: string, color: string) => Promise<string | null>;
  renameFolder: (folderId: string, name: string) => Promise<string | null>;
  setFolderColor: (folderId: string, color: string) => Promise<string | null>;
  deleteFolder: (folderId: string) => Promise<string | null>;
  reorderFolders: (orderedIds: string[]) => Promise<string | null>;
  setServerSlot: (serverId: string, position: number, folderId: string | null) => Promise<string | null>;
  reorderServers: (slots: { server_id: string; position: number; folder_id: string | null }[]) => Promise<string | null>;
  createRole: (data: { name: string; color: string; permissions?: ServerRole["permissions"] }) => Promise<string | null>;
  setMemberRoles: (userId: string, roleIds: string[]) => Promise<string | null>;
  /** Replace only the caller's self-assignable roles. */
  setSelfRoles: (roleIds: string[]) => Promise<string | null>;
  /** Highest role position the signed-in member holds in the active space. */
  myTopRolePosition: number;
  /** Whether the signed-in member is strictly above a target member in the space's role hierarchy. */
  canModerateMember: (targetUserId: string) => boolean;
  getMemberColor: (member: ServerMember) => string | null;
  /** The member's highest role that has an icon (Catalyst Level 2 role icons). */
  getMemberIconRole: (member: ServerMember) => ServerRole | null;
  /** "stage" makes a voice channel that is a stage. */
  createChannel: (data: { name: string; type?: ChannelType | "stage" | "announcement"; categoryId?: string | null }) => Promise<string | null>;
  renameChannel: (channelId: string, name: string) => Promise<string | null>;
  setChannelReadOnly: (channelId: string, readOnly: boolean) => Promise<string | null>;
  deleteChannel: (channelId: string) => Promise<string | null>;
  createCategory: (name: string) => Promise<string | null>;
  renameCategory: (categoryId: string, name: string) => Promise<string | null>;
  deleteCategory: (categoryId: string) => Promise<string | null>;
  moveChannel: (channelId: string, categoryId: string | null, index: number) => Promise<string | null>;
  moveCategory: (categoryId: string, index: number) => Promise<string | null>;
  deleteRole: (roleId: string) => Promise<string | null>;
  moveRole: (roleId: string, position: number) => Promise<string | null>;
  sendChannelMessage: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  sendDmMessage: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  /** Opens the DM with someone, then sends to it. */
  messageFriend: (friendId: string, content: string) => Promise<string | null>;
  sendGroupMessage: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  editChannelMessage: (messageId: string, content: string) => Promise<string | null>;
  editDmMessage: (messageId: string, content: string) => Promise<string | null>;
  editGroupMessage: (messageId: string, content: string) => Promise<string | null>;
  toggleReaction: (context: MessageContext, messageId: string, emoji: string) => Promise<void>;
  messageReactions: MessageReaction[];
  deleteMessage: (messageId: string) => Promise<void>;
  deleteDmMessage: (messageId: string) => Promise<void>;
  sendNote: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  editNote: (noteId: string, content: string) => Promise<string | null>;
  deleteNote: (noteId: string) => Promise<void>;
  toggleNotePinned: (noteId: string) => Promise<void>;
  pinnedBySource: Record<string, PinnedMessage[]>;
  loadPinnedMessages: (sourceType: PinnedSourceType, sourceId: string) => Promise<void>;
  pinMessage: (
    sourceType: PinnedSourceType,
    sourceId: string,
    message: { id: string; author_id: string | null; content: string },
  ) => Promise<void>;
  unpinMessage: (sourceType: PinnedSourceType, sourceId: string, messageId: string) => Promise<void>;
  markNotificationsRead: () => Promise<void>;

  catalystCounts: Record<string, number>;

  myCatalysts: MyCatalyst[];
  refreshCatalysts: (serverIds: string[], uid: string) => Promise<void>;
  /** Move one of your Catalysts to another space; returns an error message or null. */
  transferCatalyst: (catalystId: string, toServerId: string) => Promise<string | null>;

  allocateCatalyst: (serverId: string) => Promise<string | null>;

  withdrawCatalyst: (serverId: string) => Promise<string | null>;

  customEmojiMap: Record<string, string>;

  markNotificationsSeen: () => Promise<void>;

  markNotificationRead: (id: string) => Promise<void>;

  routeToNotification: (link: string | null, at?: string | null) => Promise<boolean>;
  /** Shows a channel, switching space first if it is in another one. False if it is gone. */
  openChannelById: (channelId: string) => Promise<boolean>;
  loadVoicePresence: (channelId: string) => Promise<void>;
  voiceJoinedChannelId: string | null;
  setVoiceJoinedChannelId: (channelId: string | null) => void;
  setCallPhase: (phase: "idle" | "outgoing" | "incoming" | "active") => void;
  setMaxMessageChars: (n: number) => void;
  setMaxBioLength: (n: number) => void;
  dmUnreads: { threadId: string; friend: Profile; count: number }[];
  dmListEntries: {
    key: string;
    friend: Profile;
    threadId: string | null;
    unreadCount: number;
    sortAt: string;
  }[];
  serverUnreadIds: string[];
  getDmUnreadCount: (threadId: string) => number;
  clearDmUnread: (threadId: string) => void;
  closeDmThread: (friendId: string) => void;
  unhideDmFriend: (friendId: string) => void;
  channelUnreadMap: Map<string, number>;
  /** Read every channel in a space and clear its mentions, on every device. */
  markServerRead: (serverId: string) => Promise<void>;
  getChannelUnreadCount: (channelId: string) => number;
  getChannelMentionCount: (channelId: string) => number;
  serverMentionCounts: Map<string, number>;
  getServerMentionCount: (serverId: string) => number;
  groupUnreadMap: Map<string, number>;
  getGroupUnreadCount: (groupId: string) => number;
  clearGroupUnread: (groupId: string) => void;
  presenceMap: PresenceMap;
  /** Live "now listening" per user, from presence. See `listeningFor`. */
  listeningMap: ListeningMap;
  /** Live game activity by user id (see src/lib/activity.ts). */
  activityMap: ActivityMap;
  /** Publish (or clear) your own game activity. Used by the desktop app. */
  setGameActivity: (activity: Activity | null) => void;
  channelHasMore: boolean;
  dmHasMore: boolean;
  groupHasMore: boolean;
  notesHasMore: boolean;
  loadMoreChannelMessages: () => Promise<void>;
  loadChannelContextWindow: (targetMessageId: string) => Promise<boolean>;
  loadDmContextWindow: (targetMessageId: string) => Promise<boolean>;
  loadGroupContextWindow: (targetMessageId: string) => Promise<boolean>;
  loadMoreDmMessages: () => Promise<void>;
  loadMoreGroupMessages: () => Promise<void>;
  loadMoreNotes: () => Promise<void>;
  platformBan: { banned: boolean; reason?: string; vpnBlocked?: boolean } | null;
  restrictions: string[];
  refreshRestrictions: () => Promise<void>;
  refreshPlatformAccess: () => Promise<void>;
  serverPermissions: Record<ServerPermissionKey, boolean>;
  hasServerPermission: (permission: ServerPermissionKey) => boolean;
  channelEffects: Record<string, ChannelEffects>;
  updateRole: (
    roleId: string,
    patch: Partial<Pick<ServerRole, "name" | "color" | "icon" | "permissions" | "gradient_to" | "gradient_animated" | "self_assignable">>,
  ) => Promise<string | null>;
  platformBanUser: (opts: { username?: string; userId?: string; password: string; reason?: string }) => Promise<string | null>;
  platformUnbanUser: (opts: { userId: string; password: string }) => Promise<string | null>;
}

const AppContext = createContext<AppContextValue | null>(null);

/** One of your own Catalysts. The later fields arrive with migration 0181. */
export interface MyCatalyst {
  id?: string;
  server_id: string;
  created_at: string;
  placed_at?: string;
  expires_at?: string | null;
  source?: string;
}

function uploadErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return friendlyMessage(err.message);
  return "Upload failed. Check your connection and try again.";
}

const UNREAD_SNAPSHOT_PREFIX = "disband:unread:";
const CLOSED_DMS_PREFIX = "disband:closed-dms:";
const BOOT_SNAPSHOT_PREFIX = "disband:boot:";
const BOOT_SNAPSHOT_VERSION = 1;
// A week-old shell is still a better first paint than a spinner; anything
// older is dropped so a long-unused account starts clean.
const BOOT_SNAPSHOT_MAX_AGE = 7 * 24 * 3600_000;

// Member pages are offset-based (`(page - 1) * size`), so every page of a walk
// must use the same size. Kept well under PostgREST's 1,000-row cap because
// each row embeds a full profile: 500 rows is ~600 KB, and that fetch runs
// beside the channel open rather than blocking it.
const MEMBER_PAGE_SIZE = 500;

// Spaces and channels you have been in stay in memory, as Discord keeps
// them: going back paints at once from the snapshot and refreshes behind it.
const SPACE_CACHE_LIMIT = 12;
const CHANNEL_CACHE_LIMIT = 40;
const CHANNEL_SNAPSHOT_ROWS = 100;
/** A hover-prefetched channel is used as is for this long, then fetched again. */
const CHANNEL_PREFETCH_FRESH_MS = 20_000;

interface SpaceSnapshot {
  categories: ChannelCategory[];
  channels: Channel[];
  members: (ServerMember & { profile: Profile })[];
  membersHasMore: boolean;
  roles: ServerRole[];
  permissions: Record<ServerPermissionKey, boolean> | null;
  channelEffects: Record<string, ChannelEffects>;
  timeouts: ServerTimeout[];
  bans: ServerBan[];
}

interface ChannelSnapshot {
  messages: (Message & { author: Profile })[];
  hasMore: boolean;
  reactions: MessageReaction[];
}

/** A DM as last seen, so going back to it paints at once (see dmSnapshotsRef). */
interface DmSnapshot {
  messages: (DmMessage & { author: Profile })[];
  hasMore: boolean;
  reactions: MessageReaction[];
}

/** Insert as most recent, dropping the least recently used past `limit`. */
function rememberRecent<V>(map: Map<string, V>, key: string, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function readClosedDms(uid: string): string[] {
  try {
    const raw = window.localStorage.getItem(CLOSED_DMS_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

interface UnreadSnapshot {
  dm: {
    threadId: string;
    friendId: string;
    displayName: string;
    username: string;
    avatarUrl: string | null;
    count: number;
    latestAt: string;
  }[];
  group: { id: string; count: number }[];
  notifications: AppNotification[];
}

function readUnreadSnapshot(uid: string): UnreadSnapshot | null {
  try {
    const raw = window.localStorage.getItem(UNREAD_SNAPSHOT_PREFIX + uid);
    if (!raw) return null;
    return JSON.parse(raw) as UnreadSnapshot;
  } catch {
    return null;
  }
}

/**
 * The last-known shell for an account: spaces, DMs, friends, groups and the
 * notification list. A reload paints from this at once and refreshes behind
 * it, instead of holding the loading screen through every round trip to the
 * database.
 */
interface BootSnapshot {
  v: number;
  savedAt: number;
  profile: Profile | null;
  servers: Server[];
  serverFolders: ServerFolder[];
  serverListState: ServerListState[];
  dmThreads: (DmThread & { friend: Profile })[];
  dmThreadActivity: Record<string, string>;
  friendships: Friendship[];
  groupChats: GroupChatWithMembers[];
  notifications: AppNotification[];
}

type BootState = Omit<BootSnapshot, "v" | "savedAt">;

function readBootSnapshot(uid: string): BootState | null {
  try {
    const raw = window.localStorage.getItem(BOOT_SNAPSHOT_PREFIX + uid);
    if (!raw) return null;
    const snap = JSON.parse(raw) as BootSnapshot;
    if (snap?.v !== BOOT_SNAPSHOT_VERSION || !(Date.now() - snap.savedAt < BOOT_SNAPSHOT_MAX_AGE)) return null;
    // Your own profile sits on one side of every friendship, so it is stored
    // once and put back here.
    const me = snap.profile ?? undefined;
    return {
      ...snap,
      friendships: snap.friendships.map((f) => ({
        ...f,
        requester: f.requester ?? (f.requester_id === uid ? me : undefined),
        addressee: f.addressee ?? (f.addressee_id === uid ? me : undefined),
      })),
    };
  } catch {
    return null;
  }
}

function writeBootSnapshot(uid: string, state: BootState) {
  try {
    const snap: BootSnapshot = {
      ...state,
      v: BOOT_SNAPSHOT_VERSION,
      savedAt: Date.now(),
      friendships: state.friendships.map((f) => ({
        ...f,
        requester: f.requester_id === uid ? undefined : f.requester,
        addressee: f.addressee_id === uid ? undefined : f.addressee,
      })),
    };
    window.localStorage.setItem(BOOT_SNAPSHOT_PREFIX + uid, JSON.stringify(snap));
  } catch {
    // Storage full or blocked: the next load waits for the network instead.
    try { window.localStorage.removeItem(BOOT_SNAPSHOT_PREFIX + uid); } catch { /* ignore */ }
  }
}

/** Per-conversation activity, keeping whichever timestamp is newer. */
function mergeLatestActivity(prev: Record<string, string>, incoming: Record<string, string>): Record<string, string> {
  let next: Record<string, string> | null = null;
  for (const [key, at] of Object.entries(incoming)) {
    const current = prev[key];
    if (current && Date.parse(current) >= Date.parse(at)) continue;
    next ??= { ...prev };
    next[key] = at;
  }
  return next ?? prev;
}

/** DM and group unread counts. Started early so they run beside the shell load. */
function fetchUnreadCounts() {
  const supabase = getSupabaseClient();
  return Promise.all([supabase.rpc("get_dm_unread"), supabase.rpc("get_group_unread")]);
}

/** Startup timing in the console: always in development, in production with `localStorage["disband:startup-timing"] = "1"`. */
function logStartupTiming(line: string) {
  try {
    if (process.env.NODE_ENV === "production" && window.localStorage.getItem("disband:startup-timing") !== "1") return;
  } catch {
    return;
  }
  console.info(`[startup] ${line}`);
}

/**
 * The global presence channel being removed, if any. A new one can't be made
 * until it is gone: `supabase.channel(topic)` would hand back the old one.
 */
let presenceTeardown: Promise<unknown> = Promise.resolve();
/** Presence channels we've finished with, so one handed back by mistake is never reused. */
const retiredPresenceChannels = new WeakSet<RealtimeChannel>();

export function AppProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [ready, setReady] = useState(false);

  const [hydrated, setHydrated] = useState(false);

  const [dataLoaded, setDataLoaded] = useState(false);
  const imagesWarmedRef = useRef(false);
  const bootTimingRef = useRef<{ startedAt?: number; shownAt?: number; freshAt?: number; fromSnapshot?: boolean; logged?: boolean }>({});
  // One line once the app is on screen and its data is fresh. Times are from
  // when the page started loading, so they include downloading the app.
  const reportBootTiming = () => {
    const t = bootTimingRef.current;
    if (t.logged || t.shownAt === undefined || t.freshAt === undefined || t.startedAt === undefined) return;
    t.logged = true;
    logStartupTiming(
      `app shown at ${Math.round(t.shownAt)}ms (${t.fromSnapshot ? "from the saved shell" : "after loading data"}), ` +
      `data fresh at ${Math.round(t.freshAt)}ms; the data load took ${Math.round(t.freshAt - t.startedAt)}ms`,
    );
  };
  const [session, setSessionState] = useState<Session | null>(null);
  /*
   Only swap the session when it is a different one: a new access token or
   another account. Auth events can repeat the same session over and over
   (one account's browser re-announced it several times a second for hours),
   and each fresh copy re-ran every effect keyed on the session, so the app
   re-fetched its restrictions, platform access and conversations on a loop
   until requests started failing ("Failed to fetch") and the UI flickered.
  */
  const setSession = useCallback((next: Session | null) => {
    setSessionState((prev) =>
      prev && next && prev.access_token === next.access_token && prev.user?.id === next.user?.id ? prev : next,
    );
  }, []);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>(() => getSavedSessions());
  const [profile, setProfile] = useState<Profile | null>(null);
  // Do Not Disturb is what you chose (preferred_status). The live status can
  // read "offline" or "idle" for a moment while the app reconnects or goes
  // idle, and reading that let pings and sounds through while you were on DND.
  useEffect(() => {
    const chosen = (profile as { preferred_status?: UserStatus | null } | null)?.preferred_status;
    setCurrentUserStatus(chosen === "dnd" || profile?.status === "dnd" ? "dnd" : profile?.status ?? chosen);
  }, [profile]);
  const [tetherProfile, setTetherProfile] = useState<Profile | null>(null);
  const [officialProfile, setOfficialProfile] = useState<Profile | null>(null);
  const [servers, setServers] = useState<Server[]>([]);

  const [catalystCounts, setCatalystCounts] = useState<Record<string, number>>({});
  const [myCatalysts, setMyCatalysts] = useState<MyCatalyst[]>([]);
  const [categories, setCategories] = useState<ChannelCategory[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [members, setMembers] = useState<(ServerMember & { profile: Profile })[]>([]);
  const [serverRoles, setServerRoles] = useState<ServerRole[]>([]);
  const [messages, setMessages] = useState<(Message & { author: Profile })[]>([]);
  const [dmThreads, setDmThreads] = useState<(DmThread & { friend: Profile })[]>([]);
  const [dmMessages, setDmMessages] = useState<(DmMessage & { author: Profile })[]>([]);
  const [groupChats, setGroupChats] = useState<GroupChatWithMembers[]>([]);
  const [groupCallCounts, setGroupCallCounts] = useState<Map<string, number>>(new Map());
  const [groupMessages, setGroupMessages] = useState<(GroupMessage & { author?: Profile | null })[]>([]);
  const [channelHasMore, setChannelHasMore] = useState(false);
  const [dmHasMore, setDmHasMore] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [notesHasMore, setNotesHasMore] = useState(false);
  const [groupHasMore, setGroupHasMore] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [dmLoading, setDmLoading] = useState(false);
  const [groupLoading, setGroupLoading] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersHasMore, setMembersHasMore] = useState(false);
  // DM rows the user explicitly closed (by friend id). Persisted per user;
  // a new incoming message or opening the DM again brings the row back.
  const [closedDmFriendIds, setClosedDmFriendIds] = useState<string[]>([]);
  const [platformBan, setPlatformBan] = useState<{ banned: boolean; reason?: string; vpnBlocked?: boolean } | null>(null);
  const [restrictions, setRestrictions] = useState<string[]>([]);
  const [serverPermissions, setServerPermissions] = useState<Record<ServerPermissionKey, boolean>>({
    administrator: false,
    kick: false,
    ban: false,
    manage_roles: false,
    manage_server: false,
    manage_channels: false,
    manage_messages: false,
    manage_emojis: false,
    manage_webhooks: false,
    mention_everyone: false,
    send_messages: false,
    add_reactions: false,
    attach_files: false,
    timeout_members: false,
    pin_messages: false,
    view_audit_log: false,
    create_invites: false,
  });
  const [channelEffects, setChannelEffects] = useState<Record<string, ChannelEffects>>({});
  const [serverTimeouts, setServerTimeouts] = useState<ServerTimeout[]>([]);
  const [serverBans, setServerBans] = useState<ServerBan[]>([]);
  const [serverFolders, setServerFolders] = useState<ServerFolder[]>([]);
  const [serverListState, setServerListState] = useState<ServerListState[]>([]);
  const [messageReactions, setMessageReactions] = useState<MessageReaction[]>([]);
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [customEmojiMap, setCustomEmojiMap] = useState<Record<string, string>>({});
  const [voicePresence, setVoicePresence] = useState<(VoicePresence & { profile: Profile })[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>("home");
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [rosterVersion, setRosterVersion] = useState(0);
  const [activeDmThreadId, setActiveDmThreadId] = useState<string | null>(null);
  const [pinnedBySource, setPinnedBySource] = useState<Record<string, PinnedMessage[]>>({});
  const [activeGroupChatId, setActiveGroupChatId] = useState<string | null>(null);
  // The conversation on screen right now. A send whose upload finishes after
  // the person switched to another chat must not drop its message into that
  // chat's list (bug report: photos appeared in the wrong DM).
  const onScreenRef = useRef({ channel: activeChannelId, dm: activeDmThreadId, group: activeGroupChatId });
  onScreenRef.current = { channel: activeChannelId, dm: activeDmThreadId, group: activeGroupChatId };
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  // Discord's click on mute and deafen. Not for the first few seconds, when
  // saved state is restored rather than toggled by anyone.
  const muteSoundRef = useRef({ micMuted: false, deafened: false, since: Date.now() });
  useEffect(() => {
    const prev = muteSoundRef.current;
    muteSoundRef.current = { ...prev, micMuted, deafened };
    if (Date.now() - prev.since < 3000) return;
    if (prev.deafened !== deafened) playDeafenToggle(deafened);
    else if (prev.micMuted !== micMuted) playMuteToggle(micMuted);
  }, [micMuted, deafened]);
  const [voiceJoinedChannelId, setVoiceJoinedChannelId] = useState<string | null>(null);
  const [callPhase, setCallPhase] = useState<"idle" | "outgoing" | "incoming" | "active">("idle");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [dmUnreadMap, setDmUnreadMap] = useState<
    Map<string, { friend: Profile; count: number; latestAt: string }>
  >(new Map());
  const [dmThreadActivity, setDmThreadActivity] = useState<Record<string, string>>({});
  const [serverIndicators, setServerIndicators] = useState<Set<string>>(new Set());
  const [channelUnreadMap, setChannelUnreadMap] = useState<Map<string, number>>(new Map());

  const [channelMentionMap, setChannelMentionMap] = useState<Map<string, number>>(new Map());
  const [serverMentionCounts, setServerMentionCounts] = useState<Map<string, number>>(new Map());
  const [groupUnreadMap, setGroupUnreadMap] = useState<Map<string, number>>(new Map());
  const [presenceMap, setPresenceMap] = useState<PresenceMap>(new Map());
  // Bots never join the presence channel; they're online while they run
  // (migration 0246). The running ones are folded into presenceMap so the
  // member list, its Online section and every status dot agree.
  const [onlineBots, setOnlineBots] = useState<string[]>([]);
  const [listeningMap, setListeningMap] = useState<ListeningMap>(new Map());
  const [activityMap, setActivityMap] = useState<ActivityMap>(new Map());
  const activityRef = useRef<Activity | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const activeDmRef = useRef<string | null>(null);
  const activeChannelRef = useRef<string | null>(null);
  const activeServerRef = useRef<string | null>(null);
  const activeGroupRef = useRef<string | null>(null);

  const dmOpenTokenRef = useRef(0);
  const channelsRef = useRef<Channel[]>([]);
  const serversRef = useRef<Server[]>([]);
  const dmThreadsRef = useRef<(DmThread & { friend: Profile })[]>([]);
  const groupChatsRef = useRef<GroupChatWithMembers[]>([]);
  const viewModeRef = useRef<ViewMode>("home");
  const profileRef = useRef<Profile | null>(null);
  const preferredStatusRef = useRef<UserStatus>("online");
  // The status this app last wrote, and when. Picking Idle then Online quickly
  // sent two updates; the database's echo of the first arrived after the
  // second and put Idle back (bug reports: the status "flips back").
  const lastStatusWriteRef = useRef<{ status: UserStatus; at: number } | null>(null);
  const maxMessageCharsRef = useRef(2000);
  const maxBioLengthRef = useRef(190);
  const presenceChannelRef = useRef<RealtimeChannel | null>(null);
  const mentionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Author rows for live messages, shared by the per-conversation feed and the
  // always-on notification feed so a message is looked up once even when both
  // subscriptions receive it.
  const liveAuthorCacheRef = useRef<Map<string, { profile: Profile; at: number }>>(new Map());
  const liveAuthorInflightRef = useRef<Map<string, Promise<Profile | undefined>>>(new Map());
  // Newest rendered row per conversation. The fast catch-up poll reads these
  // instead of closing over state, so every message does not tear down and
  // restart its timer.
  const messagesRef = useRef(messages);
  const dmMessagesRef = useRef(dmMessages);
  const groupMessagesRef = useRef(groupMessages);
  // Set when the open conversation's realtime channel reports an error. The
  // safety-net poll then runs at 100 ms until it reconnects.
  const liveFeedDownRef = useRef(false);
  // Mirrors the runner's latest Spotify poll so presence re-tracks (status
  // changes, channel resubscribes) carry the current track without needing
  // the poll loop to be re-run.
  const listeningRef = useRef<Listening | null>(null);
  const lastActivityRef = useRef<number>(typeof window !== "undefined" ? Date.now() : 0);
  const autoAwayRef = useRef(false);
  const inCallRef = useRef(false);
  const signingOutRef = useRef(false);
  // Member-list paging: opening a space loads only the first 1,000-row page
  // of members (roles and profiles embedded); the rest streams in when the
  // list is scrolled to its end. Five more pages is ~6 MB of JSON on a big
  // space — that must never sit between a click and the channel rail.
  const memberPageRef = useRef(1);
  const membersHasMoreRef = useRef(false);
  const loadingMoreMembersRef = useRef(false);
  const memberFetchBlockedUntilRef = useRef(0);
  const fullMembersRef = useRef<(ServerMember & { profile: Profile })[]>([]);
  const memberRoleIdsRef = useRef<Map<string, string[]>>(new Map());
  const assignableRoleIdsRef = useRef<Set<string>>(new Set());
  const serverDetailsCacheRef = useRef<{ categories: ChannelCategory[]; channels: Channel[]; roles: ServerRole[] } | null>(null);
  const spaceSnapshotsRef = useRef<Map<string, SpaceSnapshot>>(new Map());
  const channelSnapshotsRef = useRef<Map<string, ChannelSnapshot>>(new Map());
  const dmSnapshotsRef = useRef<Map<string, DmSnapshot>>(new Map());
  const dmPrefetchedAtRef = useRef(new Map<string, number>());
  // Secret DMs: after a leave, drop the cached copy so the messages are gone here too.
  useEffect(() => {
    const onLeft = (e: Event) => {
      const id = (e as CustomEvent<{ threadId?: string }>).detail?.threadId;
      if (!id) return;
      dmSnapshotsRef.current.delete(id);
      dmPrefetchedAtRef.current.delete(id);
    };
    window.addEventListener("disband:secret-dm-left", onLeft);
    return () => window.removeEventListener("disband:secret-dm-left", onLeft);
  }, []);
  const channelPrefetchRef = useRef(new Map<string, { at: number; run: Promise<{ data: unknown[] } | null> }>());
  // Which space the permission flags in state belong to; they linger from the
  // previous space until the new space's answer lands.
  const permissionsServerRef = useRef<string | null>(null);
  // A conversation switch can trigger the same load twice (the direct call in
  // the select handler and the chat effect); share the first in-flight fetch
  // instead of paying for the same request twice.
  const inflightChannelLoadsRef = useRef(new Map<string, Promise<void>>());
  const inflightDmLoadsRef = useRef(new Map<string, Promise<void>>());
  const inflightGroupLoadsRef = useRef(new Map<string, Promise<void>>());
  sessionRef.current = session;
  profileRef.current = profile;
  syncUserSettings(profile);

  // Voice & Video settings follow the account between web and desktop.
  useEffect(() => {
    startVoiceSettingsSync();
  }, []);

  // Pre-warm TURN/STUN credentials so the first call doesn't pay the
  // /api/turn round trip. Cached 30 min; fire-and-forget.
  useEffect(() => {
    void fetchIceServers();
  }, []);

  const rememberSession = useCallback((s: Session | null | undefined, p?: Profile | null) => {
    persistSavedSession(s, p);
    // Persist the refresh token alongside the saved-account entry so the
    // account stays switchable across restarts (see switch-refresh-tokens).
    if (s?.user?.id && s.refresh_token) saveSwitchRefreshToken(s.user.id, s.refresh_token);
    setSavedSessions(getSavedSessions());
  }, []);

  const removeSavedAccount = useCallback((userId: string) => {
    dropSavedSession(userId);
    clearSavedRefreshToken(userId);
    setSavedSessions(getSavedSessions());
  }, []);

  const [addingAccount, setAddingAccount] = useState(false);
  const [addAccountPrefill, setAddAccountPrefill] = useState<AddAccountPrefill | null>(null);
  const beginAddAccount = useCallback((prefill?: AddAccountPrefill) => {
    setAddAccountPrefill(prefill ?? null);
    setAddingAccount(true);
  }, []);
  const cancelAddAccount = useCallback(() => {
    setAddingAccount(false);
    setAddAccountPrefill(null);
  }, []);

  useEffect(() => {
    if (session && profile) rememberSession(session, profile);
  }, [session, profile, rememberSession]);

  useEffect(() => {
    setAddingAccount(false);
  }, [session?.user?.id]);

  // Private Broadcast channels authorize the websocket with the current
  // access token. supabase-js only forwards SIGNED_IN/TOKEN_REFRESHED events;
  // a session restored from storage emits INITIAL_SESSION, so set it here as
  // well or a restored tab cannot join a private channel.
  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseClient();
    void supabase.realtime.setAuth(session?.access_token ?? null);
  }, [configured, session?.access_token]);
  channelsRef.current = channels;
  serversRef.current = servers;
  dmThreadsRef.current = dmThreads;
  groupChatsRef.current = groupChats;
  useEffect(() => { activeDmRef.current = activeDmThreadId; }, [activeDmThreadId]);
  useEffect(() => { activeChannelRef.current = activeChannelId; }, [activeChannelId]);
  useEffect(() => { activeServerRef.current = activeServerId; }, [activeServerId]);
  useEffect(() => { activeGroupRef.current = activeGroupChatId; }, [activeGroupChatId]);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);

  useEffect(() => {
    setNotificationFocusState({
      viewMode,
      activeServerId,
      activeChannelId,
      activeDmThreadId,
      activeGroupChatId,
      voiceJoinedChannelId,
      callPhase,
    });
  }, [
    viewMode,
    activeServerId,
    activeChannelId,
    activeDmThreadId,
    activeGroupChatId,
    voiceJoinedChannelId,
    callPhase,
  ]);

  const user = session?.user ?? null;
  const userId = user?.id ?? null;

  // The authoritative plan source (subscriptions table). Tether is Aero-gated;
  // we mirror it here so sending can decide to fire the ask without burning a
  // server call for non-Aero users. The route stays authoritative regardless.
  const { plan: subscriptionPlan } = useSubscription(userId ?? undefined);

  const activeServer = servers.find((s) => s.id === activeServerId) ?? null;
  const activeChannel = channels.find((c) => c.id === activeChannelId) ?? null;

  const friends = useMemo(() => {
    if (!userId) return [] as Profile[];
    const seen = new Set<string>();
    const list: Profile[] = [];
    for (const f of friendships) {
      if (f.status !== "accepted") continue;
      const p = f.requester_id === userId ? f.addressee : f.requester;
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
      }
    }
    return list;
  }, [friendships, userId]);

  const pendingIncoming = useMemo(
    () => friendships.filter((f) => f.status === "pending" && f.addressee_id === userId),
    [friendships, userId],
  );
  const pendingOutgoing = useMemo(
    () => friendships.filter((f) => f.status === "pending" && f.requester_id === userId),
    [friendships, userId],
  );

  const blockedUserIds = useMemo(() => {
    if (!userId) return new Set<string>();
    return new Set(
      friendships
        .filter((f) => f.status === "blocked" && f.requester_id === userId)
        .map((f) => f.addressee_id),
    );
  }, [friendships, userId]);

  const blockRelatedIds = useMemo(() => {
    if (!userId) return new Set<string>();
    const ids = new Set<string>();
    for (const f of friendships) {
      if (f.status !== "blocked") continue;
      if (f.requester_id === userId) ids.add(f.addressee_id);
      if (f.addressee_id === userId) ids.add(f.requester_id);
    }
    return ids;
  }, [friendships, userId]);

  const isBlocked = useCallback((id: string) => blockedUserIds.has(id), [blockedUserIds]);
  const isBlockedEitherWay = useCallback((id: string) => blockRelatedIds.has(id), [blockRelatedIds]);

  // Message requests (migration 0193): a non-friend's thread stays out of the
  // DM list until you reply, accept or become friends. Ignored ones are
  // hidden entirely.
  const incomingRequestIds = useMemo(() => {
    const ids = new Set<string>();
    if (!userId) return ids;
    for (const t of dmThreads) {
      if (t.requested_by && t.requested_by !== userId && !t.accepted_at) ids.add(t.id);
    }
    return ids;
  }, [dmThreads, userId]);

  // Requests have their own count in the Message Requests row, so they never
  // light up the DM badges.
  const dmUnreads = useMemo((): { threadId: string; friend: Profile; count: number }[] => {
    return [...dmUnreadMap.entries()]
      .filter(([threadId, entry]) => entry.count > 0 && !incomingRequestIds.has(threadId))
      .sort((a, b) => b[1].latestAt.localeCompare(a[1].latestAt))
      .map(([threadId, entry]) => ({
        threadId,
        friend: entry.friend,
        count: entry.count,
      }));
  }, [dmUnreadMap, incomingRequestIds]);

  const getDmUnreadCount = useCallback(
    (threadId: string) => dmUnreadMap.get(threadId)?.count ?? 0,
    [dmUnreadMap],
  );

  const sortedDmThreads = useMemo(() => {
    return [...dmThreads]
      .filter((t) => !blockRelatedIds.has(t.friend.id))
      .sort((a, b) => {
        const ta = dmThreadActivity[a.id] ?? a.created_at;
        const tb = dmThreadActivity[b.id] ?? b.created_at;
        return tb.localeCompare(ta);
      });
  }, [dmThreads, dmThreadActivity, blockRelatedIds]);

  const messageRequests = useMemo(() => {
    return sortedDmThreads
      .filter((t) => incomingRequestIds.has(t.id) && !t.request_ignored_at)
      .map((t) => ({
        threadId: t.id,
        friend: t.friend,
        unreadCount: dmUnreadMap.get(t.id)?.count ?? 0,
        sortAt: dmThreadActivity[t.id] ?? t.created_at,
        preview: (t as DmThread & { last_message_preview?: string | null }).last_message_preview ?? null,
      }));
  }, [sortedDmThreads, incomingRequestIds, dmUnreadMap, dmThreadActivity]);

  const isIncomingRequest = useCallback(
    (threadId: string | null | undefined) => !!threadId && incomingRequestIds.has(threadId),
    [incomingRequestIds],
  );

  const isOutgoingRequest = useCallback(
    (threadId: string | null | undefined) => {
      if (!threadId || !userId) return false;
      const t = dmThreads.find((x) => x.id === threadId);
      return !!t && t.requested_by === userId && !t.accepted_at;
    },
    [dmThreads, userId],
  );

  const dmListEntries = useMemo(() => {
    const threadByFriend = new Map(sortedDmThreads.map((t) => [t.friend.id, t]));
    const entries: {
      key: string;
      friend: Profile;
      threadId: string | null;
      unreadCount: number;
      sortAt: string;
    }[] = [];

    for (const thread of sortedDmThreads) {
      if (closedDmFriendIds.includes(thread.friend.id)) continue;
      if (incomingRequestIds.has(thread.id)) continue;
      entries.push({
        key: thread.id,
        friend: thread.friend,
        threadId: thread.id,
        unreadCount: dmUnreadMap.get(thread.id)?.count ?? 0,
        sortAt: dmThreadActivity[thread.id] ?? thread.created_at,
      });
    }

    for (const friend of friends) {
      if (threadByFriend.has(friend.id)) continue;
      if (closedDmFriendIds.includes(friend.id)) continue;
      entries.push({
        key: `friend-${friend.id}`,
        friend,
        threadId: null,
        unreadCount: 0,
        sortAt: dmThreadActivity[`friend:${friend.id}`] ?? friend.created_at,
      });
    }

    // Order by actual conversation activity, not by when the friendship was
    // created: a freshly added (or re-added) friend with no messages must not
    // jump above threads you have actually talked in. Unread DMs stay pinned
    // to the top until they are read.
    return entries.sort((a, b) => {
      const aUnread = a.unreadCount > 0 ? 1 : 0;
      const bUnread = b.unreadCount > 0 ? 1 : 0;
      if (aUnread !== bUnread) return bUnread - aUnread;
      const aThread = a.threadId ? 1 : 0;
      const bThread = b.threadId ? 1 : 0;
      if (aThread !== bThread) return bThread - aThread;
      return b.sortAt.localeCompare(a.sortAt);
    });
  }, [sortedDmThreads, friends, dmUnreadMap, dmThreadActivity, closedDmFriendIds, incomingRequestIds]);

  const serverUnreadIds = useMemo(() => {
    const ids = new Set(serverIndicators);
    for (const [serverId, count] of serverMentionCounts) {
      if (count > 0) ids.add(serverId);
    }
    return [...ids];
  }, [serverIndicators, serverMentionCounts]);

  const clearServerIndicator = useCallback((serverId: string) => {
    setServerIndicators((prev) => {
      if (!prev.has(serverId)) return prev;
      const next = new Set(prev);
      next.delete(serverId);
      return next;
    });
  }, []);

  // Channel unread from the server (0229), so messages sent while this app
  // was closed show, and a channel read on another device clears here.
  // Live inserts still light channels up instantly in between.
  useEffect(() => {
    if (!user?.id) return;
    const supabase = getSupabaseClient();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      const { data, error } = await supabase.rpc("my_channel_unreads");
      if (cancelled || error || !Array.isArray(data)) return;
      const rows = data as { channel_id: string; server_id: string }[];
      const active = viewModeRef.current === "space" ? activeChannelRef.current : null;
      const unread = rows.filter((r) => r.channel_id !== active);
      setChannelUnreadMap((prev) => {
        const next = new Map<string, number>();
        for (const r of unread) next.set(r.channel_id, Math.max(prev.get(r.channel_id) ?? 0, 1));
        return next;
      });
      setServerIndicators(new Set(unread.map((r) => r.server_id)));
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 300);
    };
    void load();
    const sub = supabase
      .channel(`channel-reads:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channel_reads", filter: `user_id=eq.${user.id}` },
        schedule,
      )
      .subscribe();
    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(sub);
    };
  }, [user?.id]);

  // This person's per-space notification settings, for the desktop
  // notifications below. Refreshed when the settings dialog saves.
  const spaceNotifyRef = useRef<Map<string, { level: string; muted_until: string | null }>>(new Map());
  useEffect(() => {
    if (!user?.id) {
      spaceNotifyRef.current = new Map();
      return;
    }
    let cancelled = false;
    const load = async () => {
      const { data } = await getSupabaseClient()
        .from("server_notification_settings")
        .select("server_id, level, muted_until");
      if (cancelled || !data) return;
      spaceNotifyRef.current = new Map(
        (data as { server_id: string; level: string; muted_until: string | null }[]).map((r) => [
          r.server_id,
          { level: r.level, muted_until: r.muted_until },
        ]),
      );
    };
    void load();
    const onChange = () => void load();
    window.addEventListener("disband:space-notify-changed", onChange);
    return () => {
      cancelled = true;
      window.removeEventListener("disband:space-notify-changed", onChange);
    };
  }, [user?.id]);

  /**
   * Mentions in a DM or group are inbox rows linked `dm:<id>` or
   * `/group/<id>`. Unlike channels (mark_channel_mentions_read), opening the
   * conversation never marked them read, so they sat unread in the inbox on
   * every device. `always` is for opening the conversation; the per-message
   * calls only write when an unread one is actually loaded here.
   */
  const notificationsRef = useRef<AppNotification[]>([]);
  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);
  const markConversationMentionsRead = useCallback((links: string[], always: boolean) => {
    const uid = sessionRef.current?.user?.id;
    if (!uid) return;
    const wanted = new Set(links);
    const isMatch = (n: AppNotification) => !n.read && n.type === "mention" && !!n.link && wanted.has(n.link);
    const hasLocal = notificationsRef.current.some(isMatch);
    if (hasLocal) {
      setNotifications((prev) => prev.map((n) => (isMatch(n) ? { ...n, read: true } : n)));
    }
    if (!always && !hasLocal) return;
    void getSupabaseClient()
      .from("notifications")
      .update({ read: true })
      .eq("user_id", uid)
      .eq("type", "mention")
      .eq("read", false)
      .in("link", links)
      .then(({ error }) => {
        if (error) console.error("marking conversation mentions read failed", error.message);
      });
  }, []);

  const markDmReadNow = useCallback(async (threadId: string, opened = false) => {
    markConversationMentionsRead([`dm:${threadId}`], opened);
    const { error } = await getSupabaseClient().rpc("mark_dm_read", { p_thread_id: threadId });
    if (error) console.error("mark_dm_read failed", error.message);
  }, [markConversationMentionsRead]);

  const markGroupReadNow = useCallback(async (groupId: string, opened = false) => {
    markConversationMentionsRead([`/group/${groupId}`, `group:${groupId}`], opened);
    // PostgREST builders are lazy: a bare `void rpc(...)` never sends a request.
    const { error } = await getSupabaseClient().rpc("mark_group_read", { p_group_id: groupId });
    if (error) console.error("mark_group_read failed", error.message);
  }, [markConversationMentionsRead]);

  const clearDmUnread = useCallback((threadId: string) => {
    setDmUnreadMap((prev) => {
      if (!prev.has(threadId)) return prev;
      const next = new Map(prev);
      next.delete(threadId);
      return next;
    });
  }, []);

  const persistClosedDms = useCallback((uid: string, ids: string[]) => {
    try {
      window.localStorage.setItem(CLOSED_DMS_PREFIX + uid, JSON.stringify(ids));
    } catch {
      // Storage unavailable: the in-memory set still applies this session.
    }
  }, []);

  const closeDmThread = useCallback((friendId: string) => {
    const uid = sessionRef.current?.user?.id ?? userId;
    setClosedDmFriendIds((prev) => {
      if (prev.includes(friendId)) return prev;
      const next = [...prev, friendId];
      if (uid) persistClosedDms(uid, next);
      return next;
    });
  }, [userId, persistClosedDms]);

  const unhideDmFriend = useCallback((friendId: string) => {
    const uid = sessionRef.current?.user?.id ?? userId;
    setClosedDmFriendIds((prev) => {
      if (!prev.includes(friendId)) return prev;
      const next = prev.filter((id) => id !== friendId);
      if (uid) persistClosedDms(uid, next);
      return next;
    });
  }, [userId, persistClosedDms]);

  // Load the closed-DM set whenever the account changes.
  useEffect(() => {
    if (!userId || typeof window === "undefined") {
      if (!userId) setClosedDmFriendIds([]);
      return;
    }
    setClosedDmFriendIds(readClosedDms(userId));
  }, [userId]);

  const getGroupUnreadCount = useCallback(
    (groupId: string) => groupUnreadMap.get(groupId) ?? 0,
    [groupUnreadMap],
  );

  const clearGroupUnread = useCallback((groupId: string) => {
    setGroupUnreadMap((prev) => {
      if (!prev.has(groupId)) return prev;
      const next = new Map(prev);
      next.delete(groupId);
      return next;
    });
  }, []);

  // Last-known attention state, persisted per user so a refresh paints DM /
  // group badges and the notification list instantly — before the network
  // round-trips finish. The server counts overwrite it moments later, and
  // clearing a badge updates the snapshot too, so a read badge never comes
  // back from the dead.
  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    try {
      const snapshot: UnreadSnapshot = {
        dm: [...dmUnreadMap.entries()].map(([threadId, entry]) => ({
          threadId,
          friendId: entry.friend.id,
          displayName: entry.friend.display_name ?? entry.friend.username ?? "",
          username: entry.friend.username ?? "",
          avatarUrl: entry.friend.avatar_url ?? null,
          count: entry.count,
          latestAt: entry.latestAt,
        })),
        group: [...groupUnreadMap.entries()].map(([id, count]) => ({ id, count })),
        notifications: notifications.slice(0, 30),
      };
      window.localStorage.setItem(UNREAD_SNAPSHOT_PREFIX + userId, JSON.stringify(snapshot));
    } catch {
      // Storage full or unavailable: the server re-seed covers it.
    }
  }, [userId, dmUnreadMap, groupUnreadMap, notifications]);

  const seedUnread = useCallback(async (
    uid: string,
    threads?: (DmThread & { friend: Profile })[],
    prefetched?: ReturnType<typeof fetchUnreadCounts>,
  ) => {
    // Prefer the freshly loaded list when the caller has it: state (and the
    // synced ref) only update on the next render, so reading them here right
    // after a reload sees the pre-reload list and drops every badge.
    const list = threads ?? dmThreadsRef.current;
    const threadByFriend = new Map(list.map((t) => [t.friend.id, t]));

    const [{ data: dm }, { data: grp }] = await (prefetched ?? fetchUnreadCounts());

    if (sessionRef.current?.user.id !== uid) return;
    setDmUnreadMap((prev) => {
      const next = new Map<string, { friend: Profile; count: number; latestAt: string }>();
      for (const row of dm ?? []) {
        if (row.unread_count <= 0) continue;
        const existing = prev.get(row.thread_id);
        const friend =
          existing?.friend ??
          list.find((x) => x.id === row.thread_id)?.friend ??
          threadByFriend.get(row.thread_id)?.friend;
        if (!friend) continue;
        next.set(row.thread_id, {
          friend,
          count: row.unread_count,
          latestAt: row.last_read_at ?? existing?.latestAt ?? new Date().toISOString(),
        });
      }
      return next;
    });

    setGroupUnreadMap((prev) => {
      const next = new Map<string, number>();
      for (const row of grp ?? []) {
        if (row.unread_count > 0 && !(viewModeRef.current === "group" && activeGroupRef.current === row.group_id && document.visibilityState === "visible")) next.set(row.group_id, row.unread_count);
      }
      return next;
    });
  }, []);

  const refreshMentionUnread = useCallback(async () => {
    if (!userId) return;
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc("get_channel_mention_unread");
    if (error || sessionRef.current?.user.id !== userId) return;

    const activeChannel =
      viewModeRef.current === "space" && document.visibilityState === "visible"
        ? activeChannelRef.current
        : null;
    const channelCounts = new Map<string, number>();
    const serverCounts = new Map<string, number>();
    const acknowledged = new Set<string>();

    for (const row of data ?? []) {
      const count = Number(row.mention_count ?? 0);
      if (count <= 0) continue;
      // If the mention is in the channel currently on screen, the user has
      // already seen it. Clear the durable notification instead of painting a
      // badge for a message sitting in front of them.
      if (activeChannel && row.channel_id === activeChannel) {
        acknowledged.add(row.channel_id);
        continue;
      }
      channelCounts.set(row.channel_id, count);
      serverCounts.set(row.server_id, (serverCounts.get(row.server_id) ?? 0) + count);
    }

    setChannelMentionMap(channelCounts);
    setServerMentionCounts(serverCounts);

    if (acknowledged.size === 0) return;
    await Promise.all(
      [...acknowledged].map((channelId) =>
        supabase.rpc("mark_channel_mentions_read", { p_channel_id: channelId }),
      ),
    );
    setNotifications((prev) =>
      prev.map((n) => {
        if (n.read || n.type !== "mention" || !n.link?.startsWith("channel:")) return n;
        return acknowledged.has(n.link.slice("channel:".length)) ? { ...n, read: true } : n;
      }),
    );
  }, [userId]);

  const markServerRead = useCallback(async (serverId: string) => {
    // Clear here at once; the server call clears every other device.
    const inServer = new Set(channelsRef.current.filter((c) => c.server_id === serverId).map((c) => c.id));
    setChannelUnreadMap((prev) => {
      const next = new Map(prev);
      for (const id of prev.keys()) if (inServer.has(id)) next.delete(id);
      return next;
    });
    setChannelMentionMap((prev) => {
      const next = new Map(prev);
      for (const id of prev.keys()) if (inServer.has(id)) next.delete(id);
      return next;
    });
    setServerMentionCounts((prev) => {
      if (!prev.has(serverId)) return prev;
      const next = new Map(prev);
      next.delete(serverId);
      return next;
    });
    clearServerIndicator(serverId);
    const { error } = await getSupabaseClient().rpc("mark_server_read", { p_server_id: serverId });
    if (error) console.error("mark_server_read failed", error.message);
    await refreshMentionUnread();
  }, [clearServerIndicator, refreshMentionUnread]);

  const markChannelMentionsRead = useCallback(async (channelId: string) => {
    setChannelMentionMap((prev) => {
      if (!prev.has(channelId)) return prev;
      const next = new Map(prev);
      next.delete(channelId);
      return next;
    });
    setNotifications((prev) =>
      prev.map((n) =>
        !n.read && n.type === "mention" && n.link === `channel:${channelId}`
          ? { ...n, read: true }
          : n,
      ),
    );
    if (!userId) return;
    const { error } = await getSupabaseClient().rpc("mark_channel_mentions_read", {
      p_channel_id: channelId,
    });
    if (!error) await refreshMentionUnread();
  }, [userId, refreshMentionUnread]);

  const scheduleMentionRefresh = useCallback(() => {
    if (mentionRefreshTimerRef.current) return;
    mentionRefreshTimerRef.current = setTimeout(() => {
      mentionRefreshTimerRef.current = null;
      void refreshMentionUnread();
    }, 200);
  }, [refreshMentionUnread]);

  useEffect(() => () => {
    if (mentionRefreshTimerRef.current) {
      clearTimeout(mentionRefreshTimerRef.current);
      mentionRefreshTimerRef.current = null;
    }
  }, []);

  const patchProfileInState = useCallback((updated: Profile) => {
    // Lists outside this state (the windowed member list, an open profile
    // card) keep their own copies; let them merge the change too.
    publishProfilePatch(updated);
    setProfile((prev) => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
    setDmThreads((prev) =>
      prev.map((t) => (t.friend.id === updated.id ? { ...t, friend: { ...t.friend, ...updated } } : t)),
    );
    setGroupChats((prev) =>
      prev.map((g) => ({
        ...g,
        members: (g.members ?? []).map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
      })),
    );
    setMembers((prev) =>
      prev.map((m) => (m.user_id === updated.id ? { ...m, profile: { ...m.profile, ...updated } } : m)),
    );
    setMessages((prev) =>
      prev.map((m) => (m.author_id === updated.id ? { ...m, author: { ...m.author, ...updated } } : m)),
    );
    setDmMessages((prev) =>
      prev.map((m) => (m.author_id === updated.id ? { ...m, author: { ...m.author, ...updated } } : m)),
    );
    setGroupMessages((prev) =>
      prev.map((m) => (m.author_id === updated.id ? { ...m, author: { ...m.author, ...updated } } : m)),
    );
    setFriendships((prev) =>
      prev.map((f) => ({
        ...f,
        requester: f.requester?.id === updated.id ? { ...f.requester, ...updated } : f.requester,
        addressee: f.addressee?.id === updated.id ? { ...f.addressee, ...updated } : f.addressee,
      })),
    );
    setVoicePresence((prev) =>
      prev.map((p) => (p.user_id === updated.id ? { ...p, profile: { ...p.profile, ...updated } } : p)),
    );
    setDmUnreadMap((prev) => {
      const next = new Map(prev);
      for (const [tid, entry] of next) {
        if (entry.friend.id === updated.id) {
          next.set(tid, { ...entry, friend: { ...entry.friend, ...updated } });
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    liveAuthorCacheRef.current.clear();
    liveAuthorInflightRef.current.clear();
  }, [userId]);

  const resolveLiveAuthor = useCallback((authorId: string): Promise<Profile | undefined> => {
    const self = profileRef.current;
    if (!authorId || authorId === userId) return Promise.resolve(self ?? undefined);

    const cached = liveAuthorCacheRef.current.get(authorId);
    if (cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.profile);

    const inflight = liveAuthorInflightRef.current.get(authorId);
    if (inflight) return inflight;

    const run = (async () => {
      const { data } = await getSupabaseClient()
        .from("profiles")
        .select("*")
        .eq("id", authorId)
        .maybeSingle();
      const profile = (data as Profile | null) ?? undefined;
      if (profile) {
        if (liveAuthorCacheRef.current.size > 250) liveAuthorCacheRef.current.clear();
        liveAuthorCacheRef.current.set(authorId, { profile, at: Date.now() });
      }
      return profile;
    })().finally(() => {
      liveAuthorInflightRef.current.delete(authorId);
    });
    liveAuthorInflightRef.current.set(authorId, run);
    return run;
  }, [userId]);

  const setLocalPresence = useCallback((status: UserStatus) => {
    if (!userId) return;
    setPresenceMap((prev) => {
      if (prev.get(userId) === status) return prev;
      const next = new Map(prev);
      next.set(userId, status);
      return next;
    });
  }, [userId]);

  const setLiveStatus = useCallback(async (status: UserStatus) => {
    if (!userId) return;
    const current = profileRef.current;
    if (current) {
      patchProfileInState({ ...current, status, updated_at: new Date().toISOString() });
    }
    setLocalPresence(status);
    lastStatusWriteRef.current = { status, at: Date.now() };
    await getSupabaseClient().from("profiles").update({ status }).eq("id", userId);
    const payload: PresencePayload = { userId, status, listening: listeningRef.current, activity: activityRef.current };
    void presenceChannelRef.current?.track(payload).then();
  }, [userId, patchProfileInState, setLocalPresence]);

  const trackPresence = useCallback(async (status: UserStatus) => {
    if (!userId) return;
    setLocalPresence(status);
    const payload: PresencePayload = { userId, status, listening: listeningRef.current, activity: activityRef.current };
    void presenceChannelRef.current?.track(payload).then();
  }, [userId, setLocalPresence]);

  const markActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    if (autoAwayRef.current) {
      autoAwayRef.current = false;
      const current = profileRef.current;
      const preferred = preferredStatusRef.current;
      if (current && current.status === "idle" && preferred === "online") {
        void setLiveStatus("online");
      }
    }
  }, [setLiveStatus]);

  useEffect(() => {
    inCallRef.current = !!voiceJoinedChannelId || callPhase !== "idle";
  }, [voiceJoinedChannelId, callPhase]);

  useEffect(() => {
    if (!userId || !configured) return;
    const check = () => {
      if (inCallRef.current) return;
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs < AWAY_AFTER_MS) return;
      const current = profileRef.current;
      if (!current || current.status !== "online") return;
      if (preferredStatusRef.current !== "online") return;
      autoAwayRef.current = true;
      void setLiveStatus("idle");
    };
    const id = window.setInterval(check, 30_000);
    const onActivity = () => markActivity();
    window.addEventListener("mousedown", onActivity);
    window.addEventListener("keydown", onActivity);
    window.addEventListener("touchstart", onActivity);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("mousedown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("touchstart", onActivity);
    };
  }, [userId, configured, setLiveStatus, markActivity]);

  useEffect(() => {
    if (!userId || !configured || !profile) return;
    const supabase = getSupabaseClient();
    /*
     Presence (rewritten 6 Nov 2026). Everyone sees everyone through one global
     channel, so these rules stop one bad moment from becoming a loop that makes
     the whole roster flicker:

     - A channel that errors or times out is rejoined by the realtime client
       itself, which reports SUBSCRIBED again. We leave it alone. The 5 Nov
       version tore it down and built a new one instead. Removing a channel
       that was already closed fired its CLOSED callback, which scheduled the
       next rebuild, and every join reset the backoff. So one hiccup became a
       leave and rejoin every 2-3 seconds, forever: everyone else saw that
       person blink offline, and the extra presence traffic tripped Realtime's
       presence rate limit, which pushed more people into the loop.
     - Only a channel the server closed (the presence rate limit does that) is
       replaced, after the old one is gone, with backoff that only resets once
       a join has held for a minute.
     - Our own row always shows what we publish: a fresh presence snapshot
       doesn't contain us until our track lands.
     - Someone who drops out of presence keeps their last status for a few
       seconds, so a reconnect isn't an offline blink for everyone watching.
    */
    const GRACE_MS = 8_000;
    // Our own presence key, so our own entry can be told apart from our other
    // sessions (phone, another tab) in the snapshot.
    const ownKey = `${userId}:${Math.random().toString(36).slice(2, 10)}`;
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let retryTimer: number | undefined;
    let healthyTimer: number | undefined;
    let graceTimer: number | undefined;
    let attempt = 0;
    let stuckChecks = 0;

    let snapshot: Record<string, PresencePayload[]> = {};
    let shownStatus: PresenceMap = new Map();
    let shownListening: ListeningMap = new Map();
    let shownActivity: ActivityMap = new Map();
    const goneSince = new Map<string, number>();

    const currentPayload = (): PresencePayload => {
      const preferred = profileRef.current?.preferred_status ?? "online";
      const live = profileRef.current?.status ?? "online";
      const effective = live === "offline" && preferred !== "offline" ? preferred : live;
      return { userId, status: effective, listening: listeningRef.current, activity: activityRef.current };
    };

    const render = () => {
      if (disposed) return;
      const status = flattenPresenceState(snapshot);
      const listening = flattenPresenceListening(snapshot);
      const activity = flattenPresenceActivity(snapshot);
      const now = Date.now();

      // People who just dropped out keep their last state for a moment.
      for (const id of status.keys()) goneSince.delete(id);
      let nextExpiry = Infinity;
      for (const [id, last] of shownStatus) {
        if (id === userId || status.has(id)) continue;
        const since = goneSince.get(id) ?? now;
        if (now - since >= GRACE_MS) {
          goneSince.delete(id);
          continue;
        }
        goneSince.set(id, since);
        nextExpiry = Math.min(nextExpiry, since + GRACE_MS);
        status.set(id, last);
        if (shownListening.has(id)) listening.set(id, shownListening.get(id) ?? null);
        if (shownActivity.has(id)) activity.set(id, shownActivity.get(id) ?? null);
      }

      // Ourselves: what this session publishes, merged with our other sessions.
      const own = currentPayload();
      let selfStatus = own.status;
      let selfListening = own.listening ?? null;
      let selfActivity = own.activity ?? null;
      for (const [key, metas] of Object.entries(snapshot)) {
        if (key === ownKey) continue;
        for (const meta of metas ?? []) {
          if (meta?.userId !== userId) continue;
          // Do Not Disturb and Offline are choices, and ours is the current
          // one: a phone, another tab or a page just reloaded can still be
          // saying "dnd", which used to undo going back online here.
          const theirs = meta.status === "dnd" || meta.status === "offline" ? selfStatus : meta.status ?? "online";
          if (presenceRank(theirs) > presenceRank(selfStatus) && selfStatus !== "offline") selfStatus = theirs;
          if (!selfListening && meta.listening) selfListening = meta.listening;
          if (!selfActivity && meta.activity) selfActivity = meta.activity;
        }
      }
      status.set(userId, selfStatus);
      listening.set(userId, selfListening);
      activity.set(userId, selfActivity);

      shownStatus = status;
      shownListening = listening;
      shownActivity = activity;
      setPresenceMap(status);
      setListeningMap(listening);
      setActivityMap(activity);

      if (graceTimer !== undefined) window.clearTimeout(graceTimer);
      graceTimer = nextExpiry === Infinity
        ? undefined
        : window.setTimeout(() => {
          graceTimer = undefined;
          render();
        }, Math.max(100, nextExpiry - now));
    };

    const markUnhealthy = (ch: RealtimeChannel) => {
      if (healthyTimer !== undefined) window.clearTimeout(healthyTimer);
      healthyTimer = undefined;
      if (presenceChannelRef.current === ch) presenceChannelRef.current = null;
    };

    const scheduleRejoin = () => {
      if (disposed || retryTimer !== undefined) return;
      const delay = Math.min(60_000, 3_000 * 2 ** attempt) + Math.random() * 2_000;
      attempt = Math.min(attempt + 1, 6);
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void join();
      }, delay);
    };

    const join = async () => {
      if (disposed) return;
      const old = channel;
      channel = null;
      if (old) {
        retiredPresenceChannels.add(old);
        markUnhealthy(old);
        presenceTeardown = supabase.removeChannel(old).catch(() => {});
      }
      // `supabase.channel(topic)` hands back any listed channel with the same
      // topic, so a channel still on its way out (ours, or the previous run's
      // after a remount) has to be gone before a new one is made.
      await presenceTeardown;
      if (disposed || channel) return;
      const ch = supabase.channel(PRESENCE_CHANNEL, { config: { presence: { key: ownKey } } });
      if (retiredPresenceChannels.has(ch)) {
        // Its removal didn't go through; try again, then come back.
        presenceTeardown = supabase.removeChannel(ch).catch(() => {});
        scheduleRejoin();
        return;
      }
      channel = ch;
      stuckChecks = 0;
      ch.on("presence", { event: "sync" }, () => {
        if (disposed || channel !== ch) return;
        snapshot = ch.presenceState() as Record<string, PresencePayload[]>;
        render();
      });
      ch.subscribe((status) => {
        if (disposed || channel !== ch) return;
        if (status === "SUBSCRIBED") {
          presenceChannelRef.current = ch;
          const payload = currentPayload();
          // Paint our own row now rather than on the next sync.
          setLocalPresence(payload.status);
          void ch.track(payload).then();
          if (healthyTimer !== undefined) window.clearTimeout(healthyTimer);
          healthyTimer = window.setTimeout(() => {
            healthyTimer = undefined;
            attempt = 0;
          }, 60_000);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          // The realtime client rejoins this channel itself.
          markUnhealthy(ch);
        } else if (status === "CLOSED") {
          // Closed by the server, not by us (we stop listening before we
          // remove a channel). It's gone from the client's list already.
          markUnhealthy(ch);
          retiredPresenceChannels.add(ch);
          channel = null;
          scheduleRejoin();
        }
      });
    };

    void join();

    // Watchdog, once a minute: rejoin if we have no channel, start over if a
    // visible tab has been unable to join for three checks in a row, and track
    // again if we're joined but missing from what everyone else sees.
    const watchdog = window.setInterval(() => {
      if (disposed) return;
      const ch = channel;
      if (!ch) {
        scheduleRejoin();
        return;
      }
      if (presenceChannelRef.current !== ch) {
        if (document.visibilityState !== "visible") return;
        stuckChecks += 1;
        if (stuckChecks >= 3 && retryTimer === undefined) void join();
        return;
      }
      stuckChecks = 0;
      const mine = (ch.presenceState() as Record<string, PresencePayload[]>)[ownKey];
      if (!mine?.length) void ch.track(currentPayload()).then();
    }, 60_000);

    return () => {
      disposed = true;
      window.clearInterval(watchdog);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (healthyTimer !== undefined) window.clearTimeout(healthyTimer);
      if (graceTimer !== undefined) window.clearTimeout(graceTimer);
      const ch = channel;
      channel = null;
      if (ch) {
        retiredPresenceChannels.add(ch);
        if (presenceChannelRef.current === ch) presenceChannelRef.current = null;
        presenceTeardown = supabase.removeChannel(ch).catch(() => {});
      }
    };
  }, [userId, configured, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Game activity from the desktop app (detected games and Rich Presence).
  // Mirrored onto presence, which is what everyone online reads, and onto the
  // profile row for people who load it later; the row's expiry covers a
  // crash. Only real changes and the once-a-minute renewal are written.
  const lastActivityWriteRef = useRef(0);
  const setGameActivity = useCallback((activity: Activity | null) => {
    if (!userId) return;
    const prev = activityRef.current;
    // Nothing playing, still nothing playing: no presence or database write.
    if (!prev && !activity) return;
    activityRef.current = activity;
    // Presence carries this to everyone online, and every update counts
    // towards Realtime's presence rate limit. The desktop app re-publishes the
    // same game every minute (to renew the row below) and a game's Rich
    // Presence can repeat itself, so only a real change goes out.
    if (JSON.stringify(prev ?? null) !== JSON.stringify(activity ?? null)) {
      setActivityMap((map) => {
        const next = new Map(map);
        next.set(userId, activity);
        return next;
      });
      const status = profileRef.current?.status ?? "online";
      void presenceChannelRef.current?.track({ userId, status, listening: listeningRef.current, activity } satisfies PresencePayload).then();
    }
    const changed = (prev?.name ?? null) !== (activity?.name ?? null)
      || prev?.details !== activity?.details || prev?.state !== activity?.state;
    if (!changed && Date.now() - lastActivityWriteRef.current < 55_000) return;
    lastActivityWriteRef.current = Date.now();
    getSupabaseClient()
      .from("profiles")
      .update({ activity, activity_updated_at: new Date().toISOString() })
      .eq("id", userId)
      .then(() => {}, () => {});
  }, [userId]);

  // Music presence: while a Spotify connection exists, poll what's playing
  // and mirror it onto presence (live, seen by everyone online) and the
  // profile row (persisted, seen when we're offline). Polling is fast while
  // the window is visible so a track change or restart appears immediately;
  // it backs off while hidden. Only meaningful changes are published.
  useEffect(() => {
    if (!userId || !configured) return;
    let alive = true;
    let inFlight = false;
    let lastKey: string | null = null;
    let lastPublished: Listening | null = null;
    let timer: number | null = null;
    // Nothing linked: the server said so. Polling every few seconds to hear
    // "not connected" again was most of this endpoint's traffic, so check
    // rarely until something is linked (a connection made in another app
    // still shows up within a few minutes, or on the next reload).
    let disconnected = false;
    let lastServerAt = 0;
    // Spotify won't share this account's music: no point asking every time.
    let spotifyLimitedUntil = 0;
    let lastTickAt = 0;
    let lastPublishedAt = 0;
    const supabase = getSupabaseClient();

    const publish = (listening: Listening | null) => {
      listeningRef.current = listening;
      const status = profileRef.current?.status ?? "online";
      void presenceChannelRef.current?.track({ userId, status, listening, activity: activityRef.current } satisfies PresencePayload).then();
      setListeningMap((prev) => {
        const next = new Map(prev);
        next.set(userId, listening);
        return next;
      });
      const current = profileRef.current;
      if (current) patchProfileInState({ ...current, listening, updated_at: new Date().toISOString() });
      // supabase-js query builders are lazy: the request only leaves when the
      // builder is awaited or then()'d. A bare `void` call is a silent no-op.
      supabase
        .from("profiles")
        .update({ listening })
        .eq("id", userId)
        .then(
          () => {},
          () => {},
        );
    };

    const trackKey = (listening: Listening | null) => listening
      ? `${listening.source}|${listening.track}|${listening.artists}|${listening.album ?? ""}`
      : "idle";

    const tick = async () => {
      if (!alive || inFlight) return;
      inFlight = true;
      lastTickAt = Date.now();
      try {
        const lastfmUser = readLastfmUsername(userId);
        let next: Listening | null = null;
        let spotifyConnected = false;
        let failed = false;
        // Desktop: the Spotify app on this computer, asked directly. Needs no
        // connection and isn't subject to the Web API's account limit, so
        // when it has a track the server isn't asked at all.
        const local = await fetchDesktopSpotify();
        if (!alive) return;
        if (local) next = local;
        // With nothing linked the server is asked only every few minutes,
        // even though desktop ticks keep running for the local check.
        const askServer = !next
          && Date.now() >= spotifyLimitedUntil
          && (!disconnected || Date.now() - lastServerAt >= 300_000);
        try {
          // The server owns the tokens, so this also sees a connection made in
          // the web app while the desktop app was closed, and vice versa.
          if (askServer) {
            lastServerAt = Date.now();
            const res = await fetchSpotifyNowPlaying();
            if (!alive) return;
            if (res.limited) spotifyLimitedUntil = Date.now() + 600_000;
            spotifyConnected = res.connected && !res.limited;
            next = res.listening;
          }
        } catch {
          failed = true;
        }
        if (!next && !spotifyConnected && !lastfmUser) {
          // The server said this account has no connection (and there is no
          // Last.fm fallback). A provider error, on the other hand, keeps the
          // last known track until the next tick.
          if (failed) return;
          disconnected = true;
          if (lastKey !== "disconnected") {
            lastKey = "disconnected";
            lastPublished = null;
            if (listeningRef.current) publish(null);
          }
          return;
        }
        if (spotifyConnected || lastfmUser) disconnected = false;
        if (!next && lastfmUser) {
          try {
            next = await fetchLastfmNowPlaying(lastfmUser);
          } catch {
            failed = true;
          }
        }
        if (!alive) return;
        // A provider error is not proof of silence: keep the last known state
        // and let the next tick decide.
        if (!next && failed) return;
        const key = trackKey(next);
        // Last.fm has no start time, so each poll stamps "now". Keep the first
        // stamp while the same track is playing: otherwise every poll looked
        // like a restart, was written to the database every two seconds, and
        // the elapsed time kept jumping back to zero.
        // The same goes for a desktop track whose player gave no position.
        if (next && (next.source === "lastfm" || next.duration_ms == null) && lastPublished && key === trackKey(lastPublished)) {
          next = { ...next, started_at: lastPublished.started_at };
        }
        // A restart/seek of the same song keeps the track fields identical but
        // moves started_at. Compare against the last *published* value, not
        // the previous poll (which naturally drifts by a second or two), so a
        // real seek/restart is published but polling jitter is ignored.
        const drift = next && lastPublished && key === trackKey(lastPublished)
          ? Math.abs(Date.parse(next.started_at) - Date.parse(lastPublished.started_at))
          : 0;
        // Every so often say it again even when nothing changed: another
        // device (the phone) may have cleared or replaced it in the meantime.
        const stale = next !== null && Date.now() - lastPublishedAt > 60_000;
        const changed = key !== lastKey || drift > 2_000 || stale;
        if (changed) {
          lastPublishedAt = Date.now();
          lastKey = key;
          lastPublished = next;
          // seen_at is the heartbeat viewers check (see listeningIsLive).
          publish(next ? { ...next, seen_at: new Date().toISOString() } : null);
        }
      } finally {
        inFlight = false;
      }
    };

    const schedule = () => {
      if (!alive) return;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      // Desktop reads Spotify locally (a cheap check), so it keeps ticking
      // with nothing linked; the server is still asked only rarely then.
      const local = readsDesktopSpotify();
      timer = window.setTimeout(async () => {
        await tick();
        schedule();
      }, local ? (hidden ? 8_000 : 3_000) : disconnected ? 300_000 : hidden ? 15_000 : 2_000);
    };

    const wake = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      // Focus fires often (every click back into the window); with nothing
      // linked it shouldn't each cost a request.
      if (disconnected && !readsDesktopSpotify() && Date.now() - lastTickAt < 60_000) return;
      void tick();
    };

    void tick();
    schedule();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", wake);
    }
    window.addEventListener("focus", wake);
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", wake);
      }
      window.removeEventListener("focus", wake);
      // Polling has stopped, so the persisted row is now stale — clear it
      // so an approaching viewer isn't told about yesterday's song.
      listeningRef.current = null;
      // Same lazy-builder caveat as publish(): without then() this never sends.
      supabase
        .from("profiles")
        .update({ listening: null })
        .eq("id", userId)
        .then(
          () => {},
          () => {},
        );
    };
  }, [userId, configured]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadProfile = useCallback(async (uid: string) => {
    const cacheKey = `profile:${uid}`;
    const cached = getCached<Profile>(cacheKey);
    if (cached) {
      setProfile(cached);
      patchProfileInState(cached);
    }
    const supabase = getSupabaseClient();
    const { data } = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
    if (data) {
      let p = data as Profile;
      // A read that started before our latest status write finished can come
      // back with the old status; don't let it undo the newer pick.
      const mine = lastStatusWriteRef.current;
      if (uid === profileRef.current?.id && mine && Date.now() - mine.at < 10_000 && p.status !== mine.status) {
        p = { ...p, status: mine.status, preferred_status: profileRef.current?.preferred_status ?? p.preferred_status };
      }
      setCache(cacheKey, p);
      setProfile(p);
      patchProfileInState(p);
    }
  }, [patchProfileInState]);

  const ensureProfile = useCallback(async (_uid: string, _email?: string | null) => {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc("ensure_user_profile");
    return error?.message ?? null;
  }, []);

  // Resolve Tether's identity once per session so mention chips, the
  // autocomplete entry, and the friend/message/block guards can treat Tether
  // as a proper mention without it being a real server member.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void fetchTetherInfo().then((info) => {
      if (cancelled || !info) return;
      setTetherProfile(info as unknown as Profile);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Resolve the official account the same way, so the DM thread with
  // @disband can be recognised (locked composer, embed rendering) without
  // hardcoding its id in components. Display logic only — the read-only
  // enforcement lives in RLS (official_dm_readonly).
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const { data } = await getSupabaseClient()
        .from("profiles")
        .select("*")
        .eq("username", "disband")
        .eq("is_bot", true)
        .maybeSingle();
      if (cancelled || !data) return;
      setOfficialProfile(data as Profile);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const refreshCatalysts = useCallback(async (serverIds: string[], uid: string) => {
    if (serverIds.length === 0) {
      setCatalystCounts({});
      setMyCatalysts([]);
      return;
    }
    const supabase = getSupabaseClient();
    const [{ data: all }, mineRes] = await Promise.all([
      supabase.from("server_catalysts").select("server_id").in("server_id", serverIds),
      supabase.from("server_catalysts").select("id,server_id,created_at,placed_at,expires_at,source").eq("user_id", uid),
    ]);
    // Before migration 0181 there is no placed_at/expires_at to read.
    const mine = mineRes.error
      ? (await supabase.from("server_catalysts").select("id,server_id,created_at,source").eq("user_id", uid)).data
      : mineRes.data;
    const counts: Record<string, number> = {};
    for (const row of (all as { server_id: string }[] | null) ?? []) {
      counts[row.server_id] = (counts[row.server_id] ?? 0) + 1;
    }
    setCatalystCounts(counts);
    setMyCatalysts((mine as MyCatalyst[] | null) ?? []);
  }, []);

  const allocateCatalyst = useCallback(async (serverId: string) => {
    if (!userId) return "Not signed in";
    // Grants are written by /api/catalysts/allocate (service role): since
    // 0112 clients cannot INSERT into server_catalysts at all, and the old
    // direct insert here 403'd for everyone. The route enforces the monthly
    // grant (Aero 4, Lite 1) against the caller's effective plan.
    try {
      const res = await apiFetch("/api/catalysts/allocate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ server_id: serverId }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) return json?.error ?? "Could not add catalyst.";
      await refreshCatalysts(servers.map((s) => s.id), userId);
      return null;
    } catch {
      return "Could not reach Disband.";
    }
  }, [userId, servers, refreshCatalysts]);

  const transferCatalyst = useCallback(async (catalystId: string, toServerId: string) => {
    if (!userId) return "Not signed in";
    const { error } = await getSupabaseClient().rpc("transfer_catalyst", {
      p_catalyst_id: catalystId,
      p_to_server: toServerId,
    });
    if (error) return friendlyMessage(error.message);
    await refreshCatalysts(servers.map((s) => s.id), userId);
    return null;
  }, [userId, servers, refreshCatalysts]);

  const withdrawCatalyst = useCallback(async (serverId: string) => {
    if (!userId) return "Not signed in";

    const { data } = await getSupabaseClient()
      .from("server_catalysts")
      .select("id")
      .eq("server_id", serverId)
      .eq("user_id", userId)
      .eq("source", "grant")
      .order("created_at", { ascending: false })
      .limit(1);
    const row = (data as { id: string }[] | null)?.[0];
    if (!row) return "No catalyst to withdraw";
    const { error } = await getSupabaseClient().from("server_catalysts").delete().eq("id", row.id);
    if (error) return friendlyMessage(error.message);
    await refreshCatalysts(servers.map((s) => s.id), userId);
    return null;
  }, [userId, servers, refreshCatalysts]);

  const loadServers = useCallback(async (uid: string) => {
    const cacheKey = `servers:${uid}`;
    const cached = getCached<Server[]>(cacheKey);
    if (cached) {
      setServers(cached);
    }
    const supabase = getSupabaseClient();
    // The spaces come back with the memberships in one request, instead of
    // reading the memberships and then the spaces one after the other.
    const { data } = await supabase
      .from("server_members")
      .select("server:servers!server_id(*)")
      .eq("user_id", uid);
    const servers = ((data ?? []) as unknown as { server: Server | null }[])
      .map((row) => row.server)
      .filter((server): server is Server => !!server)
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    setCache(cacheKey, servers);
    setServers(servers);
    void refreshCatalysts(servers.map((server) => server.id), uid);
  }, [refreshCatalysts]);

  const writeMembersCache = useCallback((serverId: string) => {
    const details = serverDetailsCacheRef.current;
    if (!details) return;
    const members = fullMembersRef.current;
    setCache(
      `server-details:${serverId}`,
      {
        categories: details.categories,
        channels: details.channels,
        members,
        roles: details.roles,
        membersHasMore: membersHasMoreRef.current,
      },
      undefined,
      // Multi-megabyte rosters stay memory-only: base64-encoding them into
      // localStorage on every write janks the main thread and usually blows
      // the quota anyway.
      { persist: members.length <= 300 },
    );
  }, []);

  const loadServerDetails = useCallback(async (serverId: string, opts?: { refreshMembers?: boolean }) => {
    const cacheKey = `server-details:${serverId}`;
    // A cached roster is served on revisits (within the TTL), but membership
    // mutations — a kick, a ban, a role change, a join/leave event — pass
    // refreshMembers so the roster they just changed is not read back stale.
    const cached = opts?.refreshMembers
      ? null
      : getCached<{
          categories: ChannelCategory[];
          channels: Channel[];
          members: (ServerMember & { profile: Profile })[];
          roles: ServerRole[];
          membersHasMore?: boolean;
        }>(cacheKey);
    // Past the cache's five minutes, the in-memory snapshot still paints the
    // roster while page 1 is fetched again, instead of skeletons.
    const snapshot = opts?.refreshMembers ? undefined : spaceSnapshotsRef.current.get(serverId);
    const shown = cached ?? (snapshot
      ? { categories: snapshot.categories, channels: snapshot.channels, members: snapshot.members, roles: snapshot.roles }
      : null);
    if (shown) {
      setCategories(shown.categories);
      setChannels(shown.channels);
      if (shown.members.length > 0) setMembers(shown.members);
      setServerRoles(shown.roles);
    }
    // Nothing to show yet: the member list shows skeletons, not "0".
    if (!shown || shown.members.length === 0) setMembersLoading(true);
    const supabase = getSupabaseClient();

    // Fast path — only what the channel rail needs. Members, roles and
    // permissions used to be awaited here too, and on a large space their
    // fetch is five 1,000-row pages (~6 MB of JSON with profiles embedded):
    // the first message could not start loading until all of it had arrived,
    // which is what made opening a space take seconds. Everything else now
    // streams in behind the first paint.
    const [{ data: cats }, { data: chs }] = await Promise.all([
      supabase.from("channel_categories").select("*").eq("server_id", serverId).order("position"),
      supabase.from("channels").select("*").eq("server_id", serverId).order("position"),
    ]);
    const channelRows = (chs as Channel[]) ?? [];
    if (activeServerRef.current !== serverId) return channelRows;
    setCategories((cats as ChannelCategory[]) ?? []);
    setChannels(channelRows);
    serverDetailsCacheRef.current = {
      categories: (cats as ChannelCategory[]) ?? [],
      channels: channelRows,
      roles: shown?.roles ?? [],
    };

    void (async () => {
      try {
        const uid = sessionRef.current?.user?.id ?? null;
        const needsMembers = !cached || cached.members.length === 0;
        const [rolesRes, roleRowsRes, permsRes, effectsRes, memberPage1] = await Promise.all([
          supabase.from("server_roles").select("*").eq("server_id", serverId).order("position"),
          supabase.from("member_roles").select("server_id, user_id, role_id").eq("server_id", serverId),
          uid
            ? supabase.rpc("my_server_permissions", { p_server_id: serverId })
            : Promise.resolve({ data: null }),
          uid
            ? supabase.rpc("my_channel_effects", { p_server_id: serverId })
            : Promise.resolve({ data: null }),
          // Revisits skip the member refetch entirely: the roster changes
          // rarely, and probing for it costs a megabyte per page.
          needsMembers
            ? supabase.rpc("get_server_members", { p_server_id: serverId, p_page: 1, p_page_size: MEMBER_PAGE_SIZE })
            : Promise.resolve({ data: null }),
        ]);
        if (activeServerRef.current !== serverId) return;

        const serverRoles = (rolesRes.data as ServerRole[]) ?? [];
        setServerRoles(serverRoles);
        const roleIdsByMember = new Map<string, string[]>();
        for (const row of (roleRowsRes.data ?? []) as { user_id: string; role_id: string }[]) {
          const list = roleIdsByMember.get(row.user_id) ?? [];
          list.push(row.role_id);
          roleIdsByMember.set(row.user_id, list);
        }
        memberRoleIdsRef.current = roleIdsByMember;
        const assignableRoleIds = new Set(
          serverRoles.filter((r) => !r.is_default).map((r) => r.id),
        );
        assignableRoleIdsRef.current = assignableRoleIds;
        serverDetailsCacheRef.current = {
          categories: serverDetailsCacheRef.current?.categories ?? [],
          channels: serverDetailsCacheRef.current?.channels ?? [],
          roles: serverRoles,
        };

        if (permsRes.data && typeof permsRes.data === "object") {
          const p = permsRes.data as Record<string, unknown>;
          // Administrator counts as every permission (migration 0247).
          const admin = !!p.administrator;
          permissionsServerRef.current = serverId;
          setServerPermissions({
            administrator: admin,
            kick: admin || !!p.kick,
            ban: admin || !!p.ban,
            manage_roles: admin || !!p.manage_roles,
            manage_server: admin || !!p.manage_server,
            manage_channels: admin || !!p.manage_channels,
            manage_messages: admin || !!p.manage_messages,
            manage_emojis: admin || !!p.manage_emojis,
            manage_webhooks: admin || !!p.manage_webhooks,
            mention_everyone: admin || !!p.mention_everyone,
            send_messages: admin || !!p.send_messages,
            add_reactions: admin || !!p.add_reactions,
            attach_files: admin || !!p.attach_files,
            timeout_members: admin || !!p.timeout_members,
            pin_messages: admin || !!p.pin_messages,
            view_audit_log: admin || !!p.view_audit_log,
            create_invites: admin || !!p.create_invites,
          });
        }
        if (Array.isArray(effectsRes.data)) {
          const map: Record<string, ChannelEffects> = {};
          for (const row of effectsRes.data as (ChannelEffects & { channel_id: string })[]) {
            map[row.channel_id] = {
              can_view: !!row.can_view,
              can_post: !!row.can_post,
              can_react: !!row.can_react,
              can_attach: !!row.can_attach,
            };
          }
          setChannelEffects(map);
        }

        if (needsMembers) {
          const pageRows = (memberPage1.data ?? []) as (ServerMember & { profile: Profile })[];
          const enriched = pageRows
            .filter((m) => m.profile != null)
            .map((m) => ({
              ...m,
              role_ids: (roleIdsByMember.get(m.user_id) ?? []).filter((id) => assignableRoleIds.has(id)),
            }));
          fullMembersRef.current = enriched;
          memberPageRef.current = 1;
          const more = pageRows.length === MEMBER_PAGE_SIZE;
          membersHasMoreRef.current = more;
          setMembersHasMore(more);
          setMembers(enriched);
          writeMembersCache(serverId);
        } else {
          fullMembersRef.current = cached!.members;
          memberPageRef.current = Math.max(1, Math.ceil(cached!.members.length / MEMBER_PAGE_SIZE));
          const more = cached!.membersHasMore ?? false;
          membersHasMoreRef.current = more;
          setMembersHasMore(more);
        }
        setMembersLoading(false);

        const now = new Date().toISOString();
        const [{ data: timeoutRows }, { data: banRows }] = await Promise.all([
          supabase.from("server_timeouts").select("*").eq("server_id", serverId).gt("expires_at", now),
          supabase.from("server_bans").select("server_id, user_id, banned_by, reason, created_at").eq("server_id", serverId).order("created_at", { ascending: false }),
        ]);
        if (activeServerRef.current !== serverId) return;
        setServerTimeouts((timeoutRows as ServerTimeout[]) ?? []);
        const bans = (banRows ?? []) as Omit<ServerBan, "profile">[];
        if (!bans.length) {
          setServerBans([]);
          return;
        }
        const profiles = await fetchProfilesByIds(supabase, bans.map((b) => b.user_id));
        if (activeServerRef.current !== serverId) return;
        setServerBans(bans.map((b) => ({ ...b, profile: profiles.get(b.user_id) })));
      } catch {
        if (activeServerRef.current === serverId) setMembersLoading(false);
      }
    })();

    return channelRows;
  }, [writeMembersCache]);

  // The next member page, requested when the member list is scrolled to its
  // end. A no-op unless there is another page and nothing is in flight.
  const loadMoreMembers = useCallback(async () => {
    const serverId = activeServerRef.current;
    if (!serverId || loadingMoreMembersRef.current || !membersHasMoreRef.current) return;
    if (Date.now() < memberFetchBlockedUntilRef.current) return;
    loadingMoreMembersRef.current = true;
    try {
      const supabase = getSupabaseClient();
      const nextPage = memberPageRef.current + 1;
      const { data, error } = await supabase.rpc("get_server_members", {
        p_server_id: serverId,
        p_page: nextPage,
        p_page_size: MEMBER_PAGE_SIZE,
      });
      if (error) throw error;
      if (activeServerRef.current !== serverId) return;
      const rows = (data ?? []) as (ServerMember & { profile: Profile })[];
      memberPageRef.current = nextPage;
      const more = rows.length === MEMBER_PAGE_SIZE;
      const roleIdsByMember = memberRoleIdsRef.current;
      const assignableRoleIds = assignableRoleIdsRef.current;
      const seen = new Set(fullMembersRef.current.map((m) => m.user_id));
      const additions = rows
        .filter((m) => m.profile != null && !seen.has(m.user_id))
        .map((m) => ({
          ...m,
          role_ids: (roleIdsByMember.get(m.user_id) ?? []).filter((id) => assignableRoleIds.has(id)),
        }));
      if (additions.length) {
        const next = [...fullMembersRef.current, ...additions];
        fullMembersRef.current = next;
        setMembers(next);
      }
      membersHasMoreRef.current = more;
      setMembersHasMore(more);
      writeMembersCache(serverId);
    } catch {
      // Keep the "more" flag; retry after a cooldown so a failing endpoint
      // cannot loop once per scroll tick.
      memberFetchBlockedUntilRef.current = Date.now() + 5000;
    } finally {
      loadingMoreMembersRef.current = false;
    }
  }, [writeMembersCache]);

  // Settings surfaces that work across the whole roster (member management,
  // role manager) need every page, unlike the member rail. They call this on
  // open; it pages through the rest and stops early if a page fails.
  const loadAllMembers = useCallback(async () => {
    let guard = 0;
    while (membersHasMoreRef.current && guard < 25) {
      const before = fullMembersRef.current.length;
      await loadMoreMembers();
      if (fullMembersRef.current.length === before) break;
      guard += 1;
    }
  }, [loadMoreMembers]);

  const fetchChannelMessages = useCallback(async (channelId: string) => {
    const supabase = getSupabaseClient();
    // A failed fetch keeps whatever is on screen: wiping on error (or
    // replacing with a stale snapshot) is what blanked conversations until
    // you left and came back. A retry happens on the next navigation or
    // realtime event.
    try {
      // Hovered a moment ago: that request is already under way (or just
      // landed); use it rather than starting the same one again.
      const prefetch = channelPrefetchRef.current.get(channelId);
      const fresh = prefetch && Date.now() - prefetch.at < CHANNEL_PREFETCH_FRESH_MS ? await prefetch.run : null;
      let data: unknown[] | null = fresh?.data ?? null;
      if (!fresh) {
        const res = await supabase
          .from("messages")
          .select("*, author:profiles(*)")
          .eq("channel_id", channelId)
          .order("created_at", { ascending: false })
          .limit(MESSAGE_PAGE_SIZE + 1);
        data = res.data;
      }
      channelPrefetchRef.current.delete(channelId);
      if (activeChannelRef.current !== channelId) return;

      const { rows, hasMore } = paginateDescendingRows(data as (Message & { author: Profile })[] | null);
      setMessages((prev) => {
        const switching = prev.some((m) => m.channel_id !== channelId);
        if (switching || prev.length === 0) return rows;
        return mergeFetchedRows(prev, rows);
      });
      setChannelHasMore(hasMore);
      setMessagesLoading(false);

      const ids = rows.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "channel", ids);
      if (activeChannelRef.current !== channelId) return;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "channel", rxn));
    } catch {
      if (activeChannelRef.current !== channelId) return;
      setMessagesLoading(false);
    }
  }, []);

  /*
   Prefetch on hover. Discord feels instant because a channel is usually
   loaded before the click lands: resting the pointer on it (or pressing
   down, ~100 ms before the click) starts the request. The result fills the
   same snapshot cache a visited channel leaves behind, so selecting it
   paints straight away and then refreshes as usual.
  */
  const prefetchChannel = useCallback((channelId: string) => {
    if (activeChannelRef.current === channelId) return;
    if (channelSnapshotsRef.current.has(channelId)) return;
    const existing = channelPrefetchRef.current.get(channelId);
    if (existing && Date.now() - existing.at < CHANNEL_PREFETCH_FRESH_MS) return;
    const supabase = getSupabaseClient();
    const run = (async () => {
      try {
        const res = await supabase
          .from("messages")
          .select("*, author:profiles(*)")
          .eq("channel_id", channelId)
          .order("created_at", { ascending: false })
          .limit(MESSAGE_PAGE_SIZE + 1);
        if (res.error || !res.data) return null;
        // Not opened in the meantime: keep it ready for the click.
        if (activeChannelRef.current !== channelId && !channelSnapshotsRef.current.has(channelId)) {
          const { rows, hasMore } = paginateDescendingRows(res.data as (Message & { author: Profile })[]);
          const rxn = await loadReactionsForMessages(supabase, "channel", rows.map((m) => m.id)).catch(() => []);
          if (activeChannelRef.current !== channelId && !channelSnapshotsRef.current.has(channelId)) {
            rememberRecent(channelSnapshotsRef.current, channelId, { messages: rows, hasMore, reactions: rxn }, CHANNEL_CACHE_LIMIT);
          }
        }
        return { data: res.data as unknown[] };
      } catch {
        return null;
      }
    })();
    channelPrefetchRef.current.set(channelId, { at: Date.now(), run });
  }, []);

  // A channel switch can call this twice (the select handler and the chat
  // effect); share the first in-flight fetch instead of paying twice.
  const loadMessages = useCallback(async (channelId: string) => {
    const inflight = inflightChannelLoadsRef.current.get(channelId);
    if (inflight) return inflight;
    const run = fetchChannelMessages(channelId);
    inflightChannelLoadsRef.current.set(channelId, run);
    try {
      await run;
    } finally {
      if (inflightChannelLoadsRef.current.get(channelId) === run) {
        inflightChannelLoadsRef.current.delete(channelId);
      }
    }
  }, [fetchChannelMessages]);

  const loadMoreChannelMessages = useCallback(async () => {
    if (!activeChannelId || !channelHasMore || messages.length === 0) return;
    const supabase = getSupabaseClient();
    const oldest = messages[0];
    const { data } = await supabase
      .from("messages")
      .select("*, author:profiles(*)")
      .eq("channel_id", activeChannelId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE + 1);
    const { rows: older, hasMore } = paginateDescendingRows(data as (Message & { author: Profile })[] | null);
    if (!older.length) {
      setChannelHasMore(false);
      return;
    }
    setMessages((prev) => capHistoryRows([...older, ...prev]).rows);
    // Keep a previous `true`: if history was ever trimmed, rows that still
    // exist in the database were dropped locally, so more is fetchable even
    // when this page hit the beginning.
    setChannelHasMore((prevHas) => hasMore || prevHas);
    const rxn = await loadReactionsForMessages(
      supabase,
      "channel",
      older.map((m) => m.id),
    );
    setMessageReactions((prev) =>
      mergeReactions(
        prev,
        "channel",
        rxn,
        older.map((m) => m.id),
      ),
    );
  }, [activeChannelId, channelHasMore, messages]);

  const loadChannelContextWindow = useCallback(async (targetMessageId: string) => {
    if (!activeChannelId) return false;
    const channelId = activeChannelId;
    const supabase = getSupabaseClient();
    try {
      const { data: targetRow } = await supabase
        .from("messages")
        .select("*, author:profiles(*)")
        .eq("id", targetMessageId)
        .eq("channel_id", channelId)
        .maybeSingle();
      if (!targetRow || activeChannelRef.current !== channelId) return false;
      const targetMsg = targetRow as Message & { author: Profile };
      const ts = targetMsg.created_at;

      const beforeRes = await supabase
        .from("messages")
        .select("*, author:profiles(*)")
        .eq("channel_id", channelId)
        .lt("created_at", ts)
        .order("created_at", { ascending: false })
        .limit(25);
      const afterRes = await supabase
        .from("messages")
        .select("*, author:profiles(*)")
        .eq("channel_id", channelId)
        .gt("created_at", ts)
        .order("created_at", { ascending: true })
        .limit(25);

      if (activeChannelRef.current !== channelId) return false;
      const beforeRows = ((beforeRes.data ?? []) as (Message & { author: Profile })[]).slice().reverse();
      const afterRows = (afterRes.data ?? []) as (Message & { author: Profile })[];
      const rows = [...beforeRows, targetMsg, ...afterRows];
      const seen = new Set<string>();
      const unique = rows.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });

      setMessages(unique);
      setChannelHasMore(beforeRows.length === 25);
      setMessagesLoading(false);
      const ids = unique.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "channel", ids);
      if (activeChannelRef.current !== channelId) return false;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "channel", rxn));
      return true;
    } catch {
      if (activeChannelRef.current === channelId) setMessagesLoading(false);
      return false;
    }
  }, [activeChannelId]);

  const loadDmContextWindow = useCallback(async (targetMessageId: string) => {
    if (!activeDmThreadId) return false;
    const threadId = activeDmThreadId;
    const supabase = getSupabaseClient();
    try {
      const { data: targetRow } = await supabase
        .from("dm_messages")
        .select("*, author:profiles(*)")
        .eq("id", targetMessageId)
        .eq("thread_id", threadId)
        .maybeSingle();
      if (!targetRow || activeDmRef.current !== threadId) return false;
      const targetMsg = targetRow as DmMessage & { author: Profile };
      const ts = targetMsg.created_at;

      const beforeRes = await supabase
        .from("dm_messages")
        .select("*, author:profiles(*)")
        .eq("thread_id", threadId)
        .lt("created_at", ts)
        .order("created_at", { ascending: false })
        .limit(25);
      const afterRes = await supabase
        .from("dm_messages")
        .select("*, author:profiles(*)")
        .eq("thread_id", threadId)
        .gt("created_at", ts)
        .order("created_at", { ascending: true })
        .limit(25);

      if (activeDmRef.current !== threadId) return false;
      const beforeRows = ((beforeRes.data ?? []) as (DmMessage & { author: Profile })[]).slice().reverse();
      const afterRows = (afterRes.data ?? []) as (DmMessage & { author: Profile })[];
      const rows = [...beforeRows, targetMsg, ...afterRows];
      const seen = new Set<string>();
      const unique = rows.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });

      setDmMessages(unique);
      setDmHasMore(beforeRows.length === 25);
      setDmLoading(false);
      const ids = unique.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "dm", ids);
      if (activeDmRef.current !== threadId) return false;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "dm", rxn));
      return true;
    } catch {
      if (activeDmRef.current === threadId) setDmLoading(false);
      return false;
    }
  }, [activeDmThreadId]);

  const loadGroupContextWindow = useCallback(async (targetMessageId: string) => {
    if (!activeGroupChatId) return false;
    const groupId = activeGroupChatId;
    const supabase = getSupabaseClient();
    try {
      const { data: targetRow } = await supabase
        .from("group_messages")
        .select("*, author:profiles(*)")
        .eq("id", targetMessageId)
        .eq("group_id", groupId)
        .maybeSingle();
      if (!targetRow || activeGroupRef.current !== groupId) return false;
      const targetMsg = targetRow as GroupMessage & { author?: Profile | null };
      const ts = targetMsg.created_at;

      const beforeRes = await supabase
        .from("group_messages")
        .select("*, author:profiles(*)")
        .eq("group_id", groupId)
        .lt("created_at", ts)
        .order("created_at", { ascending: false })
        .limit(25);
      const afterRes = await supabase
        .from("group_messages")
        .select("*, author:profiles(*)")
        .eq("group_id", groupId)
        .gt("created_at", ts)
        .order("created_at", { ascending: true })
        .limit(25);

      if (activeGroupRef.current !== groupId) return false;
      const beforeRows = ((beforeRes.data ?? []) as (GroupMessage & { author?: Profile | null })[]).slice().reverse();
      const afterRows = (afterRes.data ?? []) as (GroupMessage & { author?: Profile | null })[];
      const rows = [...beforeRows, targetMsg, ...afterRows];
      const seen = new Set<string>();
      const unique = rows.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });

      setGroupMessages(unique);
      setGroupHasMore(beforeRows.length === 25);
      setGroupLoading(false);
      const ids = unique.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "group", ids);
      if (activeGroupRef.current !== groupId) return false;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "group", rxn));
      return true;
    } catch {
      if (activeGroupRef.current === groupId) setGroupLoading(false);
      return false;
    }
  }, [activeGroupChatId]);

  const loadFriendships = useCallback(async (uid: string) => {
    const supabase = getSupabaseClient();
    const { data: raw } = await supabase
      .from("friendships")
      .select("*, requester:profiles!requester_id(*), addressee:profiles!addressee_id(*)")
      .or(`requester_id.eq.${uid},addressee_id.eq.${uid}`);
    const rows = (raw ?? []) as unknown as (DbFriendship & { requester: Profile | null; addressee: Profile | null })[];
    setFriendships(
      rows.map((f) => ({
        ...f,
        requester: f.requester ?? undefined,
        addressee: f.addressee ?? undefined,
      })),
    );
  }, []);

  // When each conversation last had a message, for ordering the DM list.
  const loadDmThreadActivity = useCallback(async (threadIds: string[]) => {
    const supabase = getSupabaseClient();
    const activity: Record<string, string> = {};
    const { data, error } = await supabase.rpc("get_dm_thread_activity");
    if (!error) {
      for (const row of (data ?? []) as { thread_id: string; last_message_at: string | null }[]) {
        if (row.last_message_at) activity[row.thread_id] = row.last_message_at;
      }
    } else {
      // Older databases without that function: read the message timestamps.
      const { data: msgRows } = await supabase
        .from("dm_messages")
        .select("thread_id, created_at")
        .in("thread_id", threadIds)
        .order("created_at", { ascending: false });
      for (const row of (msgRows ?? []) as { thread_id: string; created_at: string }[]) {
        if (!activity[row.thread_id]) activity[row.thread_id] = row.created_at;
      }
    }
    if (Object.keys(activity).length) {
      setDmThreadActivity((prev) => mergeLatestActivity(prev, activity));
    }
  }, []);

  const loadDmThreads = useCallback(async (uid: string) => {
    const supabase = getSupabaseClient();
    // Both people's profiles come back with each conversation. This used to
    // be one profile request per conversation, hundreds on a busy account,
    // all standing between a reload and the app opening.
    const { data } = await supabase
      .from("dm_threads")
      .select("*, a:profiles!user_a(*), b:profiles!user_b(*)")
      .or(`user_a.eq.${uid},user_b.eq.${uid}`);
    const rows = (data ?? []) as unknown as (DmThread & { a: Profile | null; b: Profile | null })[];
    const withFriends = rows
      .map(({ a, b, ...thread }) => ({ ...thread, friend: thread.user_a === uid ? b : a }))
      .filter((t): t is DmThread & { friend: Profile } => !!t.friend);
    setDmThreads(withFriends);

    // Recency only orders the list, so it follows the shell instead of
    // holding it open.
    if (rows.length) void loadDmThreadActivity(rows.map((t) => t.id));

    // Returned (not just set) so callers like seedUnread can use the fresh
    // list immediately instead of a stale closure over state.
    return withFriends;
  }, [loadDmThreadActivity]);

  const bumpFriendActivity = useCallback((friendId: string, at?: string) => {
    const ts = at ?? new Date().toISOString();
    setDmThreadActivity((prev) => ({ ...prev, [`friend:${friendId}`]: ts }));
  }, []);

  const bumpDmThreadActivity = useCallback((threadId: string, at?: string) => {
    const ts = at ?? new Date().toISOString();
    setDmThreadActivity((prev) => {
      if (prev[threadId] === ts) return prev;
      return { ...prev, [threadId]: ts };
    });
  }, []);

  const loadNotes = useCallback(async (uid: string) => {
    const { data } = await getSupabaseClient()
      .from("notes")
      .select("*")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE + 1);
    const { rows, hasMore } = paginateDescendingRows(data as Note[] | null);
    setNotes(rows);
    setNotesHasMore(hasMore);
  }, []);

  const loadMoreNotes = useCallback(async () => {
    if (!userId || !notesHasMore || notes.length === 0) return;
    const oldest = notes[0];
    const { data } = await getSupabaseClient()
      .from("notes")
      .select("*")
      .eq("user_id", userId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE + 1);
    const { rows: older, hasMore } = paginateDescendingRows(data as Note[] | null);
    if (!older.length) {
      setNotesHasMore(false);
      return;
    }
    setNotes((prev) => {
      const seen = new Set(prev.map((n) => n.id));
      return [...older.filter((n) => !seen.has(n.id)), ...prev];
    });
    setNotesHasMore(hasMore);
  }, [userId, notesHasMore, notes]);

  const fetchDmMessages = useCallback(async (threadId: string) => {
    const supabase = getSupabaseClient();
    try {
      const { data } = await supabase
        .from("dm_messages")
        .select("*, author:profiles(*)")
        .eq("thread_id", threadId)
        .order("created_at", { ascending: false })
        .limit(MESSAGE_PAGE_SIZE + 1);

      if (activeDmRef.current !== threadId) return;
      const { rows, hasMore } = paginateDescendingRows(data as (DmMessage & { author: Profile })[] | null);
      setDmMessages((prev) => mergeFetchedRows(prev, rows));
      setDmHasMore(hasMore);
      setDmLoading(false);
      if (rows.length > 0) {
        const latest = rows.reduce((acc, m) => (m.created_at > acc ? m.created_at : acc), rows[0].created_at);
        bumpDmThreadActivity(threadId, latest);
      }
      const ids = rows.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "dm", ids);
      if (activeDmRef.current !== threadId) return;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "dm", rxn));
    } catch {
      if (activeDmRef.current !== threadId) return;
      setDmLoading(false);
    }
  }, [bumpDmThreadActivity]);

  /** Hover prefetch for DMs: fills the DM snapshot cache (see prefetchChannel). */
  const prefetchDm = useCallback((threadId: string) => {
    if (activeDmRef.current === threadId || dmSnapshotsRef.current.has(threadId)) return;
    const last = dmPrefetchedAtRef.current.get(threadId);
    if (last && Date.now() - last < CHANNEL_PREFETCH_FRESH_MS) return;
    dmPrefetchedAtRef.current.set(threadId, Date.now());
    void (async () => {
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase
          .from("dm_messages")
          .select("*, author:profiles(*)")
          .eq("thread_id", threadId)
          .order("created_at", { ascending: false })
          .limit(MESSAGE_PAGE_SIZE + 1);
        if (error || !data) return;
        const { rows, hasMore } = paginateDescendingRows(data as (DmMessage & { author: Profile })[]);
        const rxn = await loadReactionsForMessages(supabase, "dm", rows.map((m) => m.id)).catch(() => []);
        // Opened meanwhile: the real load owns it now.
        if (activeDmRef.current === threadId || dmSnapshotsRef.current.has(threadId)) return;
        rememberRecent(dmSnapshotsRef.current, threadId, { messages: rows, hasMore, reactions: rxn }, CHANNEL_CACHE_LIMIT);
      } catch {
        // A failed prefetch just means the click loads it as before.
      }
    })();
  }, []);

  // A thread switch can call this twice (the select handler and the chat
  // effect); share the first in-flight fetch instead of paying twice.
  const loadDmMessages = useCallback(async (threadId: string) => {
    const inflight = inflightDmLoadsRef.current.get(threadId);
    if (inflight) return inflight;
    const run = fetchDmMessages(threadId);
    inflightDmLoadsRef.current.set(threadId, run);
    try {
      await run;
    } finally {
      if (inflightDmLoadsRef.current.get(threadId) === run) {
        inflightDmLoadsRef.current.delete(threadId);
      }
    }
  }, [fetchDmMessages]);

  const loadMoreDmMessages = useCallback(async () => {
    if (!activeDmThreadId || !dmHasMore || dmMessages.length === 0) return;
    const supabase = getSupabaseClient();
    const oldest = dmMessages[0];
    const { data } = await supabase
      .from("dm_messages")
      .select("*, author:profiles(*)")
      .eq("thread_id", activeDmThreadId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE + 1);

    if (activeDmRef.current !== activeDmThreadId) return;
    const { rows: older, hasMore } = paginateDescendingRows(data as (DmMessage & { author: Profile })[] | null);
    if (!older.length) {
      setDmHasMore(false);
      return;
    }
    setDmMessages((prev) => capHistoryRows([...older, ...prev]).rows);
    setDmHasMore((prevHas) => hasMore || prevHas);
    const rxn = await loadReactionsForMessages(
      supabase,
      "dm",
      older.map((m) => m.id),
    );
    if (activeDmRef.current !== activeDmThreadId) return;
    setMessageReactions((prev) =>
      mergeReactions(
        prev,
        "dm",
        rxn,
        older.map((m) => m.id),
      ),
    );
  }, [activeDmThreadId, dmHasMore, dmMessages]);

  const loadGroupChats = useCallback(async (uid: string) => {
    const supabase = getSupabaseClient();
    // Groups, their members and the members' profiles in one request; this
    // was three requests in a row.
    const { data } = await supabase
      .from("group_chat_members")
      .select("group:group_chats(*, members:group_chat_members(user_id, profile:profiles!user_id(*)))")
      .eq("user_id", uid);
    type Row = { group: (GroupChat & { members: { user_id: string; profile: Profile | null }[] }) | null };
    const groups = ((data ?? []) as unknown as Row[])
      .map((row) => row.group)
      .filter((g): g is NonNullable<Row["group"]> => !!g)
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    setGroupChats(
      groups.map(({ members, ...g }) => ({
        ...g,
        members: members.map((m) => m.profile).filter((p): p is Profile => !!p),
      })),
    );
  }, []);

  const refreshGroupChats = useCallback(async () => {
    if (!userId) return;
    await loadGroupChats(userId);
  }, [userId, loadGroupChats]);

  const fetchGroupMessages = useCallback(async (groupId: string) => {
    const supabase = getSupabaseClient();
    try {
      const { data } = await supabase
        .from("group_messages")
        .select("*, author:profiles(*)")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false })
        .limit(MESSAGE_PAGE_SIZE + 1);

      if (activeGroupRef.current !== groupId) return;
      const { rows, hasMore } = paginateDescendingRows(data as (GroupMessage & { author?: Profile | null })[] | null);
      setGroupMessages((prev) => mergeFetchedRows(prev, rows));
      setGroupHasMore(hasMore);
      setGroupLoading(false);
      const ids = rows.map((m) => m.id);
      const rxn = await loadReactionsForMessages(supabase, "group", ids);
      if (activeGroupRef.current !== groupId) return;
      setMessageReactions((prev) => replaceReactionsForContext(prev, "group", rxn));
    } catch {
      if (activeGroupRef.current !== groupId) return;
      setGroupLoading(false);
    }
  }, []);

  // A group switch can call this twice (the select handler and the chat
  // effect); share the first in-flight fetch instead of paying twice.
  const loadGroupMessages = useCallback(async (groupId: string) => {
    const inflight = inflightGroupLoadsRef.current.get(groupId);
    if (inflight) return inflight;
    const run = fetchGroupMessages(groupId);
    inflightGroupLoadsRef.current.set(groupId, run);
    try {
      await run;
    } finally {
      if (inflightGroupLoadsRef.current.get(groupId) === run) {
        inflightGroupLoadsRef.current.delete(groupId);
      }
    }
  }, [fetchGroupMessages]);

  // Keep the poll's view of the newest row current without making the poll
  // effect depend on the message arrays (which would restart its timer on
  // every insert).
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    dmMessagesRef.current = dmMessages;
  }, [dmMessages]);
  useEffect(() => {
    groupMessagesRef.current = groupMessages;
  }, [groupMessages]);

  // Catch-up poll for messages the live feed missed. New messages normally
  // arrive instantly on the per-conversation broadcast channel; while a
  // conversation is open this checks its single newest row once a second and
  // reloads the page every 10 s for edits, deletes and history. If the live
  // channel errors, it reloads the page once a second until it reconnects.
  //
  // This ran every 100 ms, with 100 ms full reloads whenever the channel
  // errored. That was about thirty times the database load of before, and
  // because a struggling database makes channels error, every open browser
  // escalated at once. On 23 October it took the database down for over an
  // hour. Keep these intervals at a second or more.
  useEffect(() => {
    if (!configured || !userId) return;
    let stopped = false;
    let timer: number | undefined;
    let fullTicks = 0;
    let checking = false;

    const reloadActive = () => {
      if (viewModeRef.current === "space" && activeChannelId) void loadMessages(activeChannelId);
      if (viewModeRef.current === "dm" && activeDmThreadId) void loadDmMessages(activeDmThreadId);
      if (viewModeRef.current === "group" && activeGroupChatId) void loadGroupMessages(activeGroupChatId);
    };

    const newestLoadedId = (rows: { id: string }[]): string | null => {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (!rows[i].id.startsWith("opt-")) return rows[i].id;
      }
      return null;
    };

    const checkLatest = async () => {
      if (checking) return;
      checking = true;
      try {
        const supabase = getSupabaseClient();
        const mode = viewModeRef.current;
        if (mode === "space" && activeChannelId) {
          const { data } = await supabase
            .from("messages")
            .select("*, author:profiles(*)")
            .eq("channel_id", activeChannelId)
            // A changing bound keeps the browser from serving the previous
            // poll out of its HTTP cache. Every stored message is in the past.
            .lte("created_at", new Date(Date.now() + 3_600_000).toISOString())
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (activeChannelRef.current !== activeChannelId) return;
          const row = data as (Message & { author?: Profile | null }) | null;
          if (!row || row.id === newestLoadedId(messagesRef.current)) return;
          setMessages((prev) => appendLiveMessage(prev, row, row.author ?? null));
          return;
        }
        if (mode === "dm" && activeDmThreadId) {
          const { data } = await supabase
            .from("dm_messages")
            .select("*, author:profiles(*)")
            .eq("thread_id", activeDmThreadId)
            .lte("created_at", new Date(Date.now() + 3_600_000).toISOString())
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (activeDmRef.current !== activeDmThreadId) return;
          const row = data as (DmMessage & { author?: Profile | null }) | null;
          if (!row || row.id === newestLoadedId(dmMessagesRef.current)) return;
          setDmMessages((prev) => appendLiveMessage(prev, row, row.author ?? null));
          bumpDmThreadActivity(row.thread_id, row.created_at);
          return;
        }
        if (mode === "group" && activeGroupChatId) {
          const { data } = await supabase
            .from("group_messages")
            .select("*, author:profiles(*)")
            .eq("group_id", activeGroupChatId)
            .lte("created_at", new Date(Date.now() + 3_600_000).toISOString())
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (activeGroupRef.current !== activeGroupChatId) return;
          const row = data as (GroupMessage & { author?: Profile | null }) | null;
          if (!row || row.id === newestLoadedId(groupMessagesRef.current)) return;
          setGroupMessages((prev) => appendLiveMessage(prev, row, row.author ?? null));
        }
      } catch {
        // Offline or a transient REST failure: the next tick retries, and the
        // realtime feed remains the primary path.
      } finally {
        checking = false;
      }
    };

    const POLL_MS = 1_000;
    const FULL_EVERY_TICKS = 10; // a full reload every 10 s
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      fullTicks += 1;
      if (liveFeedDownRef.current || fullTicks % FULL_EVERY_TICKS === 0) {
        reloadActive();
      } else {
        void checkLatest();
      }
    };
    const schedule = () => {
      if (stopped) return;
      timer = window.setTimeout(() => {
        tick();
        schedule();
      }, POLL_MS);
    };
    schedule();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        fullTicks = 0;
        reloadActive();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [configured, userId, activeChannelId, activeDmThreadId, activeGroupChatId, loadMessages, loadDmMessages, loadGroupMessages, bumpDmThreadActivity]);

  const loadMoreGroupMessages = useCallback(async () => {
    if (!activeGroupChatId || !groupHasMore || groupMessages.length === 0) return;
    const supabase = getSupabaseClient();
    const oldest = groupMessages[0];
    const { data } = await supabase
      .from("group_messages")
      .select("*, author:profiles(*)")
      .eq("group_id", activeGroupChatId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE + 1);

    if (activeGroupRef.current !== activeGroupChatId) return;
    const { rows: older, hasMore } = paginateDescendingRows(data as (GroupMessage & { author?: Profile | null })[] | null);
    if (!older.length) {
      setGroupHasMore(false);
      return;
    }
    setGroupMessages((prev) => capHistoryRows([...older, ...prev]).rows);
    setGroupHasMore((prevHas) => hasMore || prevHas);
    const rxn = await loadReactionsForMessages(
      supabase,
      "group",
      older.map((m) => m.id),
    );
    if (activeGroupRef.current !== activeGroupChatId) return;
    setMessageReactions((prev) =>
      mergeReactions(
        prev,
        "group",
        rxn,
        older.map((m) => m.id),
      ),
    );
  }, [activeGroupChatId, groupHasMore, groupMessages]);

  const loadNotifications = useCallback(async (uid: string) => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(30);
    setNotifications((data as AppNotification[]) ?? []);
  }, []);

  const loadCustomEmoji = useCallback(async (serverId: string) => {
    const { data } = await getSupabaseClient()
      .from("custom_emoji")
      .select("name,url")
      .eq("server_id", serverId);
    const map: Record<string, string> = {};
    for (const row of (data as { name: string; url: string }[] | null) ?? []) {
      if (row.name && row.url) map[row.name] = row.url;
    }
    setCustomEmojiMap(map);
  }, []);

  const loadServerOrganization = useCallback(async () => {
    const supabase = getSupabaseClient();
    const [{ data: folders }, { data: states }] = await Promise.all([
      supabase.from("server_folders").select("*").order("position"),
      supabase.from("server_list_state").select("*"),
    ]);
    setServerFolders((folders as ServerFolder[]) ?? []);
    setServerListState((states as ServerListState[]) ?? []);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    await loadProfile(userId);
  }, [userId, loadProfile]);

  const refreshAll = useCallback(async (onShellReady?: () => void) => {
    if (!userId) return;
    // Phase 1 — attention state first. Notifications, threads and unread
    // badges resolve before any message history is fetched, so a refresh
    // paints badges immediately instead of after seconds of channel loading.
    // The unread counts start now and run beside the rest.
    const unread = fetchUnreadCounts();
    const [, , , threads] = await Promise.all([
      loadProfile(userId),
      loadServers(userId),
      loadFriendships(userId),
      loadDmThreads(userId),
      loadGroupChats(userId),
      loadNotifications(userId),
      loadServerOrganization(),
    ]);

    await seedUnread(userId, threads, unread);
    onShellReady?.();

    // Phase 2 — the open conversation and server details stream in after.
    // These are independent lookups, so they run together instead of stacking
    // their round trips one behind the other.
    await Promise.all([
      activeServerId ? loadServerDetails(activeServerId) : Promise.resolve(),
      activeChannelId ? loadMessages(activeChannelId) : Promise.resolve(),
      activeDmThreadId ? loadDmMessages(activeDmThreadId) : Promise.resolve(),
      activeGroupChatId ? loadGroupMessages(activeGroupChatId) : Promise.resolve(),
    ]);
  }, [userId, activeServerId, activeChannelId, activeDmThreadId, activeGroupChatId, loadProfile, loadServers, loadFriendships, loadDmThreads, loadGroupChats, loadNotifications, loadServerOrganization, loadServerDetails, loadMessages, loadDmMessages, loadGroupMessages, seedUnread]);

  // Rebuild mention badges from durable notifications once the shell is ready,
  // and whenever the open channel changes. This is what makes a ping that
  // arrived while the app was closed still show on the space and channel.
  useEffect(() => {
    if (!userId || !dataLoaded) return;
    void refreshMentionUnread();
  }, [userId, dataLoaded, activeChannelId, viewMode, refreshMentionUnread]);

  useEffect(() => {
    if (!configured) {
      setReady(true);
      return;
    }
    const supabase = getSupabaseClient();

    void (async () => {
      const { data } = await supabase.auth.getSession();
      let session = data.session;

      if (session) {
        if (isAccessTokenExpired(session)) {

          let refreshed: { session: Session | null } | null = null;
          let retryError: unknown = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            const result = await refreshSessionOnce();
            if ("session" in result) {
              refreshed = { session: (result.session as Session | null) };
              break;
            }
            retryError = result.error;
            if ((result.error as { status?: number })?.status !== 429) break;
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt)));
          }
          const error = retryError as { name?: string; status?: number; message?: string } | null;
          if (error) {
            // Name + message only: full SDK error objects can carry tokens.
            console.warn("Session token was expired and could not be refreshed.", error.name, error.message);
          }
          session = refreshed?.session ?? (error?.name === "AuthRetryableFetchError" ? session : null);
        } else {
          // The token is still in date, so open the app now and confirm it
          // with Supabase in the background; a rejected session signs out.
          setSession(session);
          rememberSession(session);
          setReady(true);
          const { error: verifyError } = await supabase.auth.getUser();
          if (verifyError) {
            if (verifyError.name === "AuthRetryableFetchError") {
              console.warn("Could not reach Supabase to verify the session; continuing with the cached session.", verifyError.name);
            } else {
              const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
              if (refreshError) {

                if (refreshError.name === "AuthRetryableFetchError") {
                  console.warn("Could not refresh the session due to a transient error; continuing with the cached session.", refreshError.name);
                } else {
                  console.warn("Session is rejected by Supabase and could not be refreshed; signing out.", refreshError.name, refreshError.message);
                  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
                  session = null;
                }
              } else {
                session = refreshed.session;
              }
            }
          }
        }
      }

      setSession(session);
      if (session) rememberSession(session);
      setReady(true);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {

      if (!s) {
        const current = sessionRef.current;

        if (current && !signingOutRef.current) return;
      }
      signingOutRef.current = false;
      setSession(s);

      /*
       Keep the saved-account copy in step with token rotation.

       Supabase refresh tokens are single-use: every refresh consumes the old
       one and issues a new one, and `TOKEN_REFRESHED` arrives here. The saved
       copy was only written at sign-in, so an hour later the stored token was
       one the server had already retired — and switching away and back asked
       for the password again. That is the "occasionally" in the bug report:
       it only happened once the active session had rotated at least once.
      */
      if (s) rememberSession(s);

      if (_e === "SIGNED_IN" && s) {
        void refreshOwnBadges(s.user.id);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [configured, rememberSession]);

  // Lightweight catch-up for anything the socket missed while the tab was
  // hidden or the connection dropped: reload the open conversation plus the
  // thread/group lists and unread state. Deliberately cheaper than
  // refreshAll (no profile/servers/friendships reload) because this runs on
  // every tab switch and window focus.
  const refreshConversation = useCallback(async () => {
    const uid = sessionRef.current?.user?.id;
    if (!uid) return;
    const dmId = activeDmRef.current;
    const channelId = activeChannelRef.current;
    const groupId = activeGroupRef.current;
    await Promise.all([
      dmId ? loadDmMessages(dmId) : Promise.resolve(),
      channelId ? loadMessages(channelId) : Promise.resolve(),
      groupId ? loadGroupMessages(groupId) : Promise.resolve(),
      loadGroupChats(uid),
    ]);
    const threads = await loadDmThreads(uid);
    if (groupId) {
      clearGroupUnread(groupId);
      await markGroupReadNow(groupId);
    }
    await seedUnread(uid, threads);
  }, [loadDmMessages, loadMessages, loadGroupMessages, loadDmThreads, loadGroupChats, seedUnread]);

  useEffect(() => {
    if (!configured) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Coming back with a DM open means everything on screen was seen:
      // clear its badge and advance the server read cursor.
      if (viewModeRef.current === "dm" && activeDmRef.current) {
        clearDmUnread(activeDmRef.current);
        void markDmReadNow(activeDmRef.current);
      }
      if (viewModeRef.current === "group" && activeGroupRef.current) {
        clearGroupUnread(activeGroupRef.current);
        void markGroupReadNow(activeGroupRef.current);
      }
      void refreshConversation();
      void (async () => {

        const session = sessionRef.current;
        if (!session || !isAccessTokenExpired(session)) return;

        const result = await refreshSessionOnce();
        if ("error" in result) return;
        if (result.session) {
          await refreshAll();
        }
      })();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [configured, refreshAll, refreshConversation]);

  useEffect(() => {
    if (!configured) return;
    const marginMs = 60_000;
    const minDelayMs = 30_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      const session = sessionRef.current;
      if (!session || !session.expires_at || isAccessTokenExpired(session)) return;
      const delayMs = Math.max(minDelayMs, session.expires_at * 1000 - Date.now() - marginMs);
      timer = setTimeout(() => {
        void (async () => {
          const result = await refreshSessionOnce();
          if ("session" in result && result.session) {
            await refreshAll();
          }
        })().finally(schedule);
      }, delayMs);
    };
    schedule();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [configured, refreshAll]);

  const refreshMfaStatus = useCallback(async () => {
    if (!configured) {
      setMfaRequired(false);
      return;
    }

    const current = sessionRef.current;
    if (!current) {
      setMfaRequired(false);
      return;
    }

    if (isAccessTokenExpired(current)) {
      return;
    }
    try {
      const assurance = await getMfaAssurance();
      if (assurance.mfaRequired) {
        // The passkey (or code) is asked for as part of signing in, and only
        // then. A session that still owes it but didn't sign in just now (a
        // device signed in before the passkey was added, or a sign-in left
        // half-done) goes back to the sign-in screen rather than meeting a
        // separate security screen inside the app.
        const at = sessionSignedInAt(current.access_token);
        if (at !== null && Date.now() - at > 10 * 60_000) {
          setMfaRequired(false);
          await getSupabaseClient().auth.signOut({ scope: "local" }).catch(() => undefined);
          return;
        }
      }
      setMfaRequired(assurance.mfaRequired);
    } catch {

    }
  }, [configured]);

  const refreshPlatformAccess = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || isAccessTokenExpired(s)) {
      setPlatformBan(null);
      return;
    }
    try {
      const res = await apiFetch("/api/moderation/access", {
        headers: { Authorization: `Bearer ${s.access_token}` },
      });
      if (!res.ok) {
        setPlatformBan(null);
        return;
      }
      const json = (await res.json()) as { banned?: boolean; reason?: string; vpnBlocked?: boolean };
      setPlatformBan(json.banned ? { banned: true, reason: json.reason, vpnBlocked: json.vpnBlocked } : null);
    } catch {
      setPlatformBan(null);
    }
  }, []);

  const refreshRestrictions = useCallback(async () => {
    if (!userId) {
      setRestrictions([]);
      return;
    }
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("account_restrictions")
      .select("restriction")
      .eq("user_id", userId);
    setRestrictions((data as { restriction: string }[] | null)?.map((r) => r.restriction) ?? []);
  }, [userId]);

  const hasRestriction = useCallback(
    (restriction: string) => restrictions.includes(restriction),
    [restrictions],
  );

  const signedIn = !!session;
  useEffect(() => {
    if (!signedIn) {
      setMfaRequired(false);
      setPlatformBan(null);
      setRestrictions([]);
      return;
    }
    void refreshMfaStatus();
    void refreshPlatformAccess();
    void refreshRestrictions();
    const interval = setInterval(() => { void refreshPlatformAccess(); }, 60_000);
    return () => clearInterval(interval);
  // Keyed on the account, not the session object: a refreshed token is the
  // same person and needs none of these again.
  }, [session?.user?.id, refreshMfaStatus, refreshPlatformAccess, refreshRestrictions]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`platform-ban:${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "platform_bans", filter: `user_id=eq.${userId}` },
        () => { void refreshPlatformAccess(); },
      )
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [userId, configured, refreshPlatformAccess]);

  useEffect(() => {
    if (!userId) {
      setProfile(null);
      setServers([]);
      setDataLoaded(false);
      setHydrated(false);
      imagesWarmedRef.current = false;
      return;
    }

    let cancelled = false;
    setDataLoaded(false);
    setHydrated(false);
    imagesWarmedRef.current = false;
    bootTimingRef.current = { startedAt: performance.now() };

    void (async () => {
      try {
        // Creating the profile row only matters for a brand-new account; it
        // runs alongside the load instead of in front of it, and the profile
        // is read again below if it wasn't there yet.
        const ensured = ensureProfile(userId, user?.email);
        // Open straight into the last-known shell when there is one. The load
        // below refreshes all of it a moment later.
        const boot = readBootSnapshot(userId);
        if (boot && !cancelled) {
          if (boot.profile) setProfile(boot.profile);
          setServers(boot.servers);
          setServerFolders(boot.serverFolders);
          setServerListState(boot.serverListState);
          setDmThreads(boot.dmThreads);
          setDmThreadActivity((prev) => mergeLatestActivity(prev, boot.dmThreadActivity));
          setFriendships(boot.friendships);
          setGroupChats(boot.groupChats);
          setNotifications(boot.notifications);
          imagesWarmedRef.current = true;
          bootTimingRef.current.fromSnapshot = true;
          setDataLoaded(true);
          setHydrated(true);
        }
        // Paint last-known badges/notifications instantly so a refresh never
        // shows a clean slate while the network catches up. refreshAll
        // overwrites all of this with server truth moments later.
        const snapshot = typeof window !== "undefined" ? readUnreadSnapshot(userId) : null;
        if (snapshot && !cancelled) {
          if (snapshot.dm.length > 0) {
            setDmUnreadMap(
              new Map(
                snapshot.dm.map((d) => [
                  d.threadId,
                  {
                    friend: {
                      id: d.friendId,
                      display_name: d.displayName,
                      username: d.username,
                      avatar_url: d.avatarUrl,
                    } as Profile,
                    count: d.count,
                    latestAt: d.latestAt,
                  },
                ]),
              ),
            );
          }
          if (snapshot.group.length > 0) {
            setGroupUnreadMap(new Map(snapshot.group.map((g) => [g.id, g.count])));
          }
          if (snapshot.notifications.length > 0) {
            setNotifications(snapshot.notifications);
          }
        }
        await Promise.all([
          ensured,
          // The shell opens once the profile is in too, so forms that seed
          // from it (Settings → Profiles) never start out blank.
          refreshAll(() => { void ensured.then(() => { if (!cancelled) setDataLoaded(true); }); }),
        ]);
        if (!profileRef.current) await loadProfile(userId);
        if (!cancelled) {
          bootTimingRef.current.freshAt = performance.now();
          reportBootTiming();
        }
      } catch (err) {

        console.error("Initial load failed:", err);
      } finally {
        if (!cancelled) setDataLoaded(true);
      }
      void primeNotificationPermission();
    })();

    const timeout = window.setTimeout(() => {
      if (!cancelled) {
        setDataLoaded(true);
        setHydrated(true);
      }
    }, 10_000);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dataLoaded || hydrated || imagesWarmedRef.current) return;
    imagesWarmedRef.current = true;

    // Your picture and the space icons are what the first screen shows. Give
    // them a moment to land, but never hold the app for them; every other
    // avatar loads as it scrolls into view.
    // The same small copies the space list draws (a still frame for GIFs),
    // not the originals: warming full-size uploads, some of them megabytes,
    // held up the very icons it was meant to speed up.
    const urls: (string | null | undefined)[] = [
      profile?.avatar_url,
      ...servers.map((s) => thumbImageUrl(s.icon_url, 44, { still: mayBeAnimated(s.icon_url) })),
    ];
    void Promise.race([preloadImages(urls), new Promise((r) => setTimeout(r, 250))]).finally(() => setHydrated(true));
  }, [dataLoaded, hydrated, profile, servers]);

  useEffect(() => {
    if (!hydrated || bootTimingRef.current.shownAt !== undefined) return;
    bootTimingRef.current.shownAt = performance.now();
    reportBootTiming();
  }, [hydrated]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the saved shell current for the next load: shortly after this one,
  // then every minute, and whenever the tab is hidden or closed.
  const bootStateRef = useRef<{ uid: string; state: BootState } | null>(null);
  useEffect(() => {
    if (!dataLoaded || !userId || profile?.id !== userId) return;
    bootStateRef.current = {
      uid: userId,
      state: {
        profile,
        servers,
        serverFolders,
        serverListState,
        dmThreads,
        dmThreadActivity,
        friendships,
        groupChats,
        notifications: notifications.slice(0, 30),
      },
    };
  }, [dataLoaded, userId, profile, servers, serverFolders, serverListState, dmThreads, dmThreadActivity, friendships, groupChats, notifications]);

  useEffect(() => {
    if (!userId) return;
    const save = () => {
      const current = bootStateRef.current;
      if (signingOutRef.current || !current || current.uid !== userId || sessionRef.current?.user.id !== userId) return;
      writeBootSnapshot(userId, current.state);
    };
    const onVisibility = () => { if (document.visibilityState === "hidden") save(); };
    const first = window.setTimeout(save, 5_000);
    const every = window.setInterval(save, 60_000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", save);
    };
  }, [userId]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();

    const notifSub = supabase
      .channel(`notif:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        const n = payload.new as AppNotification;
        const target = parseNotificationLink(n.link);
        // A mention in the DM or group on screen is read already, as the
        // channel one is (refreshMentionUnread).
        const onScreen =
          n.type === "mention" &&
          typeof document !== "undefined" &&
          document.visibilityState === "visible" &&
          ((target?.kind === "dm" && viewModeRef.current === "dm" && activeDmRef.current === target.threadId) ||
            (target?.kind === "group" && viewModeRef.current === "group" && activeGroupRef.current === target.groupId));
        setNotifications((prev) => [onScreen ? { ...n, read: true } : n, ...prev]);
        if (onScreen) {
          void supabase
            .from("notifications")
            .update({ read: true })
            .eq("id", n.id)
            .eq("user_id", userId)
            .then(({ error }) => {
              if (error) console.error("marking mention read failed", error.message);
            });
        }
        if (target?.kind === "channel") {
          const channel = channelsRef.current.find((c) => c.id === target.channelId);
          if (channel) {
            setServerIndicators((prev) => new Set(prev).add(channel.server_id));
          }
          scheduleMentionRefresh();
        }
        if (n.type === "mention" && target) {
          alertMention(n.title, n.body ?? undefined, target);
        } else {
          notifyUser(n.title, n.body ?? undefined, target ?? undefined);
        }
      })
      .subscribe();

    const friendSub = supabase
      .channel(`friends:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, () => void loadFriendships(userId))
      .subscribe();

    const notesSub = supabase
      .channel(`notes:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notes", filter: `user_id=eq.${userId}` }, (payload) => {
        if (payload.eventType === "DELETE") {
          const gone = payload.old as { id: string };
          setNotes((prev) => prev.filter((n) => n.id !== gone.id));
          return;
        }
        const row = payload.new as Note;
        setNotes((prev) => {

          const without = prev.filter(
            (n) => n.id !== row.id && !(n.id.startsWith("opt-") && n.content === row.content && (n.attachment_url ?? null) === (row.attachment_url ?? null)),
          );
          const next = [...without, row].sort((a, b) => a.created_at.localeCompare(b.created_at));
          const { messages: windowed, trimmed } = trimToLatestWindow(next);
          if (trimmed) setNotesHasMore(true);
          return windowed;
        });
      })
      .subscribe();

    return () => {
      void notifSub.unsubscribe();
      void friendSub.unsubscribe();
      void notesSub.unsubscribe();
    };
  }, [userId, configured, loadFriendships, scheduleMentionRefresh]);

  // Catalyst counts follow only this user's servers plus their own grants.
  // This used to be one unfiltered server_catalysts subscription, and that
  // table is world-readable — so every purchase or grant by anyone, anywhere
  // fanned out to every connected client and refetched here.
  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const reload = () => void refreshCatalysts(serversRef.current.map((s) => s.id), userId);
    const ch = supabase.channel(`catalysts:${userId}`);
    for (const s of serversRef.current) {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "server_catalysts", filter: `server_id=eq.${s.id}` },
        reload,
      );
    }
    ch.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "server_catalysts", filter: `user_id=eq.${userId}` },
      reload,
    );
    ch.subscribe();
    return () => { void ch.unsubscribe(); };
  }, [userId, configured, servers.map((s) => s.id).join(","), refreshCatalysts]);

  useEffect(() => {
    if (!activeChannelId || !configured || !userId) return;
    liveFeedDownRef.current = false;
    void loadMessages(activeChannelId);
    const supabase = getSupabaseClient();
    // Self-healing live feed. Each subscription gets its own topic: reusing
    // the bare name while the previous instance was still leaving let that
    // leave tear the new one down, so after a reload (e.g. returning to the
    // tab) messages stopped arriving until you switched conversations. A
    // dropped or timed-out channel now resubscribes and catches up.
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sub: RealtimeChannel;
    const connect = () => {
    sub = supabase
      .channel(`msg:${activeChannelId}:${Math.random().toString(36).slice(2, 10)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `channel_id=eq.${activeChannelId}` },
        (payload) => {
          const msg = payload.new as Message;

          if (activeChannelRef.current !== activeChannelId) return;
          void resolveLiveAuthor(msg.author_id).then((author) => {
            if (activeChannelRef.current !== activeChannelId) return;
            setMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              const withoutDupes = prev.filter(
                (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
              );
              // Never drop a live message: when the author lookup fails the
              // row still renders (the name falls back to "Unknown") and the
              // author fills in on the next reload.
              return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
            });
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "messages" },
        (payload) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setMessages((prev) => prev.filter((m) => m.id !== id));
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `channel_id=eq.${activeChannelId}` },
        (payload) => {
          const updated = payload.new as Message;

          if (activeChannelRef.current !== activeChannelId) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
          );
        },
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          liveFeedDownRef.current = false;
          // Rejoined after a drop: fetch whatever arrived while we were gone.
          if (attempt > 0) void loadMessages(activeChannelId);
          attempt = 0;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          liveFeedDownRef.current = true;
          void supabase.removeChannel(sub);
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
        }
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      void supabase.removeChannel(sub);
    };
  }, [activeChannelId, configured, userId, loadMessages, resolveLiveAuthor]);

  useEffect(() => {
    if (!activeDmThreadId || !configured || !userId) return;
    liveFeedDownRef.current = false;
    void loadDmMessages(activeDmThreadId);
    const supabase = getSupabaseClient();
    // Self-healing live feed. Each subscription gets its own topic: reusing
    // the bare name while the previous instance was still leaving let that
    // leave tear the new one down, so after a reload (e.g. returning to the
    // tab) messages stopped arriving until you switched conversations. A
    // dropped or timed-out channel now resubscribes and catches up.
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sub: RealtimeChannel;
    const connect = () => {
    sub = supabase
      .channel(`dm:${activeDmThreadId}:${Math.random().toString(36).slice(2, 10)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_messages", filter: `thread_id=eq.${activeDmThreadId}` },
        (payload) => {
          const msg = payload.new as DmMessage;

          if (msg.thread_id !== activeDmRef.current) return;
          void resolveLiveAuthor(msg.author_id).then((author) => {
            if (msg.thread_id !== activeDmRef.current) return;
            setDmMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              const withoutDupes = prev.filter(
                (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
              );
              // Never drop a live message: when the author lookup fails the
              // row still renders (the name falls back to "Unknown") and the
              // author fills in on the next reload.
              return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
            });
            bumpDmThreadActivity(msg.thread_id, msg.created_at);
            if (msg.author_id !== userId) {
              // Same fallback as the row above: a failed lookup must not
              // swallow the unread badge or the notification either.
              const effectiveAuthor = author ?? fallbackAuthor(msg.author_id);

              if (isAppInBackground()) {
                // Tab hidden or app unfocused: this message was NOT seen.
                // Never mark it read — count it unread so the badge (and a
                // refresh) keeps it. The alert below still fires through the
                // background rule.
                setDmUnreadMap((prev) => {
                  const next = new Map(prev);
                  const cur = next.get(msg.thread_id);
                  next.set(msg.thread_id, {
                    friend: effectiveAuthor,
                    count: (cur?.count ?? 0) + 1,
                    latestAt: msg.created_at,
                  });
                  return next;
                });
              } else {
                void markDmReadNow(msg.thread_id);
              }
              alertIncomingDm(
                displayName(effectiveAuthor),
                msg.content.slice(0, 120) || undefined,
                profileRef.current,
                msg.thread_id,
              );
            }
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "dm_messages" },
        (payload) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setDmMessages((prev) => prev.filter((m) => m.id !== id));
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "dm_messages", filter: `thread_id=eq.${activeDmThreadId}` },
        (payload) => {
          const updated = payload.new as DmMessage;
          setDmMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
          );
        },
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          liveFeedDownRef.current = false;
          // Rejoined after a drop: fetch whatever arrived while we were gone.
          if (attempt > 0) void loadDmMessages(activeDmThreadId);
          attempt = 0;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          liveFeedDownRef.current = true;
          void supabase.removeChannel(sub);
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
        }
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      void supabase.removeChannel(sub);
    };
  }, [activeDmThreadId, configured, userId, loadDmMessages, bumpDmThreadActivity, resolveLiveAuthor]);

  useEffect(() => {
    if (!activeGroupChatId || !configured || !userId) return;
    liveFeedDownRef.current = false;
    void loadGroupMessages(activeGroupChatId);
    const supabase = getSupabaseClient();
    // Self-healing live feed. Each subscription gets its own topic: reusing
    // the bare name while the previous instance was still leaving let that
    // leave tear the new one down, so after a reload (e.g. returning to the
    // tab) messages stopped arriving until you switched conversations. A
    // dropped or timed-out channel now resubscribes and catches up.
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sub: RealtimeChannel;
    const connect = () => {
    sub = supabase
      .channel(`group:${activeGroupChatId}:${Math.random().toString(36).slice(2, 10)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "group_messages", filter: `group_id=eq.${activeGroupChatId}` },
        (payload) => {
          const msg = payload.new as GroupMessage;

          if (msg.group_id !== activeGroupRef.current) return;
          if (document.visibilityState === "visible") {
            clearGroupUnread(msg.group_id);
            void markGroupReadNow(msg.group_id);
          }
          if (msg.author_id == null) {
            setGroupMessages((prev) =>
              prev.some((m) => m.id === msg.id) ? prev : [...prev, { ...msg }],
            );
            return;
          }
          void resolveLiveAuthor(msg.author_id).then((author) => {
            if (msg.group_id !== activeGroupRef.current) return;
            setGroupMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              const withoutDupes = prev.filter(
                (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
              );
              // Never drop a live message: when the author lookup fails the
              // row still renders (the name falls back to "Unknown") and the
              // author fills in on the next reload.
              return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
            });
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "group_messages" },
        (payload) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setGroupMessages((prev) => prev.filter((m) => m.id !== id));
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "group_messages", filter: `group_id=eq.${activeGroupChatId}` },
        (payload) => {
          const updated = payload.new as GroupMessage;
          setGroupMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
          );
        },
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          liveFeedDownRef.current = false;
          // Rejoined after a drop: fetch whatever arrived while we were gone.
          if (attempt > 0) void loadGroupMessages(activeGroupChatId);
          attempt = 0;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          liveFeedDownRef.current = true;
          void supabase.removeChannel(sub);
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
        }
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      void supabase.removeChannel(sub);
    };
  }, [activeGroupChatId, configured, userId, loadGroupMessages, resolveLiveAuthor]);

  // Postgres Changes is delivered on the Realtime server's CDC poll (about a
  // second), so the live feed alone still feels late. A database trigger also
  // broadcasts each insert on a private per-conversation topic; that arrives
  // over the already-open websocket immediately. CDC and the 100 ms poll stay
  // as fallbacks, and every path dedupes by message id.
  useEffect(() => {
    if (!configured || !userId) return;
    let topic: string | null = null;
    let kind: "channel" | "dm" | "group" | null = null;
    if (viewMode === "space" && activeChannelId) {
      topic = `messages:ch:${activeChannelId}`;
      kind = "channel";
    } else if (viewMode === "dm" && activeDmThreadId) {
      topic = `messages:dm:${activeDmThreadId}`;
      kind = "dm";
    } else if (viewMode === "group" && activeGroupChatId) {
      topic = `messages:group:${activeGroupChatId}`;
      kind = "group";
    }
    if (!topic || !kind) return;

    const channelTopic = topic;
    const supabase = getSupabaseClient();
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sub: RealtimeChannel;
    const connect = () => {
      if (disposed) return;
      const channel = supabase.channel(channelTopic, {
        config: { private: true, broadcast: { self: false } },
      });
      sub = channel;
      channel.on("broadcast", { event: "INSERT" }, ({ payload }) => {
        const data = payload as { record?: Record<string, unknown>; author?: Profile | null };
        const record = data.record;
        if (!record || typeof record.id !== "string") return;
        const author = data.author ?? null;
        if (kind === "channel") {
          if (activeChannelRef.current !== activeChannelId) return;
          const row = record as unknown as Message;
          if (row.channel_id !== activeChannelId) return;
          setMessages((prev) => appendLiveMessage(prev, row, author));
          return;
        }
        if (kind === "dm") {
          if (activeDmRef.current !== activeDmThreadId) return;
          const row = record as unknown as DmMessage;
          if (row.thread_id !== activeDmThreadId) return;
          setDmMessages((prev) => appendLiveMessage(prev, row, author));
          return;
        }
        if (activeGroupRef.current !== activeGroupChatId) return;
        const row = record as unknown as GroupMessage;
        if (row.group_id !== activeGroupChatId) return;
        setGroupMessages((prev) => appendLiveMessage(prev, row, author));
        setGroupChats((prev) => prev.map((g) => (g.id === row.group_id ? { ...g, last_message_at: row.created_at } : g)));
      });
      channel.subscribe((status) => {
        if (disposed || sub !== channel) return;
        if (status === "SUBSCRIBED") {
          attempt = 0;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void supabase.removeChannel(channel);
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
        }
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      void supabase.removeChannel(sub);
    };
  }, [configured, userId, viewMode, activeChannelId, activeDmThreadId, activeGroupChatId]);

  useEffect(() => {
    if (!userId || !configured || groupChats.length === 0) return;
    const supabase = getSupabaseClient();
    // One channel with a binding per group, not one channel per group:
    // N groups used to hold N sockets for the same table.
    const ch = supabase.channel(`gcm:${userId}`);
    for (const g of groupChats) {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_chat_members", filter: `group_id=eq.${g.id}` },
        () => void loadGroupChats(userId),
      );
    }
    ch.subscribe();
    return () => { void ch.unsubscribe(); };
  }, [userId, configured, groupChats.map((g) => g.id).join(","), loadGroupChats]);

  useEffect(() => {
    if (!activeServerId || !configured) {
      setCustomEmojiMap({});
      return;
    }
    void loadCustomEmoji(activeServerId);
  }, [activeServerId, configured, loadCustomEmoji]);

  useEffect(() => {
    if (!activeServerId || !configured) return;
    const supabase = getSupabaseClient();
    // Those tables aren't in the Realtime publication (table change feeds on
    // a 13,000-member space were most of the database timeouts), so a
    // statement-level trigger sends one "roster" ping per change (0189).
    // Pings are coalesced: a burst of joins becomes one refresh.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const MIN_GAP_MS = 4000;
    const refresh = () => {
      if (timer) return;
      const wait = Math.max(300, last + MIN_GAP_MS - Date.now());
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        setRosterVersion((v) => v + 1);
        void loadServerDetails(activeServerId, { refreshMembers: true });
      }, wait);
    };
    const sub = supabase
      .channel(`server-roster:${activeServerId}`, { config: { broadcast: { self: true } } })
      .on("broadcast", { event: "roster" }, refresh)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(sub);
    };
  }, [activeServerId, configured, loadServerDetails]);

  useEffect(() => {
    if (!userId || !configured || groupChats.length === 0) {
      setGroupCallCounts(new Map());
      return;
    }
    const supabase = getSupabaseClient();
    const loadCounts = async () => {
      const ids = groupChats.map((g) => g.id);
      const { data } = await supabase.from("group_call_presence").select("group_id").in("group_id", ids);
      const counts = new Map<string, number>();
      (data ?? []).forEach((r: { group_id: string }) => {
        counts.set(r.group_id, (counts.get(r.group_id) ?? 0) + 1);
      });
      setGroupCallCounts(counts);
    };
    void loadCounts();
    // Same consolidation as the member watcher above: one channel, a binding
    // per group, instead of a socket per group.
    const ch = supabase.channel(`gcp:${userId}`);
    for (const g of groupChats) {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_call_presence", filter: `group_id=eq.${g.id}` },
        () => void loadCounts(),
      );
    }
    ch.subscribe();
    return () => { void ch.unsubscribe(); };
  }, [userId, configured, groupChats.map((g) => g.id).join(",")]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const sub = supabase
      .channel(`profile:${userId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${userId}` },
        (payload) => {
          // Single writer for own-profile updates (a second subscription
          // used to refetch the whole row here too — double work per event).
          // Keep the 5-minute cache coherent as well so a later loadProfile
          // never flashes the pre-update row.
          let updated = payload.new as Profile;
          // An echo of an older write, landing after a newer status was picked
          // here: keep the newer status. (A change made on another device more
          // than a few seconds later still comes through.)
          const mine = lastStatusWriteRef.current;
          if (mine && Date.now() - mine.at < 10_000 && updated.status !== mine.status) {
            const current = profileRef.current;
            updated = {
              ...updated,
              status: current?.status ?? mine.status,
              preferred_status: current?.preferred_status ?? preferredStatusRef.current,
            };
          }
          patchProfileInState(updated);
          setCache(`profile:${userId}`, updated);
          // Status picked on another device (phone, desktop): show it here too.
          const chosen = updated.preferred_status;
          if (chosen && chosen !== preferredStatusRef.current) {
            preferredStatusRef.current = chosen;
            autoAwayRef.current = false;
            void trackPresence(chosen);
          }
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured, patchProfileInState, trackPresence]);

  // Everyone whose profile is on screen: friends, the open space's members and
  // group-chat members. One `id=eq` binding per person used to cost Realtime a
  // subscription row each (~75 per user), and checking every profile write
  // against thousands of them timed its database pool out.
  const watchedProfileIdsKey = (() => {
    const ids = new Set<string>();
    for (const f of friends) ids.add(f.id);
    for (const m of members) ids.add(m.user_id);
    for (const g of groupChats) for (const m of g.members ?? []) ids.add(m.id);
    // DM partners who aren't friends, and anyone with a message on screen,
    // so their name, avatar, banner and bio update live too.
    for (const t of dmThreads) if (t.friend?.id) ids.add(t.friend.id);
    for (const m of messages) if (m.author_id) ids.add(m.author_id);
    for (const m of dmMessages) if (m.author_id) ids.add(m.author_id);
    for (const m of groupMessages) if (m.author_id) ids.add(m.author_id);
    if (userId) ids.delete(userId);
    return [...ids].sort().join(",");
  })();
  useEffect(() => {
    if (!userId || !configured || watchedProfileIdsKey === "") return;
    const supabase = getSupabaseClient();
    // Realtime rejects an `in` filter over 100 values.
    const ids = watchedProfileIdsKey.split(",");
    let disposed = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retryTimer: number | undefined;
    let attempt = 0;
    const join = () => {
      if (disposed) return;
      if (channel) void supabase.removeChannel(channel);
      const ch = supabase.channel(`watched-profiles:${userId}:${Date.now()}`);
      channel = ch;
      // Realtime indexes each filter, and Postgres caps an index row at
      // 2704 bytes. 100 ids (~3.7 KB) failed every subscription, and the
      // rejoin loop retried it forever; 50 ids is about 1.9 KB.
      const CHUNK = 50;
      for (let i = 0; i < ids.length; i += CHUNK) {
        ch.on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "profiles", filter: `id=in.(${ids.slice(i, i + CHUNK).join(",")})` },
          (payload) => patchProfileInState(payload.new as Profile),
        );
      }
      ch.subscribe((status) => {
        if (disposed || channel !== ch) return;
        if (status === "SUBSCRIBED") {
          attempt = 0;
        } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") && retryTimer === undefined) {
          // Rejoin rather than silently going stale until a reload.
          const delay = Math.min(30_000, 2_000 * 2 ** attempt) + Math.random() * 1_000;
          attempt += 1;
          retryTimer = window.setTimeout(() => { retryTimer = undefined; join(); }, delay);
        }
      });
    };
    // Debounce: the id set changes as messages load; don't churn the channel.
    const start = window.setTimeout(join, 500);
    return () => {
      disposed = true;
      window.clearTimeout(start);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, configured, watchedProfileIdsKey, patchProfileInState]);

  useEffect(() => {
    if (!profile) return;
    preferredStatusRef.current = profile.preferred_status ?? profile.status;
  }, [profile?.id, profile?.preferred_status, profile?.status]);

  useEffect(() => {
    if (!userId || !profile || !configured) return;
    const preferred = profile.preferred_status ?? profile.status;
    preferredStatusRef.current = preferred;
    if (profile.status === "offline" && preferred !== "offline") {
      void setLiveStatus(preferred);
    }
  }, [userId, profile?.id, configured, setLiveStatus]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const sub = supabase
      .channel(`reactions:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_reactions" },
        (payload) => {
          const r = payload.new as MessageReaction;
          setMessageReactions((prev) =>
            prev.some((x) => x.id === r.id) ? prev : [...prev, r],
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "message_reactions" },
        (payload) => {
          const old = payload.old as { id?: string };
          if (old.id) setMessageReactions((prev) => prev.filter((r) => r.id !== old.id));
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const sub = supabase
      .channel(`dm-unread:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_messages" },
        (payload) => {
          const msg = payload.new as DmMessage;
          const inActiveDmChat =
            viewModeRef.current === "dm" && activeDmRef.current === msg.thread_id;

          // The always-on feed also paints the open thread. This is the path
          // that still delivers instantly while a conversation's own channel
          // is being torn down and re-subscribed during a switch.
          if (inActiveDmChat) {
            void resolveLiveAuthor(msg.author_id).then((author) => {
              if (viewModeRef.current !== "dm" || activeDmRef.current !== msg.thread_id) return;
              setDmMessages((prev) => {
                if (prev.some((m) => m.id === msg.id)) return prev;
                const withoutDupes = prev.filter(
                  (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
                );
                return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
              });
              bumpDmThreadActivity(msg.thread_id, msg.created_at);
            });
          }

          if (msg.author_id === userId) return;
          if (inActiveDmChat) return;
          // An ignored message request stays silent.
          if (dmThreadsRef.current.some((t) => t.id === msg.thread_id && t.request_ignored_at && !t.accepted_at)) return;

          void (async () => {
            const author = await resolveLiveAuthor(msg.author_id);
            if (!author) return;
            // A new message from them brings a closed DM row back, with history.
            setClosedDmFriendIds((prev) => {
              if (!prev.includes(author.id)) return prev;
              const next = prev.filter((id) => id !== author.id);
              try {
                window.localStorage.setItem(CLOSED_DMS_PREFIX + userId, JSON.stringify(next));
              } catch {
                // Non-fatal: the row is back for this session regardless.
              }
              return next;
            });
            setDmUnreadMap((prev) => {
              const next = new Map(prev);
              const cur = next.get(msg.thread_id);
              next.set(msg.thread_id, {
                friend: author,
                count: (cur?.count ?? 0) + 1,
                latestAt: msg.created_at,
              });
              return next;
            });
            bumpDmThreadActivity(msg.thread_id, msg.created_at);
            if (!dmThreadsRef.current.some((t) => t.id === msg.thread_id)) {

              void loadDmThreads(userId);
            }
            alertIncomingDm(
              displayName(author),
              msg.content.slice(0, 120) || undefined,
              profileRef.current,
              msg.thread_id,
            );
          })();
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured, bumpDmThreadActivity, loadDmThreads, resolveLiveAuthor]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();

    const isMine = (userIdCol: string | undefined) =>
      userId !== undefined && userIdCol !== undefined && userIdCol === userId;
    const sub = supabase
      .channel(`read-sync:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_thread_reads" },
        (payload) => {
          const p = payload.new as { user_id?: string };
          if (isMine(p.user_id)) void seedUnread(userId);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "dm_thread_reads" },
        (payload) => {
          const p = payload.new as { user_id?: string };
          if (isMine(p.user_id)) void seedUnread(userId);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "group_chat_members" },
        (payload) => {
          const p = payload.new as { user_id?: string };
          if (isMine(p.user_id)) void seedUnread(userId);
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured, seedUnread]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const sub = supabase
      .channel(`msg-notify:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const msg = payload.new as Message;
          const channel = channelsRef.current.find((c) => c.id === msg.channel_id);
          const viewingChannel =
            viewModeRef.current === "space" && activeChannelRef.current === msg.channel_id;

          // Always-on second delivery path for the open channel. The
          // per-channel feed handles the same insert; the message id makes
          // that idempotent, and this path survives a channel switch.
          if (viewingChannel) {
            void resolveLiveAuthor(msg.author_id).then((author) => {
              if (viewModeRef.current !== "space" || activeChannelRef.current !== msg.channel_id) return;
              setMessages((prev) => {
                if (prev.some((m) => m.id === msg.id)) return prev;
                const withoutDupes = prev.filter(
                  (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
                );
                return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
              });
            });
          }

          if (msg.author_id === userId) return;
          // Read in place: keep the shared read cursor level so phones and
          // other tabs don't light this channel up.
          if (viewingChannel && typeof document !== "undefined" && document.visibilityState === "visible") {
            void supabase.rpc("mark_channel_read", { p_channel_id: msg.channel_id }).then(() => undefined);
          }
          if (channel && !viewingChannel) {
            setChannelUnreadMap((prev) => {
              const next = new Map(prev);
              next.set(msg.channel_id, (next.get(msg.channel_id) ?? 0) + 1);
              return next;
            });
            setServerIndicators((prev) => new Set(prev).add(channel.server_id));
          }
          if (msg.mentions?.includes(userId)) return;
          if (!channel) return;
          // Per-space setting (0230/0231): only "Everything" notifies for
          // every message; mentions come through the notifications feed.
          const notify = spaceNotifyRef.current.get(channel.server_id);
          if (!notify || notify.level !== "all") return;
          if (notify.muted_until && new Date(notify.muted_until).getTime() > Date.now()) return;
          void resolveLiveAuthor(msg.author_id).then((author) => {
            if (!author) return;
            notifyUser(
              `#${channel.name}`,
              `${displayName(author)}: ${msg.content.slice(0, 120)}`,
              { kind: "channel", channelId: msg.channel_id },
            );
          });
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured, resolveLiveAuthor]);

  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    const sub = supabase
      .channel(`group-notify:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "group_messages" },
        (payload) => {
          const msg = payload.new as GroupMessage;
          const activeGroup =
            viewModeRef.current === "group" && activeGroupRef.current === msg.group_id;

          // Always-on second delivery path for the open group. The group's own
          // channel handles the same insert; the message id makes it
          // idempotent, and this path survives a channel switch.
          if (activeGroup) {
            if (msg.author_id == null) {
              setGroupMessages((prev) =>
                prev.some((m) => m.id === msg.id) ? prev : [...prev, { ...msg }],
              );
            } else {
              void resolveLiveAuthor(msg.author_id).then((author) => {
                if (viewModeRef.current !== "group" || activeGroupRef.current !== msg.group_id) return;
                setGroupMessages((prev) => {
                  if (prev.some((m) => m.id === msg.id)) return prev;
                  const withoutDupes = prev.filter(
                    (m) => !(m.id.startsWith("opt-") && matchesOptimisticRow(m, msg)),
                  );
                  return [...withoutDupes, { ...msg, author: author ?? fallbackAuthor(msg.author_id) }];
                });
              });
            }
          }

          if (msg.author_id === userId) return;
          if (msg.mentions?.includes(userId)) return;
          const group = groupChatsRef.current.find((g) => g.id === msg.group_id);
          if (!group) return;

          if (activeGroup && document.visibilityState === "visible") {
            clearGroupUnread(msg.group_id);
            void markGroupReadNow(msg.group_id);
          } else {
            setGroupUnreadMap((prev) => {
              const next = new Map(prev);
              next.set(msg.group_id, (next.get(msg.group_id) ?? 0) + 1);
              return next;
            });
          }
        },
      )
      .subscribe();
    return () => { void sub.unsubscribe(); };
  }, [userId, configured, resolveLiveAuthor]);

  const signIn = useCallback(async (email: string, password: string, turnstileToken?: string | null) => {
    // Pre-gate: per-IP/email rate limit + VPN/proxy check (login only —
    // saved sessions and active sessions are never re-checked). Flagged egress
    // answers TURNSTILE_REQUIRED and the caller re-runs us with a token.
    try {
      // A restriction this device is still serving travels with the attempt.
      const held = await readRestriction();
      const gate = await apiFetch("/api/auth/login-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          ...(turnstileToken ? { turnstileToken } : {}),
          ...(held ? { nr: held.token } : {}),
        }),
      });
      if (!gate.ok) {
        const json = (await gate.json().catch(() => null)) as { error?: string; code?: string } | null;
        await rememberRestriction(json);
        // Control-flow sentinel: the auth screen reveals the Turnstile widget
        // and resubmits. Never shown to the user.
        if (json?.code === "TURNSTILE_REQUIRED") return TURNSTILE_REQUIRED;
        return json?.error ?? "Sign-in is temporarily blocked. Try again later.";
      }
    } catch {
      // Fail-open on network error here: the server gate itself is
      // fail-closed when reachable, but a client that can't reach the
      // API at all can't sign in anyway.
    }
    // No signOut()/resetSupabaseClient() before the attempt. auth-js
    // 2.108.2's signOut always issues an admin revoke — even for scope
    // "local" — so tearing down first revoked the OUTGOING account's
    // server session: its saved refresh token died, switching back to it
    // demanded the password again, and because the teardown ran before
    // the password was ever checked, one failed attempt also signed you
    // out of the account you were already using. A wrong password now has
    // zero side effects; on success signInWithPassword swaps the session
    // and the userId effect reloads the profile for the new user.
    // New IP address: the right password from somewhere this account hasn't
    // signed in from waits for the owner to authorise it from an email
    // (api/auth/ip-check). A wrong password passes this and fails below.
    try {
      const ipGate = await apiFetch("/api/auth/ip-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!ipGate.ok) {
        const json = (await ipGate.json().catch(() => null)) as { error?: string } | null;
        return json?.error ?? "Sign-in is temporarily blocked. Try again later.";
      }
    } catch {
      // Couldn't reach it: as with the gate above, don't strand the person.
    }
    const { data, error } = await getSupabaseClient().auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) return mapAuthError(error.message);
    if (data.session) rememberSession(data.session);
    await refreshMfaStatus();
    return null;
  }, [refreshMfaStatus, rememberSession]);

  const signUp = useCallback(async (email: string, password: string, username: string, referralCode?: string | null, turnstileToken?: string | null, birthdate?: string | null): Promise<SignUpResult> => {
    const supabase = getSupabaseClient();
    const normalized = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    const displayNameVal = username.trim();
    const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;

    try {
      const held = await readRestriction();
      const checkRes = await apiFetch("/api/auth/signup-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          username: normalized,
          ...(turnstileToken ? { turnstileToken } : {}),
          ...(held ? { nr: held.token } : {}),
        }),
      });
      if (!checkRes.ok) {
        // Parsed defensively. The gate answers JSON, but the things in front
        // of it — an edge runtime timing out, a proxy 502, a WAF challenge —
        // answer HTML, and `.json()` throwing on that used to fall through to
        // the catch below and report a connection problem to someone whose
        // connection was fine. The status is what we actually know, so say
        // something true from it when there is no message to quote.
        const json = (await checkRes.json().catch(() => null)) as { error?: string } | null;
        await rememberRestriction(json);
        if (json?.error) return { error: json.error };
        if (checkRes.status === 429) {
          return { error: "Too many sign-up attempts from your network. Try again later." };
        }
        if (checkRes.status >= 500) {
          return { error: "Sign-up is temporarily unavailable. Please try again in a few minutes." };
        }
        return { error: "Account creation is not allowed right now." };
      }
    } catch {
      // Only a genuine transport failure reaches here now, so the connection
      // advice is finally accurate when it is given.
      return { error: "We couldn't reach Disband to check this sign-up. Check your connection and try again." };
    }

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: redirectTo,
        data: {
          username: normalized,
          display_name: displayNameVal,

          ...(birthdate ? { birthdate } : {}),
          ...(referralCode ? { referral_code: referralCode } : {}),
          // Sign-up can't complete without agreeing, so the consent popup
          // has nothing to ask a brand-new account.
          tos_version: TOS_VERSION,
        },
      },
    });

    if (error) {
      return { error: mapProfileError(mapAuthError(error.message), error.code) };
    }

    if (data.session) {
      rememberSession(data.session);
      const { error: profileError } = await supabase.rpc("complete_signup_profile", {
        p_username: normalized,
        p_display_name: displayNameVal,
      });
      if (profileError) return { error: mapProfileError(profileError.message, profileError.code) };
      return { error: null, needsEmailConfirmation: false };
    }

    return { error: null, needsEmailConfirmation: true };
  }, [rememberSession]);

  // --- Anonymous (throwaway) accounts --------------------------------------
  // The 16-digit number is the credential. Registration and login both return
  // a server-minted session, which we install with setSession so the normal
  // auth-state effect loads the profile/servers/etc. exactly like a password
  // sign-in.
  const registerAnonymousAccount = useCallback(
    async (tier: AnonTier, turnstileToken?: string | null): Promise<AnonAuthResult> => {
      try {
        const res = await apiFetch("/api/auth/anon/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tier, ...(turnstileToken ? { turnstileToken } : {}) }),
        });
        const json = (await res.json().catch(() => null)) as AnonAuthResult | null;
        if (!res.ok) {
          if (json?.code === TURNSTILE_REQUIRED) return { code: TURNSTILE_REQUIRED, error: json.error };
          return { error: json?.error ?? "Could not create the account. Try again." };
        }
        // Deliberately NOT signing in here: the caller has to show the account
        // number once, and setting the session would swap the whole app shell
        // in and unmount the reveal. The session rides along in the result and
        // is installed by adoptAnonymousSession once the user confirms.
        return json ?? { error: "Could not create the account. Try again." };
      } catch {
        return { error: "We couldn't reach Disband. Check your connection and try again." };
      }
    },
    [],
  );

  const adoptAnonymousSession = useCallback(
    async (payload: AnonSessionPayload): Promise<string | null> => {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.setSession(payload);
      if (error || !data.session) return "Sign-in failed. Try again.";
      rememberSession(data.session);
      await refreshMfaStatus();
      return null;
    },
    [refreshMfaStatus, rememberSession],
  );

  const loginAnonymousAccount = useCallback(
    async (accountNumber: string, turnstileToken?: string | null): Promise<AnonAuthResult> => {
      try {
        const res = await apiFetch("/api/auth/anon/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            number: normalizeAccountNumber(accountNumber),
            ...(turnstileToken ? { turnstileToken } : {}),
          }),
        });
        const json = (await res.json().catch(() => null)) as AnonAuthResult | null;
        if (!res.ok) {
          if (json?.code === TURNSTILE_REQUIRED) return { code: TURNSTILE_REQUIRED, error: json.error };
          return { error: json?.error ?? "Could not sign in. Try again." };
        }
        if (json?.status === "expired") return json;
        if (json?.session) {
          const { error } = await getSupabaseClient().auth.setSession(json.session);
          if (error) return { error: "Sign-in failed. Try again." };
          return { ok: true };
        }
        return { error: "Could not sign in. Try again." };
      } catch {
        return { error: "We couldn't reach Disband. Check your connection and try again." };
      }
    },
    [],
  );

  const exportAnonymousData = useCallback(
    async (accountNumber: string, turnstileToken?: string | null): Promise<AnonAuthResult> => {
      try {
        const res = await apiFetch("/api/auth/anon/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            number: normalizeAccountNumber(accountNumber),
            ...(turnstileToken ? { turnstileToken } : {}),
          }),
        });
        if (!res.ok) {
          const json = (await res.json().catch(() => null)) as AnonAuthResult | null;
          if (json?.code === TURNSTILE_REQUIRED) return { code: TURNSTILE_REQUIRED, error: json.error };
          return { error: json?.error ?? "Could not prepare your download. Try again." };
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `disband-anonymous-export-${normalizeAccountNumber(accountNumber).slice(-4)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        return { ok: true };
      } catch {
        return { error: "We couldn't reach Disband. Check your connection and try again." };
      }
    },
    [],
  );

  const purgeAnonymousAccount = useCallback(
    async (accountNumber: string, turnstileToken?: string | null): Promise<AnonAuthResult> => {
      try {
        const res = await apiFetch("/api/auth/anon/purge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            number: normalizeAccountNumber(accountNumber),
            ...(turnstileToken ? { turnstileToken } : {}),
          }),
        });
        const json = (await res.json().catch(() => null)) as AnonAuthResult | null;
        if (!res.ok) {
          if (json?.code === TURNSTILE_REQUIRED) return { code: TURNSTILE_REQUIRED, error: json.error };
          return { error: json?.error ?? "Could not purge the account. Try again." };
        }
        return { ok: true, purged: true };
      } catch {
        return { error: "We couldn't reach Disband. Check your connection and try again." };
      }
    },
    [],
  );

  const requestAccountDeletion = useCallback(async (): Promise<{ ok?: boolean; error?: string; instant?: boolean; cancel_until?: string; purge_at?: string }> => {
    try {
      const res = await apiFetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) return { error: (json?.error as string) ?? "Could not start deletion. Try again." };
      return { ok: true, instant: json?.instant as boolean, cancel_until: json?.cancel_until as string, purge_at: json?.purge_at as string };
    } catch {
      return { error: "We couldn't reach Disband. Check your connection and try again." };
    }
  }, []);

  const cancelAccountDeletion = useCallback(async (): Promise<{ ok?: boolean; error?: string }> => {
    try {
      const res = await apiFetch("/api/account/cancel-deletion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) return { error: (json?.error as string) ?? "Could not cancel deletion." };
      // Reload so the pending-deletion state clears everywhere immediately.
      await refreshProfile();
      return { ok: true };
    } catch {
      return { error: "We couldn't reach Disband. Check your connection and try again." };
    }
  }, [refreshProfile]);

  // Auto-cancel a pending deletion if the owner logs back in within the
  // 24-hour window (see migration 0126).
  const cancelDeletionInFlight = useRef(false);
  useEffect(() => {
    const profileAny = profile as {
      deletion_requested_at?: string | null;
      deletion_cancel_until?: string | null;
    } | null;
    if (!profileAny?.deletion_requested_at || !profileAny?.deletion_cancel_until) return;
    if (cancelDeletionInFlight.current) return;
    if (Date.parse(profileAny.deletion_cancel_until) <= Date.now()) return;
    cancelDeletionInFlight.current = true;
    void cancelAccountDeletion().finally(() => {
      cancelDeletionInFlight.current = false;
    });
  }, [profile]);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: getAuthRedirectUrl("/reset-password"),
    });
    return error ? mapAuthError(error.message) : null;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await getSupabaseClient().auth.updateUser({ password });
    return error ? mapAuthError(error.message) : null;
  }, []);

  const signOut = useCallback(async () => {
    signingOutRef.current = true;
    if (userId) {
      try { window.localStorage.removeItem(BOOT_SNAPSHOT_PREFIX + userId); } catch { /* ignore */ }
      await getSupabaseClient().from("profiles").update({ status: "offline", listening: null, activity: null }).eq("id", userId);
    }
    // The server only revokes the session for a live access token, and the
    // client doesn't refresh on its own: renew a stale one first so signing
    // out really ends the session.
    try {
      const { data: current } = await getSupabaseClient().auth.getSession();
      const expiresAt = (current.session?.expires_at ?? 0) * 1000;
      if (current.session && expiresAt < Date.now() + 30_000) {
        await getSupabaseClient().auth.refreshSession();
      }
    } catch { /* signing out locally still happens below */ }
    await getSupabaseClient().auth.signOut({ scope: "local" });
    // Nothing that could sign this account back in stays in the browser.
    if (userId) {
      clearSavedRefreshToken(userId);
      clearSavedSessionTokens(userId);
      dropSavedSession(userId);
    }
    resetSupabaseClient();
    setProfile(null);
    setViewMode("home");
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);
    setNotes([]);
    setNotesHasMore(false);
    if (typeof window !== "undefined") {
      window.location.href = isTauri() ? "/app" : "/home";
    }
  }, [userId]);

  const switchAccount = useCallback(async (account: SavedSession) => {
    const supabase = getSupabaseClient();

    // 1. Bank the account we are leaving. Read the live session from the
    //    client rather than React state: storage is updated on every token
    //    rotation, state is not, and saving a retired refresh token here is
    //    what made switching back ask for a password.
    const { data: live } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const leaving = live.session ?? sessionRef.current;
    if (leaving) rememberSession(leaving);
    if (leaving?.user?.id === account.user_id) return null;

    // 2. Mint a session for the target on a throwaway client, so a rejected
    //    token can never disturb the account we are still signed in to.
    const candidates = [
      getSavedRefreshToken(account.user_id),
      getSavedSessionTokens(account.user_id)?.refresh_token ?? null,
    ].filter((t, i, all): t is string => !!t && all.indexOf(t) === i);

    let expired = candidates.length === 0;
    for (const token of candidates) {
      const result = await exchangeRefreshToken(token);
      if ("error" in result) {
        expired = expired || result.expired;
        continue;
      }
      if (result.session.user?.id !== account.user_id) continue;
      // The exchange already rotated the token: save the new one before
      // anything else can fail, or this account is lost for good.
      saveSwitchRefreshToken(account.user_id, result.session.refresh_token);

      // 3. Only now hand the known-good session to the real client.
      const { data, error } = await supabase.auth.setSession({
        access_token: result.session.access_token,
        refresh_token: result.session.refresh_token,
      });
      if (error || !data.session) {
        // Put the account we were on back exactly as it was.
        if (leaving) await supabase.auth.setSession({ access_token: leaving.access_token, refresh_token: leaving.refresh_token }).catch(() => undefined);
        return "Couldn't switch accounts. Check your connection and try again.";
      }
      resetRefreshState();
      setSession(data.session);
      rememberSession(data.session);
      return null;
    }

    if (expired) {
      // The server rejected every token we hold, so it is gone for good:
      // forget it and let the person sign in once more.
      clearSavedRefreshToken(account.user_id);
      clearSavedSessionTokens(account.user_id);
      return "This account was signed out. Sign in to it once more to keep it in the switcher.";
    }
    return "Couldn't reach Disband to switch accounts. Try again in a moment.";
  }, [rememberSession]);

  const updateProfile = useCallback(async (patch: Partial<Profile>) => {
    if (!userId || !profile) return "Not signed in";
    const payload = { ...patch };
    delete payload.show_owner_badge;
    delete payload.show_staff_badge;
    if (payload.username) payload.username = payload.username.trim().toLowerCase();
    if (payload.display_name) payload.display_name = payload.display_name.trim();
    if (typeof payload.bio === "string") {
      const bioErr = bioLengthError(payload.bio, maxBioLengthRef.current);
      if (bioErr) return bioErr;
    }
    if (payload.status !== undefined) {
      payload.preferred_status = payload.status;
      preferredStatusRef.current = payload.status;
      autoAwayRef.current = false;
      lastStatusWriteRef.current = { status: payload.status, at: Date.now() };
    }
    const optimistic = { ...profile, ...payload, updated_at: new Date().toISOString() };
    patchProfileInState(optimistic);
    // loadProfile below paints the cached row before the fresh one; keep that
    // cache on the new values, or the old status flashes back for a moment.
    setCache(`profile:${userId}`, optimistic);
    if (typeof payload.status === "string") {
      void trackPresence(payload.status);
    }
    try {
      // Ask for the row back. Signed out, or signed in as another account in a
      // different tab, the database changes nothing and reports no error, so
      // the app said "saved" and then put the old photo or status back.
      const save = () => getSupabaseClient().from("profiles").update(payload).eq("id", userId).select("id");
      let { data: saved, error } = await save();
      if (!error && !saved?.length) {
        const result = await refreshSessionOnce();
        if ("session" in result && (result.session as Session | null)?.user.id === userId) ({ data: saved, error } = await save());
      }
      if (error) {
        await loadProfile(userId);
        return mapProfileError(error.message, error.code);
      }
      if (!saved?.length) {
        await loadProfile(userId);
        return "That didn't save because this tab has been signed out. Refresh the page, then try again.";
      }
      await loadProfile(userId);
      return null;
    } catch (err) {
      await loadProfile(userId);
      return err instanceof Error ? friendlyMessage(err.message) : "Couldn't save your profile.";
    }
  }, [userId, profile, patchProfileInState, loadProfile, trackPresence]);

  // Record the space on screen as it stands, once its own rows are in (the
  // previous space's channels and roster linger until the new ones land).
  useEffect(() => {
    const serverId = activeServerId;
    if (!serverId || viewMode !== "space") return;
    if (channels.length === 0 || channels.some((c) => c.server_id !== serverId)) return;
    const prev = spaceSnapshotsRef.current.get(serverId);
    const ownMembers = members.length > 0 && members.every((m) => m.server_id === serverId);
    const ownRoles = serverRoles.length > 0 && serverRoles.every((r) => r.server_id === serverId);
    const channelIds = new Set(channels.map((c) => c.id));
    const effects: Record<string, ChannelEffects> = {};
    for (const [id, e] of Object.entries(channelEffects)) if (channelIds.has(id)) effects[id] = e;
    rememberRecent(spaceSnapshotsRef.current, serverId, {
      categories,
      channels,
      members: ownMembers ? members : prev?.members ?? [],
      membersHasMore: ownMembers ? membersHasMore : prev?.membersHasMore ?? false,
      roles: ownRoles ? serverRoles : prev?.roles ?? [],
      permissions: permissionsServerRef.current === serverId ? serverPermissions : prev?.permissions ?? null,
      channelEffects: Object.keys(effects).length > 0 ? effects : prev?.channelEffects ?? {},
      timeouts: serverTimeouts.filter((t) => t.server_id === serverId),
      bans: serverBans.filter((b) => b.server_id === serverId),
    }, SPACE_CACHE_LIMIT);
  }, [activeServerId, viewMode, categories, channels, members, membersHasMore, serverRoles, serverPermissions, channelEffects, serverTimeouts, serverBans]);

  // Record the channel on screen: its newest rows and their reactions.
  useEffect(() => {
    const channelId = activeChannelId;
    if (!channelId || viewMode !== "space" || messagesLoading) return;
    if (messages.length === 0 || messages.some((m) => m.channel_id !== channelId)) return;
    const settled = messages.filter((m) => !m.id.startsWith("opt-"));
    const rows = settled.slice(-CHANNEL_SNAPSHOT_ROWS);
    const ids = new Set(rows.map((m) => m.id));
    rememberRecent(channelSnapshotsRef.current, channelId, {
      messages: rows,
      hasMore: channelHasMore || rows.length < settled.length,
      reactions: messageReactions.filter((r) => r.context_type === "channel" && ids.has(r.message_id)),
    }, CHANNEL_CACHE_LIMIT);
  }, [activeChannelId, viewMode, messagesLoading, messages, channelHasMore, messageReactions]);

  // Another account's cached spaces, channels and DMs never show under this one.
  useEffect(() => {
    spaceSnapshotsRef.current.clear();
    channelSnapshotsRef.current.clear();
    dmSnapshotsRef.current.clear();
    channelPrefetchRef.current.clear();
    dmPrefetchedAtRef.current.clear();
  }, [userId]);

  // Record the DM on screen the same way.
  useEffect(() => {
    const threadId = activeDmThreadId;
    if (!threadId || viewMode !== "dm" || dmLoading) return;
    if (dmMessages.length === 0 || dmMessages.some((m) => m.thread_id !== threadId)) return;
    const settled = dmMessages.filter((m) => !m.id.startsWith("opt-"));
    const rows = settled.slice(-CHANNEL_SNAPSHOT_ROWS);
    const ids = new Set(rows.map((m) => m.id));
    rememberRecent(dmSnapshotsRef.current, threadId, {
      messages: rows,
      hasMore: dmHasMore || rows.length < settled.length,
      reactions: messageReactions.filter((r) => r.context_type === "dm" && ids.has(r.message_id)),
    }, CHANNEL_CACHE_LIMIT);
  }, [activeDmThreadId, viewMode, dmLoading, dmMessages, dmHasMore, messageReactions]);

  /** Paint a channel from its snapshot. False when there is none. */
  const restoreChannelSnapshot = useCallback((channelId: string) => {
    const snap = channelSnapshotsRef.current.get(channelId);
    if (!snap) return false;
    setMessages(snap.messages);
    setChannelHasMore(snap.hasMore);
    setMessageReactions((prev) => replaceReactionsForContext(prev, "channel", snap.reactions));
    setMessagesLoading(false);
    return true;
  }, []);

  /**
   * Paint a space from its snapshot, or clear the last space's roster and
   * roles so they never show under this one. True when a snapshot was used.
   */
  const restoreSpaceSnapshot = useCallback((serverId: string) => {
    const snap = spaceSnapshotsRef.current.get(serverId);
    if (!snap) {
      fullMembersRef.current = [];
      setMembers([]);
      setServerRoles([]);
      setChannelEffects({});
      setServerTimeouts([]);
      setServerBans([]);
      return false;
    }
    setCategories(snap.categories);
    setChannels(snap.channels);
    setMembers(snap.members);
    fullMembersRef.current = snap.members;
    membersHasMoreRef.current = snap.membersHasMore;
    memberPageRef.current = Math.max(1, Math.ceil(snap.members.length / MEMBER_PAGE_SIZE));
    setMembersHasMore(snap.membersHasMore);
    setMembersLoading(snap.members.length === 0);
    setServerRoles(snap.roles);
    if (snap.permissions) {
      permissionsServerRef.current = serverId;
      setServerPermissions(snap.permissions);
    }
    setChannelEffects(snap.channelEffects);
    setServerTimeouts(snap.timeouts);
    setServerBans(snap.bans);
    serverDetailsCacheRef.current = { categories: snap.categories, channels: snap.channels, roles: snap.roles };
    return true;
  }, []);

  const persistActiveServerChannel = useCallback(() => {
    const serverId = activeServerRef.current;
    const channelId = activeChannelRef.current;
    if (serverId && channelId) {
      setLastChannelId(serverId, channelId);
    }
  }, []);

  const setViewHome = useCallback(() => {
    persistActiveServerChannel();
    setViewMode("home");
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);
  }, [persistActiveServerChannel]);

  const setViewDiscover = useCallback(() => {
    persistActiveServerChannel();
    setViewMode("discover");
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);
  }, [persistActiveServerChannel]);

  const setViewNotes = useCallback(async () => {
    persistActiveServerChannel();
    setViewMode("notes");
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);
    if (userId) await loadNotes(userId);
  }, [persistActiveServerChannel, userId, loadNotes]);

  /**
   * Everything opening a channel does to its unread state: clears its dot,
   * its mention count (here and on the space's badge) and, through
   * channel_reads, the same on every other device. Shared by picking a
   * channel and by a space reopening on the channel you left it in, which
   * used to skip this, so its pings stayed until you switched channels.
   */
  const markChannelSeen = useCallback((channelId: string) => {
    const channel = channels.find((c) => c.id === channelId) ?? channelsRef.current.find((c) => c.id === channelId);
    // Shared read state (0229): clears this channel on every other device.
    // PostgREST builders are lazy, so the request needs a `then`.
    void getSupabaseClient()
      .rpc("mark_channel_read", { p_channel_id: channelId })
      .then(({ error }) => {
        if (error) console.error("mark_channel_read failed", error.message);
      });
    if (channel) {
      clearServerIndicator(channel.server_id);
      setLastChannelId(channel.server_id, channelId);
      // Optimistically clear this channel's mention contribution so the
      // server badge doesn't linger until the async refresh lands.
      const channelMentions = channelMentionMap.get(channelId) ?? 0;
      if (channelMentions > 0) {
        setServerMentionCounts((prev) => {
          const next = new Map(prev);
          const current = next.get(channel.server_id) ?? 0;
          const updated = current - channelMentions;
          if (updated <= 0) next.delete(channel.server_id);
          else next.set(channel.server_id, updated);
          return next;
        });
      }
    }
    setChannelUnreadMap((prev) => {
      if (!prev.has(channelId)) return prev;
      const next = new Map(prev);
      next.delete(channelId);
      return next;
    });

    setChannelMentionMap((prev) => {
      if (!prev.has(channelId)) return prev;
      const next = new Map(prev);
      next.delete(channelId);
      return next;
    });
    // Opening the channel is the acknowledgement. Persist it so a restart does
    // not repaint the mention we just read.
    void markChannelMentionsRead(channelId);
  }, [channels, clearServerIndicator, markChannelMentionsRead]);

  const selectServer = useCallback(async (serverId: string) => {
    markActivity();
    if (viewModeRef.current === "space" && activeServerRef.current === serverId && activeChannelRef.current) return;
    persistActiveServerChannel();
    viewModeRef.current = "space";
    activeServerRef.current = serverId;
    activeChannelRef.current = null;
    activeDmRef.current = null;
    activeGroupRef.current = null;
    setViewMode("space");
    setActiveServerId(serverId);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);
    clearServerIndicator(serverId);
    // A space you've been in comes back as you left it: its channel rail,
    // roster and last channel's messages paint now, and refresh behind.
    let painted = false;
    // Which channel was marked read already, so it's only done once.
    let seenId: string | null = null;
    if (restoreSpaceSnapshot(serverId)) {
      const snap = spaceSnapshotsRef.current.get(serverId)!;
      const savedId = getLastChannelId(serverId);
      const target = snap.channels.find((c) => c.id === savedId)
        ?? snap.channels.find((c) => c.type === "text" && !c.parent_id) ?? snap.channels[0];
      if (target) {
        activeChannelRef.current = target.id;
        setActiveChannelId(target.id);
        painted = restoreChannelSnapshot(target.id);
        markChannelSeen(target.id);
        seenId = target.id;
      }
    }
    if (!painted) {
      if (!activeChannelRef.current) setActiveChannelId(null);
      setMessages([]);
      setMessagesLoading(true);
      setChannelHasMore(false);
    }
    const channelRows = await loadServerDetails(serverId).catch(() => []);
    // A slow response from a previous navigation must not select a channel.
    if (activeServerRef.current !== serverId || viewModeRef.current !== "space") return;
    const savedId = getLastChannelId(serverId);
    const target = channelRows.find(c => c.id === activeChannelRef.current)
      ?? channelRows.find(c => c.id === savedId)
      ?? channelRows.find(c => c.type === "text" && !c.parent_id) ?? channelRows[0];
    if (target) {
      // The fallback selector may already have loaded this channel while the
      // server details request was pending. Never clear that loaded result.
      if (activeChannelRef.current !== target.id) {
        activeChannelRef.current = target.id;
        setActiveChannelId(target.id);
        setMessages([]);
        setMessagesLoading(true);
      }
      if (seenId !== target.id) markChannelSeen(target.id);
      await loadMessages(target.id);
    } else {
      setMessagesLoading(false);
    }
  }, [loadServerDetails, loadMessages, clearServerIndicator, persistActiveServerChannel, markActivity, restoreSpaceSnapshot, restoreChannelSnapshot, markChannelSeen]);

  const selectChannel = useCallback((channelId: string) => {
    markActivity();
    if (activeChannelRef.current === channelId && viewModeRef.current === "space") return;
    viewModeRef.current = "space";
    activeChannelRef.current = channelId;
    setActiveChannelId(channelId);
    setActiveDmThreadId(null);
    setActiveGroupChatId(null);

    if (!restoreChannelSnapshot(channelId)) {
      setMessages([]);
      setMessagesLoading(true);
      setChannelHasMore(false);
    }
    if (viewMode !== "space") setViewMode("space");
    markChannelSeen(channelId);
  }, [viewMode, markActivity, markChannelSeen, restoreChannelSnapshot]);

  const selectDmThread = useCallback(async (threadId: string) => {
    markActivity();
    persistActiveServerChannel();
    // Opening a DM always brings its row back, even if it was closed.
    const thread = dmThreadsRef.current.find((t) => t.id === threadId);
    if (thread) unhideDmFriend(thread.friend.id);
    setViewMode("dm");
    setActiveDmThreadId(threadId);
    activeDmRef.current = threadId;
    setActiveGroupChatId(null);
    activeGroupRef.current = null;
    setActiveChannelId(null);

    // A DM you've had open comes back as you left it, then refreshes. It
    // used to blank to a spinner every time, which is most of why switching
    // conversations felt slow.
    const snap = dmSnapshotsRef.current.get(threadId);
    if (snap) {
      setDmMessages(snap.messages);
      setDmHasMore(snap.hasMore);
      setMessageReactions((prev) => replaceReactionsForContext(prev, "dm", snap.reactions));
      setDmLoading(false);
    } else {
      setDmMessages([]);
      setDmHasMore(false);
      setDmLoading(true);
    }
    clearDmUnread(threadId);

    void markDmReadNow(threadId, true);
    await loadDmMessages(threadId);
  }, [loadDmMessages, clearDmUnread, markDmReadNow, persistActiveServerChannel, markActivity, unhideDmFriend]);

  const selectGroupChat = useCallback(async (groupId: string) => {
    markActivity();
    persistActiveServerChannel();
    viewModeRef.current = "group";
    activeChannelRef.current = null;
    setViewMode("group");
    setActiveGroupChatId(groupId);
    activeGroupRef.current = groupId;
    setActiveDmThreadId(null);
    activeDmRef.current = null;
    setActiveChannelId(null);
    setGroupMessages([]);
    setGroupHasMore(false);
    setGroupLoading(true);
    clearGroupUnread(groupId);
    await Promise.all([markGroupReadNow(groupId, true), loadGroupMessages(groupId)]);
  }, [loadGroupMessages, clearGroupUnread, markGroupReadNow, persistActiveServerChannel, markActivity]);

  const routeToNotification = useCallback(async (link: string | null, at?: string | null) => {
    const target = parseNotificationLink(link);
    if (!target) return false;
    if (target.kind === "dm") {
      // The thread may reference a conversation that never loaded (or was
      // deleted): refresh once, and stay put instead of opening a blank
      // pane with a stuck spinner.
      if (!dmThreadsRef.current.some((t) => t.id === target.threadId)) {
        if (!userId) return false;
        await loadDmThreads(userId);
        if (!dmThreadsRef.current.some((t) => t.id === target.threadId)) return false;
      }
      await selectDmThread(target.threadId);
      requestUnreadJump("dm", target.threadId, at);
      return true;
    }
    if (target.kind === "group") {
      if (!groupChatsRef.current.some((g) => g.id === target.groupId)) {
        if (!userId) return false;
        await loadGroupChats(userId);
        if (!groupChatsRef.current.some((g) => g.id === target.groupId)) return false;
      }
      await selectGroupChat(target.groupId);
      requestUnreadJump("group", target.groupId, at);
      return true;
    }
    if (target.kind === "call") {

      return false;
    }
    let channel = channelsRef.current.find((c) => c.id === target.channelId);
    if (!channel) {
      // Maybe a space whose details never loaded: discover its server and
      // load that space first. Deleted or inaccessible → stay put.
      const { data } = await getSupabaseClient()
        .from("channels")
        .select("id, server_id")
        .eq("id", target.channelId)
        .maybeSingle();
      if (!data) return false;
      const serverId = (data as { server_id: string }).server_id;
      const rows = await loadServerDetails(serverId);
      if (!rows.some((c) => c.id === target.channelId)) return false;
      await selectServer(serverId);
      // Prefer the rows we just fetched over channelsRef: the ref only
      // syncs on re-render, which may not have committed yet when this
      // continuation runs (batched updates), causing a false miss.
      channel = rows.find((c) => c.id === target.channelId)
        ?? channelsRef.current.find((c) => c.id === target.channelId)
        ?? undefined;
      if (!channel) return false;
    } else if (channel.server_id !== activeServerRef.current) {
      await selectServer(channel.server_id);
    }
    selectChannel(target.channelId);
    requestUnreadJump("channel", target.channelId, at);
    return true;
  }, [userId, loadDmThreads, loadGroupChats, loadServerDetails, selectDmThread, selectGroupChat, selectServer, selectChannel]);

  const openChannelById = useCallback(async (channelId: string) => {
    const known = channelsRef.current.find((c) => c.id === channelId);
    let serverId = known?.server_id ?? null;
    if (!known) {
      const { data } = await getSupabaseClient()
        .from("channels")
        .select("id, server_id")
        .eq("id", channelId)
        .maybeSingle();
      if (!data) return false;
      serverId = (data as { server_id: string }).server_id;
      const rows = await loadServerDetails(serverId);
      if (!rows.some((c) => c.id === channelId)) return false;
    }
    if (serverId && (serverId !== activeServerRef.current || viewModeRef.current !== "space")) {
      await selectServer(serverId);
    }
    selectChannel(channelId);
    return true;
  }, [loadServerDetails, selectServer, selectChannel]);

  const createGroupChat = useCallback(async (name: string, memberIds: string[]) => {
    if (!userId) return "Not signed in";
    if (hasRestriction("create_groups")) return "Your account is restricted from creating group chats.";
    const { data: id, error } = await getSupabaseClient().rpc("create_group_chat", {
      p_name: name,
      p_member_ids: memberIds,
    });
    if (error) return mapGroupChatError(error.message);
    await loadGroupChats(userId);
    await selectGroupChat(id as string);
    return null;
  }, [userId, loadGroupChats, selectGroupChat, hasRestriction]);

  const leaveGroupChat = useCallback(async (groupId: string) => {
    if (!userId) return "Not signed in";
    const { error } = await getSupabaseClient().rpc("leave_group_chat", { p_group_id: groupId });
    if (error) return friendlyMessage(error.message);
    if (activeGroupChatId === groupId) {
      setActiveGroupChatId(null);
      setGroupMessages([]);
      setViewMode("home");
    }
    await loadGroupChats(userId);
    return null;
  }, [userId, activeGroupChatId, loadGroupChats]);

  const inviteToGroup = useCallback(async (groupId: string, memberIds: string[]) => {
    if (!userId) return "Not signed in";
    const { error } = await getSupabaseClient().rpc("add_group_members", {
      p_group_id: groupId,
      p_member_ids: memberIds,
    });
    if (error) return friendlyMessage(error.message);
    await loadGroupChats(userId);
    return null;
  }, [userId, loadGroupChats]);

  const renameGroupChat = useCallback(async (groupId: string, name: string) => {
    if (!userId) return "Not signed in";
    const { error } = await getSupabaseClient().rpc("rename_group_chat", {
      p_group_id: groupId,
      p_name: name.trim(),
    });
    if (error) return friendlyMessage(error.message);
    await loadGroupChats(userId);
    return null;
  }, [userId, loadGroupChats]);

  const setGroupChatIcon = useCallback(async (groupId: string, file: File | null) => {
    if (!userId) return "Not signed in";
    let url: string | null = null;
    if (file) {
      if (!file.type.startsWith("image/")) return "Pick an image.";
      if (file.size > 8 * 1024 * 1024) return "Pick an image under 8 MB.";
      try {
        const { uploadMedia } = await import("@/lib/media/uploadMedia");
        url = (await uploadMedia(file)).url;
      } catch (err) {
        return err instanceof Error ? friendlyMessage(err.message) : "The picture couldn't be uploaded.";
      }
    }
    // Show it straight away; the reload below confirms it.
    setGroupChats((prev) => prev.map((g) => (g.id === groupId ? { ...g, icon_url: url } : g)));
    const { error } = await getSupabaseClient().rpc("set_group_chat_icon", { p_group_id: groupId, p_icon_url: url });
    await loadGroupChats(userId);
    return error ? error.message : null;
  }, [userId, loadGroupChats]);

  const deleteGroupMessage = useCallback(async (messageId: string) => {
    setGroupMessages((prev) => prev.filter((m) => m.id !== messageId));
    const { error } = await getSupabaseClient().from("group_messages").delete().eq("id", messageId);
    if (error && activeGroupChatId) await loadGroupMessages(activeGroupChatId);
  }, [activeGroupChatId, loadGroupMessages]);

  const openDmWithFriend = useCallback(async (friendId: string): Promise<string | null> => {
    if (!userId) return "Not signed in";
    // Tether is not a friend and never can be (bots can't accept requests),
    // so it gets its own gate: Aero subscribers may DM Tether directly, which
    // get_or_create_dm_thread permits for flagged bots (migration 0102).
    if (friendId === tetherProfile?.id && subscriptionPlan !== "aero") return "Messaging Tether needs Aero.";
    const token = ++dmOpenTokenRef.current;
    const supabase = getSupabaseClient();
    let { data, error } = await supabase.rpc("get_or_create_dm_thread", { p_friend_id: friendId });

    if (error && /not authenticated|jwt/i.test(error.message)) {
      const result = await refreshSessionOnce();
      if ("session" in result && result.session) {
        ({ data, error } = await supabase.rpc("get_or_create_dm_thread", { p_friend_id: friendId }));
      }
    }

    if (error) {
      console.error("Could not open DM thread:", error.message);
      return friendlyMessage(error.message);
    }
    const threadId = data as string;

    if (token !== dmOpenTokenRef.current) return "Superseded";

    let friendProfile = friends.find((f) => f.id === friendId);
    if (!friendProfile) {
      const { data: fp } = await supabase.from("profiles").select("*").eq("id", friendId).maybeSingle();
      friendProfile = fp as Profile | undefined;
    }

    if (friendProfile) {
      const userA = userId < friendId ? userId : friendId;
      const userB = userId < friendId ? friendId : userId;
      setDmThreads((prev) => {
        const existing = prev.find((t) => t.id === threadId);
        if (existing) {
          return prev.map((t) => (t.id === threadId ? { ...t, friend: friendProfile! } : t));
        }
        return [
          ...prev,
          {
            id: threadId,
            user_a: userA,
            user_b: userB,
            created_at: new Date().toISOString(),
            friend: friendProfile!,
          },
        ];
      });
    }

    await selectDmThread(threadId);
    void loadDmThreads(userId);
    return null;
  }, [userId, friends, selectDmThread, loadDmThreads, tetherProfile, subscriptionPlan]);

  const respondMessageRequest = useCallback(async (threadId: string, action: "accept" | "ignore") => {
    const { error } = await getSupabaseClient().rpc("respond_message_request", { p_thread_id: threadId, p_action: action });
    if (error) return friendlyMessage(error.message);
    const now = new Date().toISOString();
    setDmThreads((prev) => prev.map((t) => (t.id === threadId
      ? action === "accept"
        ? { ...t, accepted_at: now, request_ignored_at: null }
        : { ...t, request_ignored_at: now }
      : t)));
    if (action === "ignore") clearDmUnread(threadId);
    return null;
  }, [clearDmUnread]);

  const sendInviteToFriend = useCallback(async (friendId: string, inviteUrl: string, serverName: string) => {
    if (!userId || !profile) return "Not signed in";
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc("get_or_create_dm_thread", { p_friend_id: friendId });
    if (error) return friendlyMessage(error.message);
    const threadId = data as string;
    const content = `You're invited to join **${serverName}**!\n${inviteUrl}`;
    const { error: insertError } = await supabase.from("dm_messages").insert({
      thread_id: threadId,
      author_id: userId,
      content: normalizeMessageContent(content),
      mentions: [],
    });
    if (insertError) return insertError.message;
    bumpDmThreadActivity(threadId, new Date().toISOString());
    void loadDmThreads(userId);
    return null;
  }, [userId, profile, bumpDmThreadActivity, loadDmThreads]);

  const sendFriendRequest = useCallback(async (username: string) => {
    if (!userId) return "Not signed in";
    if (hasRestriction("send_friend_requests")) return "Your account is restricted from sending friend requests.";
    const normalized = username.trim().toLowerCase();
    if (!normalized) return "Enter a username";

    // Answer from the friend list already in memory when we can: no
    // round trip to Oregon just to say "already friends".
    const known = friendships.find((f) => {
      const other = f.requester_id === userId ? f.addressee : f.requester;
      return other?.username?.toLowerCase() === normalized;
    });
    if (known) {
      if (known.status === "accepted") return "You are already friends";
      if (known.status === "pending") {
        if (known.requester_id === userId) return "Friend request already sent";
        // They already asked you: sending one back accepts theirs. Only one
        // row may exist per pair, so this used to leave both people waiting.
        setFriendships((prev) => prev.map((f) => (f.id === known.id ? { ...f, status: "accepted" } : f)));
        const { error: acceptError } = await getSupabaseClient()
          .from("friendships").update({ status: "accepted" }).eq("id", known.id);
        if (acceptError) {
          void loadFriendships(userId);
          return friendlyMessage(acceptError.message);
        }
        return null;
      }
    }

    const supabase = getSupabaseClient();
    const { data: target, error: lookupError } = await supabase
      .from("profiles")
      .select("id, is_bot")
      .eq("username", normalized)
      .maybeSingle();

    if (lookupError) return lookupError.message;
    if (!target) return `No user found with username "${normalized}"`;
    if (target.id === userId) return "Cannot friend yourself";
    if (target.is_bot) return "Tether and other bots can't receive friend requests.";

    // No separate "does a row exist?" query: friendships_pair_unique makes
    // the insert itself fail with 23505 for any existing pair, either way
    // round, and the conflict branch below explains which case it is.
    const { data: created, error } = await supabase
      .from("friendships")
      .insert({ requester_id: userId, addressee_id: target.id })
      .select("*, requester:profiles!requester_id(*), addressee:profiles!addressee_id(*)")
      .single();
    if (error) {
      if (error.code === "23505") {
        const { data: conflict } = await supabase
          .from("friendships")
          .select("status, requester_id, addressee_id")
          .or(
            `and(requester_id.eq.${userId},addressee_id.eq.${target.id}),and(requester_id.eq.${target.id},addressee_id.eq.${userId})`,
          )
          .maybeSingle();
        if (conflict?.status === "blocked") {
          if (conflict.requester_id === userId) {
            return "You have blocked this user. Unblock them first to send a friend request.";
          }
          return "This user has blocked you. You cannot send a friend request.";
        }
        if (conflict?.status === "pending") {
          if (conflict.requester_id === target.id) {
            const { error: acceptError } = await supabase
              .from("friendships")
              .update({ status: "accepted" })
              .eq("requester_id", target.id)
              .eq("addressee_id", userId)
              .eq("status", "pending");
            void loadFriendships(userId);
            return acceptError ? friendlyMessage(acceptError.message) : null;
          }
          return "Friend request already sent";
        }
        if (conflict?.status === "accepted") return "You are already friends";
        return "A friend request already exists with this user";
      }
      return friendlyMessage(error.message);
    }
    // Show it straight away from the insert's own result instead of
    // re-reading every friendship; the realtime feed reconciles later.
    if (created) {
      const row = created as unknown as DbFriendship & { requester: Profile | null; addressee: Profile | null };
      setFriendships((prev) => [
        ...prev.filter((f) => f.id !== row.id),
        { ...row, requester: row.requester ?? undefined, addressee: row.addressee ?? undefined },
      ]);
    } else {
      void loadFriendships(userId);
    }
    return null;
  }, [userId, friendships, loadFriendships, hasRestriction]);

  const respondFriendRequest = useCallback(async (id: string, accept: boolean) => {
    if (!userId) return;
    const supabase = getSupabaseClient();
    const pending = friendships.find((f) => f.id === id);
    // Update the list first and write behind it, so Accept and Ignore feel
    // instant even from the other side of the world. A failed write puts
    // the real state back.
    setFriendships((prev) => accept
      ? prev.map((f) => (f.id === id ? { ...f, status: "accepted" } : f))
      : prev.filter((f) => f.id !== id));
    if (accept && pending) {
      const friendId = pending.requester_id === userId ? pending.addressee_id : pending.requester_id;
      bumpFriendActivity(friendId);
    }
    const { error } = accept
      ? await supabase.from("friendships").update({ status: "accepted" }).eq("id", id)
      : await supabase.from("friendships").delete().eq("id", id);
    if (error) void loadFriendships(userId);
  }, [userId, friendships, loadFriendships, bumpFriendActivity]);

  const removeFriend = useCallback(async (friendId: string) => {
    if (!userId) return;
    const supabase = getSupabaseClient();
    setFriendships((prev) => prev.filter((f) =>
      !(f.status !== "blocked" &&
        ((f.requester_id === userId && f.addressee_id === friendId) ||
         (f.requester_id === friendId && f.addressee_id === userId)))));
    const { error } = await supabase
      .from("friendships")
      .delete()
      .or(`and(requester_id.eq.${userId},addressee_id.eq.${friendId}),and(requester_id.eq.${friendId},addressee_id.eq.${userId})`);
    if (error) void loadFriendships(userId);
  }, [userId, loadFriendships]);

  const blockUser = useCallback(async (targetUserId: string) => {
    if (!userId) return "Not signed in";
    if (targetUserId === tetherProfile?.id) return "Tether can't be blocked.";
    const { error } = await getSupabaseClient().rpc("block_user", { p_user_id: targetUserId });
    if (error) return friendlyMessage(error.message);
    if (activeDmThreadId) {
      const thread = dmThreads.find((t) => t.id === activeDmThreadId);
      if (thread && thread.friend.id === targetUserId) {
        setActiveDmThreadId(null);
        setViewMode("home");
      }
    }
    await loadFriendships(userId);
    return null;
  }, [userId, tetherProfile, activeDmThreadId, dmThreads, loadFriendships]);

  const unblockUser = useCallback(async (targetUserId: string) => {
    if (!userId) return "Not signed in";
    const { error } = await getSupabaseClient().rpc("unblock_user", { p_user_id: targetUserId });
    if (error) return friendlyMessage(error.message);
    await loadFriendships(userId);
    return null;
  }, [userId, loadFriendships]);

  const createServer = useCallback(async (data: { name: string; iconUrl?: string; bannerUrl?: string; description?: string; template?: import("@/lib/discord-template").DisbandTemplate }) => {
    if (!userId) return "Not signed in";
    if (hasRestriction("join_servers")) return "Your account is restricted from creating or joining spaces.";
    await ensureProfile(userId, user?.email);
    // A Discord template brings its own roles, categories and channels.
    const { data: id, error } = data.template
      ? await getSupabaseClient().rpc("create_server_from_template", {
          p_name: data.name,
          p_template: data.template,
          p_icon_url: data.iconUrl ?? null,
          p_banner_url: data.bannerUrl ?? null,
          p_description: data.description ?? null,
        })
      : await getSupabaseClient().rpc("create_server", {
          p_name: data.name,
          p_icon_url: data.iconUrl ?? null,
          p_banner_url: data.bannerUrl ?? null,
          p_description: data.description ?? null,
        });
    if (error) return friendlyMessage(error.message);
    await loadServers(userId);
    await selectServer(id as string);
    return null;
  }, [userId, user?.email, ensureProfile, loadServers, selectServer, hasRestriction]);

  const updateServer = useCallback(async (serverId: string, patch: Partial<Server>) => {
    const { error } = await getSupabaseClient().from("servers").update(patch).eq("id", serverId);
    if (error) return friendlyMessage(error.message);
    if (userId) await loadServers(userId);
    return null;
  }, [userId, loadServers]);

  const deleteServer = useCallback(async (serverId: string) => {
    const { error } = await getSupabaseClient().rpc("delete_server", { p_server_id: serverId });
    if (error) return friendlyMessage(error.message);
    if (userId) await loadServers(userId);
    setViewHome();
    return null;
  }, [userId, loadServers, setViewHome]);

  const leaveServer = useCallback(async (serverId: string) => {
    if (!userId) return "Not signed in";

    const owned = servers.find((s) => s.id === serverId)?.owner_id === userId;
    if (owned) {
      return "You created this space, so you can't leave it. Transfer ownership to someone else, or delete the space.";
    }
    const { error } = await getSupabaseClient().from("server_members").delete().eq("server_id", serverId).eq("user_id", userId);
    if (error) return friendlyMessage(error.message);
    await loadServers(userId);
    setViewHome();
    return null;
  }, [userId, servers, loadServers, setViewHome]);

  const joinServerByInvite = useCallback(async (code: string) => {
    if (!userId) return "Not signed in";
    if (hasRestriction("join_servers")) return "Your account is restricted from joining spaces.";
    await ensureProfile(userId, user?.email);
    const { data: id, error } = await getSupabaseClient().rpc("join_server_by_invite", { p_code: code });
    if (error) return friendlyMessage(error.message);
    await loadServers(userId);
    await selectServer(id as string);
    return null;
  }, [userId, user?.email, ensureProfile, loadServers, selectServer, hasRestriction]);

  const joinServerById = useCallback(async (serverId: string) => {
    if (!userId) return "Not signed in";
    if (hasRestriction("join_servers")) return "Your account is restricted from joining spaces.";
    await ensureProfile(userId, user?.email);
    const { error } = await getSupabaseClient().rpc("join_server_by_id", { p_server_id: serverId });
    if (error) return friendlyMessage(error.message);
    await loadServers(userId);
    await selectServer(serverId);
    return null;
  }, [userId, user?.email, ensureProfile, loadServers, selectServer, hasRestriction]);

  // Kick and ban happen in another window, but the rail must move now, not on
  // the next manual refresh. The database mirrors membership changes and new
  // DMs (including moderation notices) onto this private per-user topic; CDC
  // and full reloads remain the durable fallbacks.
  useEffect(() => {
    if (!userId || !configured) return;
    const supabase = getSupabaseClient();
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sub: RealtimeChannel;

    const connect = () => {
      if (disposed) return;
      const channel = supabase.channel(`user-events:${userId}`, {
        config: { private: true },
      });
      sub = channel;
      channel
        .on("broadcast", { event: "MEMBERSHIP_REMOVE" }, ({ payload }) => {
          const record = payload as { server_id?: string } | null;
          const serverId = typeof record?.server_id === "string" ? record.server_id : null;
          if (!serverId) return;

          const next = serversRef.current.filter((server) => server.id !== serverId);
          serversRef.current = next;
          setServers(next);
          setCache(`servers:${userId}`, next);
          if (activeServerRef.current === serverId) {
            setViewHome();
          }
          void loadServers(userId);
        })
        .on("broadcast", { event: "MEMBERSHIP_ADD" }, () => {
          void loadServers(userId);
        })
        // A bot's private reply to you ("Only you can see this"): it comes
        // on your own topic, not the channel's (migration 0248).
        .on("broadcast", { event: "EPHEMERAL_MESSAGE" }, ({ payload }) => {
          const data = payload as { record?: Record<string, unknown>; author?: Profile | null } | null;
          const record = data?.record;
          if (!record || typeof record.id !== "string") return;
          const row = record as unknown as Message;
          if (row.channel_id !== activeChannelRef.current) return;
          setMessages((prev) => appendLiveMessage(prev, row, data?.author ?? null));
        })
        .on("broadcast", { event: "DM" }, ({ payload }) => {
          const data = payload as { record?: Record<string, unknown> } | null;
          const record = data?.record;
          const threadId = typeof record?.thread_id === "string" ? record.thread_id : null;
          if (!threadId) return;
          bumpDmThreadActivity(
            threadId,
            typeof record?.created_at === "string" ? record.created_at : undefined,
          );
          if (!dmThreadsRef.current.some((thread) => thread.id === threadId)) {
            void loadDmThreads(userId);
          }
        });

      channel.subscribe((status) => {
        if (disposed || sub !== channel) return;
        if (status === "SUBSCRIBED") {
          attempt = 0;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void supabase.removeChannel(channel);
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
        }
      });
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      if (sub) void supabase.removeChannel(sub);
    };
  }, [configured, userId, loadServers, loadDmThreads, bumpDmThreadActivity, setViewHome]);

  const kickMember = useCallback(async (targetUserId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("kick_server_member", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId, { refreshMembers: true });
    return null;
  }, [activeServerId, loadServerDetails]);

  const transferOwnership = useCallback(async (targetUserId: string) => {
    if (!activeServerId || !userId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("transfer_server_ownership", {
      p_server_id: activeServerId,
      p_new_owner_id: targetUserId,
    });
    if (error) return friendlyMessage(error.message);
    await Promise.all([
      loadServers(userId),
      loadServerDetails(activeServerId, { refreshMembers: true }),
    ]);
    return null;
  }, [activeServerId, userId, loadServers, loadServerDetails]);

  const banMember = useCallback(async (targetUserId: string, reason?: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("ban_server_member", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
      p_reason: reason ?? null,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId, { refreshMembers: true });
    return null;
  }, [activeServerId, loadServerDetails]);

  const unbanMember = useCallback(async (targetUserId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("unban_server_member", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerBans(activeServerId);
    return null;
  }, [activeServerId]);

  const timeoutMember = useCallback(async (targetUserId: string, seconds: number, reason?: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("timeout_server_member", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
      p_seconds: Math.floor(seconds),
      p_reason: reason ?? "",
    });
    if (error) return friendlyMessage(error.message);
    await loadServerTimeouts(activeServerId);
    return null;
  }, [activeServerId]);

  const removeMemberTimeout = useCallback(async (targetUserId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("remove_timeout", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerTimeouts(activeServerId);
    return null;
  }, [activeServerId]);

  const loadServerTimeouts = useCallback(async (serverId: string) => {
    const now = new Date().toISOString();
    const { data } = await getSupabaseClient()
      .from("server_timeouts")
      .select("*")
      .eq("server_id", serverId)
      .gt("expires_at", now);
    setServerTimeouts((data as ServerTimeout[]) ?? []);
  }, []);

  const loadServerBans = useCallback(async (serverId: string) => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("server_bans")
      .select("server_id, user_id, banned_by, reason, created_at")
      .eq("server_id", serverId);
    const rows = (data ?? []) as Omit<ServerBan, "profile">[];
    if (!rows.length) {
      setServerBans([]);
      return;
    }
    const profiles = await fetchProfilesByIds(supabase, rows.map((r) => r.user_id));
    setServerBans(rows.map((r) => ({ ...r, profile: profiles.get(r.user_id) })));
  }, []);

  const removeGroupMember = useCallback(async (groupId: string, targetUserId: string) => {
    const { error } = await getSupabaseClient().rpc("remove_group_member", {
      p_group_id: groupId,
      p_user_id: targetUserId,
    });
    if (error) return friendlyMessage(error.message);
    return null;
  }, []);

  const createFolder = useCallback(async (name: string, color: string) => {
    const supabase = getSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "Not signed in";
    const { data, error } = await supabase.from("server_folders").insert({
      user_id: user.id,
      name: name.trim().slice(0, 32) || "Folder",
      color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#5865f2",
      position: serverFolders.length,
    }).select("id").single();
    if (error) return friendlyMessage(error.message);
    await loadServerOrganization();
    return (data as { id: string } | null)?.id ?? null;
  }, [serverFolders.length, loadServerOrganization]);

  const renameFolder = useCallback(async (folderId: string, name: string) => {
    const trimmed = name.trim().slice(0, 32);
    if (!trimmed) return "Name cannot be empty";
    const { error } = await getSupabaseClient().from("server_folders")
      .update({ name: trimmed }).eq("id", folderId);
    if (error) return friendlyMessage(error.message);
    setServerFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f)));
    return null;
  }, []);

  const setFolderColor = useCallback(async (folderId: string, color: string) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return "Invalid colour";
    const { error } = await getSupabaseClient().from("server_folders")
      .update({ color }).eq("id", folderId);
    if (error) return friendlyMessage(error.message);
    setServerFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, color } : f)));
    return null;
  }, []);

  const deleteFolder = useCallback(async (folderId: string) => {
    const { error } = await getSupabaseClient().from("server_folders").delete().eq("id", folderId);
    if (error) return friendlyMessage(error.message);
    await loadServerOrganization();
    return null;
  }, [loadServerOrganization]);

  const reorderFolders = useCallback(async (orderedIds: string[]) => {
    const supabase = getSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "Not signed in";
    const prev = serverFolders;
    setServerFolders((list) => {
      const order = new Map(orderedIds.map((id, i) => [id, i]));
      return [...list].sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999))
        .map((f, i) => ({ ...f, position: i }));
    });
    for (let i = 0; i < orderedIds.length; i++) {
      const { error } = await supabase.from("server_folders")
        .update({ position: i }).eq("id", orderedIds[i]).eq("user_id", user.id);
      if (error) {
        setServerFolders(prev);
        return friendlyMessage(error.message);
      }
    }
    return null;
  }, [serverFolders]);

  const setServerSlot = useCallback(async (serverId: string, position: number, folderId: string | null) => {
    await ensureFreshSession();
    const supabase = getSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "Not signed in";
    const { error } = await supabase.from("server_list_state").upsert({
      user_id: user.id,
      server_id: serverId,
      position,
      folder_id: folderId,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,server_id" });
    if (error) return friendlyMessage(error.message);
    setServerListState((prev) => {
      const next = prev.filter((s) => s.server_id !== serverId);
      next.push({ user_id: user.id, server_id: serverId, position, folder_id: folderId, updated_at: new Date().toISOString() });
      return next;
    });
    return null;
  }, []);

  const reorderServers = useCallback(async (slots: { server_id: string; position: number; folder_id: string | null }[]) => {
    await ensureFreshSession();
    const supabase = getSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "Not signed in";
    const stamped = new Date().toISOString();
    const { error } = await supabase.from("server_list_state").upsert(
      slots.map((s) => ({ user_id: user.id, ...s, updated_at: stamped })),
      { onConflict: "user_id,server_id" },
    );
    if (error) return friendlyMessage(error.message);
    setServerListState((prev) => {
      const ids = new Set(slots.map((s) => s.server_id));
      return [...prev.filter((s) => !ids.has(s.server_id)), ...slots.map((s) => ({ user_id: user.id, ...s, updated_at: stamped }))];
    });
    return null;
  }, []);

  const loadMutuals = useCallback(async (targetUserId: string) => {
    const supabase = getSupabaseClient();
    const [serversRes, friendsRes] = await Promise.all([
      supabase.rpc("mutual_server_ids", { p_user_id: targetUserId }),
      supabase.rpc("mutual_friend_ids", { p_user_id: targetUserId }),
    ]);
    return {
      serverIds: (serversRes.data as string[] | null) ?? [],
      friendIds: (friendsRes.data as string[] | null) ?? [],
    };
  }, []);

  // Desktop (and any session that has sat idle) can end up with an expired
  // access token; permission-gated RPCs then run as anon (auth.uid() is null)
  // and fail with "Insufficient permissions". Refresh before mutating.
  const ensureFreshSession = useCallback(async () => {
    const supabase = getSupabaseClient();
    const { data } = await supabase.auth.getSession();
    if (data.session && isAccessTokenExpired(data.session)) {
      await refreshSessionOnce();
    }
  }, []);

  const createRole = useCallback(async (data: { name: string; color: string; icon?: string | null; permissions?: ServerRole["permissions"] }) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().from("server_roles").insert({
      server_id: activeServerId,
      name: data.name.trim(),
      color: data.color,
      icon: (data.icon ?? "").trim() || null,
      position: serverRoles.length,
      ...(data.permissions ? { permissions: data.permissions } : {}),
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, serverRoles.length, loadServerDetails]);

  const updateRole = useCallback(async (
    roleId: string,
    patch: Partial<Pick<ServerRole, "name" | "color" | "icon" | "permissions" | "gradient_to" | "gradient_animated" | "self_assignable">>,
  ) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.color !== undefined) update.color = patch.color;
    if (patch.icon !== undefined) update.icon = (patch.icon ?? "").trim() || null;
    if (patch.gradient_to !== undefined) update.gradient_to = patch.gradient_to;
    if (patch.gradient_animated !== undefined) update.gradient_animated = patch.gradient_animated;
    if (patch.permissions !== undefined) update.permissions = patch.permissions;
    if (patch.self_assignable !== undefined) update.self_assignable = patch.self_assignable;
    const { error } = await getSupabaseClient()
      .from("server_roles")
      .update(update)
      .eq("id", roleId)
      .eq("server_id", activeServerId);
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const setMemberRoles = useCallback(async (targetUserId: string, roleIds: string[]) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("set_member_roles", {
      p_server_id: activeServerId,
      p_user_id: targetUserId,
      p_role_ids: roleIds,
    });
    if (error) return friendlyMessage(error.message);

    // Patch the member in place instead of refreshing the roster. A refresh
    // resets the member list to page one, which drops anyone the user loaded
    // from a later page — and with them, every mention chip for that person
    // in the channel (the chat renderer validates mentions against `members`).
    const nextRoleIds = roleIds.filter((id) => assignableRoleIdsRef.current.has(id));
    // Keep the legacy single-role column in sync too: profile surfaces fall
    // back to it when `role_ids` is empty.
    const highestRoleId = nextRoleIds
      .map((id) => serverRoles.find((role) => role.id === id))
      .filter((role): role is ServerRole => !!role)
      .sort((a, b) => b.position - a.position)[0]?.id ?? null;
    memberRoleIdsRef.current.set(targetUserId, nextRoleIds);
    const patch = (member: ServerMember & { profile: Profile }) =>
      member.user_id === targetUserId
        ? { ...member, role_ids: nextRoleIds, role_id: highestRoleId }
        : member;
    fullMembersRef.current = fullMembersRef.current.map(patch);
    setMembers((current) => current.map(patch));
    writeMembersCache(activeServerId);
    return null;
  }, [activeServerId, serverRoles, writeMembersCache]);

  const setSelfRoles = useCallback(async (roleIds: string[]) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    if (!userId) return "Sign in first";
    const { error } = await getSupabaseClient().rpc("set_self_member_roles", {
      p_server_id: activeServerId,
      p_role_ids: roleIds,
    });
    if (error) return friendlyMessage(error.message);

    // The RPC only touches self-assignable roles. Keep every staff-granted
    // role in the local member row so the UI doesn't flicker one off.
    const selfIds = new Set(
      serverRoles.filter((role) => !role.is_default && role.self_assignable).map((role) => role.id),
    );
    const current = memberRoleIdsRef.current.get(userId) ?? [];
    const chosen = [...new Set(roleIds)].filter((id) => selfIds.has(id));
    const nextRoleIds = [...current.filter((id) => !selfIds.has(id)), ...chosen];
    const highestRoleId = nextRoleIds
      .map((id) => serverRoles.find((role) => role.id === id))
      .filter((role): role is ServerRole => !!role)
      .sort((a, b) => b.position - a.position)[0]?.id ?? null;
    memberRoleIdsRef.current.set(userId, nextRoleIds);
    const patch = (member: ServerMember & { profile: Profile }) =>
      member.user_id === userId
        ? { ...member, role_ids: nextRoleIds, role_id: highestRoleId }
        : member;
    fullMembersRef.current = fullMembersRef.current.map(patch);
    setMembers((current) => current.map(patch));
    writeMembersCache(activeServerId);
    return null;
  }, [activeServerId, userId, serverRoles, writeMembersCache]);

  const topRolePositionFor = useCallback((targetUserId: string) => {
    const member = members.find((entry) => entry.user_id === targetUserId);
    const roleIds = memberRoleIdsRef.current.get(targetUserId)
      ?? (member?.role_ids && member.role_ids.length > 0
        ? member.role_ids
        : member?.role_id
          ? [member.role_id]
          : []);
    let top = 0;
    for (const roleId of roleIds) {
      const role = serverRoles.find((entry) => entry.id === roleId);
      if (role) top = Math.max(top, role.position);
    }
    return top;
  }, [members, serverRoles]);

  const myTopRolePosition = useMemo(() => {
    if (!activeServerId || !userId) return 0;
    if (activeServer?.owner_id === userId) return Number.MAX_SAFE_INTEGER;
    return topRolePositionFor(userId);
  }, [activeServerId, activeServer?.owner_id, userId, topRolePositionFor]);

  const canModerateMember = useCallback((targetUserId: string) => {
    if (!activeServerId || !userId || targetUserId === userId) return false;
    if (activeServer?.owner_id === targetUserId) return false;
    if (activeServer?.owner_id === userId) return true;
    return myTopRolePosition > topRolePositionFor(targetUserId);
  }, [activeServerId, activeServer?.owner_id, userId, myTopRolePosition, topRolePositionFor]);

  const hasServerPermission = useCallback(
    (permission: ServerPermissionKey) => serverPermissions[permission],
    [serverPermissions],
  );

  const createChannel = useCallback(async (data: { name: string; type?: ChannelType | "stage" | "announcement"; categoryId?: string | null }) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const stage = data.type === "stage";
    const announcement = data.type === "announcement";
    const { data: id, error } = await getSupabaseClient().rpc("create_channel", {
      p_server_id: activeServerId,
      p_name: data.name.trim(),
      p_type: stage ? "voice" : announcement ? "text" : data.type ?? "text",
      p_category_id: data.categoryId ?? null,
    });
    if (error) return friendlyMessage(error.message);
    // A stage is a voice channel with is_stage set (needs Manage Channels,
    // which creating it already did).
    if (stage && typeof id === "string") {
      const { error: stageError } = await getSupabaseClient().from("channels").update({ is_stage: true }).eq("id", id);
      if (stageError) return stageError.message;
    }
    // An announcement channel is a text channel only moderators can post in.
    if (announcement && typeof id === "string") {
      const { error: roError } = await getSupabaseClient().from("channels").update({ read_only: true }).eq("id", id);
      if (roError) return roError.message;
    }
    await loadServerDetails(activeServerId);
    if (typeof id === "string") selectChannel(id);
    return null;
  }, [activeServerId, loadServerDetails, selectChannel]);

  const setChannelReadOnly = useCallback(async (channelId: string, readOnly: boolean) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient()
      .from("channels")
      .update({ read_only: readOnly })
      .eq("id", channelId);
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const renameChannel = useCallback(async (channelId: string, name: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("rename_channel", {
      p_channel_id: channelId,
      p_name: name.trim(),
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const deleteChannel = useCallback(async (channelId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("delete_channel", {
      p_channel_id: channelId,
    });
    if (error) return friendlyMessage(error.message);
    if (activeChannelId === channelId) setActiveChannelId(null);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, activeChannelId, loadServerDetails]);

  const createCategory = useCallback(async (name: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { data: id, error } = await getSupabaseClient().rpc("create_category", {
      p_server_id: activeServerId,
      p_name: name.trim(),
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return typeof id === "string" ? null : "Failed to create category";
  }, [activeServerId, loadServerDetails]);

  const renameCategory = useCallback(async (categoryId: string, name: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("rename_category", {
      p_category_id: categoryId,
      p_name: name.trim(),
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const deleteCategory = useCallback(async (categoryId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("delete_category", {
      p_category_id: categoryId,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const moveChannel = useCallback(async (channelId: string, categoryId: string | null, index: number) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("move_channel", {
      p_channel_id: channelId,
      p_category_id: categoryId,
      p_index: index,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const moveCategory = useCallback(async (categoryId: string, index: number) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("move_category", {
      p_category_id: categoryId,
      p_index: index,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const deleteRole = useCallback(async (roleId: string) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("delete_server_role", {
      p_role_id: roleId,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const moveRole = useCallback(async (roleId: string, position: number) => {
    if (!activeServerId) return "No space selected";
    await ensureFreshSession();
    const { error } = await getSupabaseClient().rpc("move_role", {
      p_role_id: roleId,
      p_new_position: position,
    });
    if (error) return friendlyMessage(error.message);
    await loadServerDetails(activeServerId);
    return null;
  }, [activeServerId, loadServerDetails]);

  const platformBanUser = useCallback(async (opts: { username?: string; userId?: string; password: string; reason?: string }) => {
    const { data: { session: s } } = await getSupabaseClient().auth.getSession();
    if (!s) return "Not signed in";
    try {
      const res = await apiFetch("/api/moderation/platform-ban", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` },
        body: JSON.stringify({ action: "ban", ...opts }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) return json.error ?? "Failed to ban user.";
      return null;
    } catch {
      return "Failed to reach moderation service.";
    }
  }, []);

  const platformUnbanUser = useCallback(async (opts: { userId: string; password: string }) => {
    const { data: { session: s } } = await getSupabaseClient().auth.getSession();
    if (!s) return "Not signed in";
    try {
      const res = await apiFetch("/api/moderation/platform-ban", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` },
        body: JSON.stringify({ action: "unban", ...opts }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) return json.error ?? "Failed to unban user.";
      return null;
    } catch {
      return "Failed to reach moderation service.";
    }
  }, []);

  const getMemberColor = useCallback(
    (member: ServerMember) => {

      const roleIds = member.role_ids && member.role_ids.length > 0
        ? member.role_ids
        : member.role_id
          ? [member.role_id]
          : [];
      let best: ServerRole | null = null;
      for (const rid of roleIds) {
        const role = serverRoles.find((r) => r.id === rid);
        if (role?.color && (!best || role.position > best.position)) best = role;
      }
      return best?.color ?? null;
    },
    [serverRoles],
  );

  const getMemberIconRole = useCallback(
    (member: ServerMember) => memberIconRole(member, serverRoles),
    [serverRoles],
  );

  // Tether: when an Aero user's message mentions @tether, fire the ask after
  // the message is saved. Inside a DM with Tether itself every message is an
  // ask (force). Client-side gates are cosmetic cost savers only —
  // the route re-checks plan, mention, and ownership with the service role.
  const fireTetherAsk = useCallback((messageId: string, surface: TetherSurface, content: string, opts?: { force?: boolean }) => {
    if (!opts?.force && !mentionsTether(content)) return;
    if (subscriptionPlan !== "aero") return;
    void askTether(messageId, surface);
  }, [subscriptionPlan]);

  /**
   * Resolve every @username in a channel message against the whole space.
   *
   * The composer only holds a window of the roster, so parsing against
   * `members` used to drop mentions of anyone outside that window (which on a
   * 5,000-member space is most people). Known names resolve locally; the rest
   * go to a space-scoped RPC before the message is inserted, so the mention
   * array — and therefore the notification and push — is complete.
   */
  const resolveServerMentionIds = useCallback(async (content: string): Promise<string[]> => {
    const tokens = parseMentionTokens(content);
    if (!tokens.length) return [];

    const byUsername = new Map(
      members
        .map((m) => m.profile)
        .filter((p) => !!p.username)
        .map((p) => [p.username!.toLowerCase(), p.id] as const),
    );
    const ids = new Set<string>();
    const missing: string[] = [];
    for (const token of tokens) {
      const id = byUsername.get(token);
      if (id) ids.add(id);
      else missing.push(token);
    }

    if (missing.length > 0 && activeServerId) {
      const { data, error } = await getSupabaseClient().rpc("resolve_server_mentions", {
        p_server_id: activeServerId,
        p_usernames: missing,
      });
      if (!error) {
        for (const row of (data ?? []) as { user_id: string }[]) ids.add(row.user_id);
      }
    }

    return [...ids];
  }, [members, activeServerId]);

  /**
   * Resolve @&role tokens to the role's current members. The role list is
   * small and already loaded; the membership query is authoritative because
   * the composer only holds a page of a large space's roster. Returning null
   * means the lookup failed, so the caller can refuse to silently send a
   * message that would not ping the people the author asked for.
   */
  const resolveRoleMentionIds = useCallback(async (content: string): Promise<string[] | null> => {
    if (!activeServerId) return [];
    const slugs = parseRoleMentionTokens(content);
    if (!slugs.length) return [];
    const roleIds = [...new Set(
      slugs
        .map((slug) => serverRoles.find(
          (role) => !role.is_default && roleMentionSlug(role.name).toLowerCase() === slug,
        )?.id)
        .filter((id): id is string => !!id),
    )];
    if (!roleIds.length) return [];
    const { data, error } = await getSupabaseClient()
      .from("member_roles")
      .select("user_id")
      .eq("server_id", activeServerId)
      .in("role_id", roleIds);
    if (error) return null;
    return [...new Set(
      ((data ?? []) as { user_id: string }[])
        .map((row) => row.user_id)
        .filter((id) => id !== userId),
    )];
  }, [activeServerId, serverRoles, userId]);

  const sendChannelMessage = useCallback(async (content: string, options: MessageSendOptions = {}) => {
    if (!userId || !activeChannelId || !profile) return "No channel selected";
    if (hasRestriction("send_messages")) return "Your account is restricted from sending messages.";
    markActivity();
    const { attachment, replyToId, replyPing, pendingFile, pendingFiles, maxUploadBytes } = options;
    const normalized = normalizeMessageContent(content);
    if (!normalized && !attachment && !pendingFile && !pendingFiles?.length) return "Empty message";
    const wordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (wordErr) return wordErr;
    const [resolvedMentionIds, roleMemberIds] = await Promise.all([
      resolveServerMentionIds(normalized),
      resolveRoleMentionIds(normalized),
    ]);
    if (roleMemberIds === null) return "Could not resolve that role mention. Try again.";
    if (roleMemberIds.length > 0 && !serverPermissions.mention_everyone) {
      return "You do not have permission to mention roles.";
    }
    const mentionIds = [...new Set([...resolvedMentionIds, ...roleMemberIds])];
    // Role pings need mention_everyone (checked above) and, like @everyone,
    // have no size cap; the 10 cap is for hand-typed @user pings (0227).
    if (roleMemberIds.length === 0 && mentionIds.length > 10) {
      return "Too many mentions in one message (max 10).";
    }
    if (userId) {
      const pingErr = checkMentionSend(userId, roleMemberIds.length > 0 ? resolvedMentionIds : mentionIds, normalized);
      if (pingErr) return pingErr;
    }

    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // One message carries the whole set; `pendingFile` is the single-file
    // form the GIF and poll callers still use.
    const files = (pendingFiles?.length ? pendingFiles : pendingFile ? [pendingFile] : [])
      .slice(0, MAX_ATTACHMENTS);

    let blobUrl: string | null = null;
    // A sticker is kept only in the `attachments` array (see legacyAttachment).
    const legacyAtt = legacyAttachment(attachment);
    let attUrl = legacyAtt?.url ?? null;
    let attType = legacyAtt?.type ?? null;
    let attName = legacyAtt?.name ?? null;
    let attSize = legacyAtt?.size ?? null;
    let attKey = legacyAtt?.key ?? null;

    // Local previews so the grid appears immediately; revoked once the real
    // URLs come back.
    const localUrls = files.map((f) => URL.createObjectURL(f));
    let optimisticAttachments: StoredAttachment[] = files.map((f, i) => ({
      url: localUrls[i],
      type: attachmentKind(f),
      name: f.name,
      size: f.size,
    }));
    if (files.length > 0) {
      blobUrl = localUrls[0];
      attUrl = localUrls[0];
      attType = attachmentKind(files[0]);
      attName = files[0].name;
      attSize = files[0].size;
    } else if (attachment && attachment.type !== "poll" && attachment.type !== "activity") {
      optimisticAttachments = [{
        url: attachment.url,
        type: (attachment.type as StoredAttachment["type"]) ?? "file",
        name: attachment.name ?? null,
        size: attachment.size ?? null,
      }];
    }

    const optimistic: Message & { author: Profile } & { uploadProgress?: number } = {
      id: tempId,
      channel_id: activeChannelId,
      author_id: userId,
      content: normalized,
      attachment_url: attUrl,
      attachment_type: attType,
      attachment_key: attKey,
      attachment_name: attName,
      attachment_size: attSize,
      attachments: optimisticAttachments,
      reply_to_id: replyToId ?? null,
      mentions: mentionIds,
      created_at: new Date().toISOString(),
      edited_at: null,
      author: profile,
      sending: true,
      uploadProgress: files.length > 0 ? 0 : undefined,
      display_id: 0,
    };
    setMessages((prev) => {
      const next = [...prev, optimistic];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setChannelHasMore(true);
      return windowed;
    });

    if (files.length > 0) {
      try {
        const uploaded = await uploadAttachments(files, {
          maxUploadBytes,
          onProgress: (percent) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempId ? { ...m, uploadProgress: percent } : m,
              ),
            );
          },
        });
        optimisticAttachments = uploaded;
        const legacy = legacyColumns(uploaded);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? { ...m, ...legacy, attachments: uploaded, uploadProgress: undefined }
              : m,
          ),
        );
        attUrl = legacy.attachment_url;
        attKey = legacy.attachment_key;
        attType = legacy.attachment_type;
        attName = legacy.attachment_name;
        attSize = legacy.attachment_size;
        localUrls.forEach((u) => URL.revokeObjectURL(u));
      } catch (err) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        localUrls.forEach((u) => URL.revokeObjectURL(u));
        return uploadErrorMessage(err);
      }
    }

    const row = {
      channel_id: activeChannelId,
      author_id: userId,
      content: normalized,
      attachment_url: attUrl,
      attachment_type: attType,
      attachment_key: attKey,
      attachment_name: attName,
      attachment_size: attSize,
      attachments: optimisticAttachments.length > 0 ? optimisticAttachments : null,
      reply_to_id: replyToId ?? null,
      mentions: mentionIds,
    };
    const insertRow = (values: Record<string, unknown>) => getSupabaseClient()
      .from("messages")
      .insert(values)
      .select("*, author:profiles(*)")
      .single();
    // reply_ping is only sent when switched off: the column defaults to on
    // (0288). Where that column doesn't exist yet, send the reply without it
    // rather than fail it.
    let { data, error } = await insertRow(replyToId && replyPing === false ? { ...row, reply_ping: false } : row);
    if (error && replyToId && replyPing === false && /reply_ping/.test(`${error.message} ${error.details ?? ""}`)) {
      ({ data, error } = await insertRow(row));
    }

    if (error) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      return mapMessageError(error.message);
    }
    const saved = data as Message & { author: Profile };
    saved.sending = false;
    setMessages((prev) => {
      if (onScreenRef.current.channel !== activeChannelId) return prev;
      const without = prev.filter((m) => m.id !== tempId && m.id !== saved.id && !(m.id.startsWith("opt-") && matchesOptimisticRow(m, saved)));
      const next = [...without, saved];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setChannelHasMore(true);
      return windowed;
    });
    fireTetherAsk(saved.id, "server", normalized);
    return null;
  }, [userId, activeChannelId, profile, resolveServerMentionIds, resolveRoleMentionIds, serverPermissions, markActivity, fireTetherAsk, hasRestriction]);

  const sendDmMessage = useCallback(async (content: string, options: MessageSendOptions = {}) => {
    if (!userId || !activeDmThreadId || !profile) return "No conversation selected";
    if (hasRestriction("send_messages")) return "Your account is restricted from sending messages.";
    markActivity();
    const { attachment, replyToId, pendingFile, pendingFiles, maxUploadBytes } = options;
    const normalized = normalizeMessageContent(content);
    if (!normalized && !attachment && !pendingFile && !pendingFiles?.length) return "Empty message";
    const wordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (wordErr) return wordErr;

    const thread = dmThreads.find((t) => t.id === activeDmThreadId);
    const other = thread ? [thread.friend] : [];
    if (userId) {
      const pingErr = checkMentionSend(userId, parseMentions(normalized, other, userId), normalized);
      if (pingErr) return pingErr;
    }
    // Replying to a request accepts it (the database does the same on insert),
    // so the conversation moves into the DM list straight away.
    if (thread && incomingRequestIds.has(thread.id)) {
      const acceptedAt = new Date().toISOString();
      setDmThreads((prev) => prev.map((t) => (t.id === thread.id ? { ...t, accepted_at: acceptedAt, request_ignored_at: null } : t)));
    }
    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // One message carries the whole set; `pendingFile` is the single-file
    // form the GIF and poll callers still use.
    const files = (pendingFiles?.length ? pendingFiles : pendingFile ? [pendingFile] : [])
      .slice(0, MAX_ATTACHMENTS);

    let blobUrl: string | null = null;
    // A sticker is kept only in the `attachments` array (see legacyAttachment).
    const legacyAtt = legacyAttachment(attachment);
    let attUrl = legacyAtt?.url ?? null;
    let attType = legacyAtt?.type ?? null;
    let attName = legacyAtt?.name ?? null;
    let attSize = legacyAtt?.size ?? null;
    let attKey = legacyAtt?.key ?? null;

    // Local previews so the grid appears immediately; revoked once the real
    // URLs come back.
    const localUrls = files.map((f) => URL.createObjectURL(f));
    let optimisticAttachments: StoredAttachment[] = files.map((f, i) => ({
      url: localUrls[i],
      type: attachmentKind(f),
      name: f.name,
      size: f.size,
    }));
    if (files.length > 0) {
      blobUrl = localUrls[0];
      attUrl = localUrls[0];
      attType = attachmentKind(files[0]);
      attName = files[0].name;
      attSize = files[0].size;
    } else if (attachment && attachment.type !== "poll" && attachment.type !== "activity") {
      optimisticAttachments = [{
        url: attachment.url,
        type: (attachment.type as StoredAttachment["type"]) ?? "file",
        name: attachment.name ?? null,
        size: attachment.size ?? null,
      }];
    }

    const optimistic: DmMessage & { author: Profile } & { uploadProgress?: number } = {
      id: tempId,
      thread_id: activeDmThreadId,
      author_id: userId,
      content: normalized,
      attachment_url: attUrl,
      attachment_type: attType,
      attachment_key: attKey,
      attachment_name: attName,
      attachment_size: attSize,
      // Drawn straight away for a sticker, which has nothing in the columns above.
      attachments: optimisticAttachments,
      reply_to_id: replyToId ?? null,
      mentions: parseMentions(normalized, other, userId),
      created_at: new Date().toISOString(),
      edited_at: null,
      author: profile,
      sending: true,
      uploadProgress: files.length > 0 ? 0 : undefined,
      display_id: 0,
    };
    setDmMessages((prev) => {
      const next = [...prev, optimistic];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setDmHasMore(true);
      return windowed;
    });
    bumpDmThreadActivity(activeDmThreadId, optimistic.created_at);

    if (files.length > 0) {
      try {
        const uploaded = await uploadAttachments(files, {
          maxUploadBytes,
          onProgress: (percent) => {
            setDmMessages((prev) =>
              prev.map((m) =>
                m.id === tempId ? { ...m, uploadProgress: percent } : m,
              ),
            );
          },
        });
        optimisticAttachments = uploaded;
        const legacy = legacyColumns(uploaded);
        setDmMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? { ...m, ...legacy, attachments: uploaded, uploadProgress: undefined }
              : m,
          ),
        );
        attUrl = legacy.attachment_url;
        attKey = legacy.attachment_key;
        attType = legacy.attachment_type;
        attName = legacy.attachment_name;
        attSize = legacy.attachment_size;
        localUrls.forEach((u) => URL.revokeObjectURL(u));
      } catch (err) {
        setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
        localUrls.forEach((u) => URL.revokeObjectURL(u));
        return uploadErrorMessage(err);
      }
    }

    const mentionIds = parseMentions(normalized, other, userId);
    const { data, error } = await getSupabaseClient()
      .from("dm_messages")
      .insert({
        thread_id: activeDmThreadId,
        author_id: userId,
        content: normalized,
        attachment_url: attUrl,
        attachment_type: attType,
        attachment_key: attKey,
        attachment_name: attName,
        attachment_size: attSize,
        attachments: optimisticAttachments.length > 0 ? optimisticAttachments : null,
        reply_to_id: replyToId ?? null,
        mentions: mentionIds,
      })
      .select("*, author:profiles(*)")
      .single();

    if (error) {
      setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
      return mapMessageError(error.message);
    }
    const saved = data as DmMessage & { author: Profile };
    saved.sending = false;
    setDmMessages((prev) => {
      if (onScreenRef.current.dm !== activeDmThreadId) return prev;
      const without = prev.filter((m) => m.id !== tempId && m.id !== saved.id && !(m.id.startsWith("opt-") && matchesOptimisticRow(m, saved)));
      const next = [...without, saved];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setDmHasMore(true);
      return windowed;
    });
    bumpDmThreadActivity(activeDmThreadId, saved.created_at);
    // A DM with Tether itself is a direct conversation: every message asks.
    const isTetherThread = !!tetherProfile?.id && thread?.friend?.id === tetherProfile.id;
    fireTetherAsk(saved.id, "dm", normalized, isTetherThread ? { force: true } : undefined);
    return null;
  }, [userId, activeDmThreadId, profile, dmThreads, bumpDmThreadActivity, markActivity, fireTetherAsk, tetherProfile, hasRestriction, incomingRequestIds]);

  // Sending into a conversation that is only just being opened. The function
  // a component holds still points at whichever chat was open when it drew, so
  // the message was dropped, or went to that chat instead.
  const sendDmMessageRef = useRef(sendDmMessage);
  const openDmFriendRef = useRef<string | null>(null);
  useEffect(() => {
    sendDmMessageRef.current = sendDmMessage;
    openDmFriendRef.current = viewMode === "dm"
      ? dmThreads.find((thread) => thread.id === activeDmThreadId)?.friend?.id ?? null
      : null;
  });
  const messageFriend = useCallback(async (friendId: string, content: string): Promise<string | null> => {
    const error = await openDmWithFriend(friendId);
    if (error) return error;
    const started = Date.now();
    while (openDmFriendRef.current !== friendId) {
      if (Date.now() - started > 5_000) return "Couldn't send your message. Please try again.";
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    return sendDmMessageRef.current(content);
  }, [openDmWithFriend]);

  const sendGroupMessage = useCallback(async (content: string, options: MessageSendOptions = {}) => {
    if (!userId || !activeGroupChatId || !profile) return "No group selected";
    if (hasRestriction("send_messages")) return "Your account is restricted from sending messages.";
    markActivity();
    const { attachment, replyToId, pendingFile, pendingFiles, maxUploadBytes } = options;
    const normalized = normalizeMessageContent(content);
    if (!normalized && !attachment && !pendingFile && !pendingFiles?.length) return "Empty message";
    const wordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (wordErr) return wordErr;

    const group = groupChats.find((g) => g.id === activeGroupChatId);
    if (userId) {
      const pingErr = checkMentionSend(userId, parseMentions(normalized, group?.members ?? [], userId), normalized);
      if (pingErr) return pingErr;
    }
    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // One message carries the whole set; `pendingFile` is the single-file
    // form the GIF and poll callers still use.
    const files = (pendingFiles?.length ? pendingFiles : pendingFile ? [pendingFile] : [])
      .slice(0, MAX_ATTACHMENTS);

    let blobUrl: string | null = null;
    // A sticker is kept only in the `attachments` array (see legacyAttachment).
    const legacyAtt = legacyAttachment(attachment);
    let attUrl = legacyAtt?.url ?? null;
    let attType = legacyAtt?.type ?? null;
    let attName = legacyAtt?.name ?? null;
    let attSize = legacyAtt?.size ?? null;
    let attKey = legacyAtt?.key ?? null;

    // Local previews so the grid appears immediately; revoked once the real
    // URLs come back.
    const localUrls = files.map((f) => URL.createObjectURL(f));
    let optimisticAttachments: StoredAttachment[] = files.map((f, i) => ({
      url: localUrls[i],
      type: attachmentKind(f),
      name: f.name,
      size: f.size,
    }));
    if (files.length > 0) {
      blobUrl = localUrls[0];
      attUrl = localUrls[0];
      attType = attachmentKind(files[0]);
      attName = files[0].name;
      attSize = files[0].size;
    } else if (attachment && attachment.type !== "poll" && attachment.type !== "activity") {
      optimisticAttachments = [{
        url: attachment.url,
        type: (attachment.type as StoredAttachment["type"]) ?? "file",
        name: attachment.name ?? null,
        size: attachment.size ?? null,
      }];
    }

    const optimistic: GroupMessage & { author: Profile } & { uploadProgress?: number } = {
      id: tempId,
      group_id: activeGroupChatId,
      author_id: userId,
      content: normalized,
      attachment_url: attUrl,
      attachment_type: attType,
      attachment_key: attKey,
      attachment_name: attName,
      attachment_size: attSize,
      // Drawn straight away for a sticker, which has nothing in the columns above.
      attachments: optimisticAttachments,
      reply_to_id: replyToId ?? null,
      mentions: parseMentions(normalized, group?.members ?? [], userId),
      created_at: new Date().toISOString(),
      edited_at: null,
      author: profile,
      sending: true,
      uploadProgress: files.length > 0 ? 0 : undefined,
      display_id: 0,
    };
    setGroupMessages((prev) => {
      const next = [...prev, optimistic];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setGroupHasMore(true);
      return windowed;
    });
    setGroupChats((prev) => prev.map((g) => (g.id === activeGroupChatId ? { ...g, last_message_at: optimistic.created_at } : g)));

    if (files.length > 0) {
      try {
        const uploaded = await uploadAttachments(files, {
          maxUploadBytes,
          onProgress: (percent) => {
            setGroupMessages((prev) =>
              prev.map((m) =>
                m.id === tempId ? { ...m, uploadProgress: percent } : m,
              ),
            );
          },
        });
        optimisticAttachments = uploaded;
        const legacy = legacyColumns(uploaded);
        setGroupMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? { ...m, ...legacy, attachments: uploaded, uploadProgress: undefined }
              : m,
          ),
        );
        attUrl = legacy.attachment_url;
        attKey = legacy.attachment_key;
        attType = legacy.attachment_type;
        attName = legacy.attachment_name;
        attSize = legacy.attachment_size;
        localUrls.forEach((u) => URL.revokeObjectURL(u));
      } catch (err) {
        setGroupMessages((prev) => prev.filter((m) => m.id !== tempId));
        localUrls.forEach((u) => URL.revokeObjectURL(u));
        return uploadErrorMessage(err);
      }
    }

    const mentionIds = parseMentions(normalized, group?.members ?? [], userId);
    const { data, error } = await getSupabaseClient()
      .from("group_messages")
      .insert({
        group_id: activeGroupChatId,
        author_id: userId,
        content: normalized,
        attachment_url: attUrl,
        attachment_type: attType,
        attachment_key: attKey,
        attachment_name: attName,
        attachment_size: attSize,
        attachments: optimisticAttachments.length > 0 ? optimisticAttachments : null,
        reply_to_id: replyToId ?? null,
        mentions: mentionIds,
      })
      .select("*, author:profiles(*)")
      .single();

    if (error) {
      setGroupMessages((prev) => prev.filter((m) => m.id !== tempId));
      return mapGroupChatError(error.message);
    }
    const saved = data as GroupMessage & { author: Profile };
    saved.sending = false;
    setGroupMessages((prev) => {
      if (onScreenRef.current.group !== activeGroupChatId) return prev;
      const without = prev.filter((m) => m.id !== tempId && m.id !== saved.id && !(m.id.startsWith("opt-") && matchesOptimisticRow(m, saved)));
      const next = [...without, saved];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setGroupHasMore(true);
      return windowed;
    });
    fireTetherAsk(saved.id, "group", normalized);
    return null;
  }, [userId, activeGroupChatId, profile, groupChats, markActivity, fireTetherAsk, hasRestriction]);

  const deleteMessage = useCallback(async (messageId: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== messageId));

    const { data, error } = await getSupabaseClient()
      .from("messages")
      .delete()
      .eq("id", messageId)
      .select("id");
    if ((error || !data?.length) && activeChannelId) await loadMessages(activeChannelId);
  }, [activeChannelId, loadMessages]);

  const sendNoteRef = useRef<((content: string, options?: MessageSendOptions) => Promise<string | null>) | null>(null);
  const sendNote = useCallback(async (content: string, options: MessageSendOptions = {}): Promise<string | null> => {
    if (!userId) return "Not signed in";
    markActivity();
    const { attachment, replyToId, pendingFile, pendingFiles, maxUploadBytes } = options;
    // A note holds one file, so several become one note each, in order,
    // with the words on the first. Only the first used to be kept.
    if (pendingFiles && pendingFiles.length > 1 && sendNoteRef.current) {
      const send = sendNoteRef.current;
      for (const [i, file] of pendingFiles.slice(0, MAX_ATTACHMENTS).entries()) {
        const err = await send(i === 0 ? content : "", {
          ...options,
          replyToId: i === 0 ? replyToId : undefined,
          pendingFile: undefined,
          pendingFiles: [file],
        });
        if (err) return err;
      }
      return null;
    }
    const normalized = normalizeMessageContent(content);
    if (!normalized && !attachment && !pendingFile && !pendingFiles?.length) return "Empty note";
    const charErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (charErr) return charErr;

    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // One message carries the whole set; `pendingFile` is the single-file
    // form the GIF and poll callers still use.
    const files = (pendingFiles?.length ? pendingFiles : pendingFile ? [pendingFile] : [])
      .slice(0, MAX_ATTACHMENTS);

    let blobUrl: string | null = null;
    // A sticker is kept only in the `attachments` array (see legacyAttachment).
    const legacyAtt = legacyAttachment(attachment);
    let attUrl = legacyAtt?.url ?? null;
    let attType = legacyAtt?.type ?? null;
    let attName = legacyAtt?.name ?? null;
    let attSize = legacyAtt?.size ?? null;
    let attKey = legacyAtt?.key ?? null;

    // Local previews so the grid appears immediately; revoked once the real
    // URLs come back.
    const localUrls = files.map((f) => URL.createObjectURL(f));
    let optimisticAttachments: StoredAttachment[] = files.map((f, i) => ({
      url: localUrls[i],
      type: attachmentKind(f),
      name: f.name,
      size: f.size,
    }));
    if (files.length > 0) {
      blobUrl = localUrls[0];
      attUrl = localUrls[0];
      attType = attachmentKind(files[0]);
      attName = files[0].name;
      attSize = files[0].size;
    } else if (attachment && attachment.type !== "poll" && attachment.type !== "activity") {
      optimisticAttachments = [{
        url: attachment.url,
        type: (attachment.type as StoredAttachment["type"]) ?? "file",
        name: attachment.name ?? null,
        size: attachment.size ?? null,
      }];
    }

    const optimistic: Note = {
      id: tempId,
      user_id: userId,
      content: normalized,
      attachment_url: attUrl,
      attachment_type: attType,
      attachment_key: attKey,
      attachment_name: attName,
      attachment_size: attSize,
      reply_to_id: replyToId ?? null,
      pinned: false,
      created_at: new Date().toISOString(),
      edited_at: null,
      sending: true,
      uploadProgress: files.length > 0 ? 0 : undefined,
    };
    setNotes((prev) => {
      const next = [...prev, optimistic];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setNotesHasMore(true);
      return windowed;
    });

    if (files.length > 0) {
      try {
        const uploaded = await uploadAttachments(files, {
          maxUploadBytes,
          onProgress: (percent) => {
            setNotes((prev) =>
              prev.map((n) => (n.id === tempId ? { ...n, uploadProgress: percent } : n)),
            );
          },
        });
        // Notes hold a single attachment, so only the first is kept.
        const legacy = legacyColumns(uploaded);
        setNotes((prev) =>
          prev.map((n) =>
            n.id === tempId
              ? { ...n, ...legacy, uploadProgress: undefined }
              : n,
          ),
        );
        attUrl = legacy.attachment_url;
        attKey = legacy.attachment_key;
        attType = legacy.attachment_type;
        attName = legacy.attachment_name;
        attSize = legacy.attachment_size;
        localUrls.forEach((u) => URL.revokeObjectURL(u));
      } catch (err) {
        setNotes((prev) => prev.filter((n) => n.id !== tempId));
        localUrls.forEach((u) => URL.revokeObjectURL(u));
        return uploadErrorMessage(err);
      }
    }

    const { data, error } = await getSupabaseClient()
      .from("notes")
      .insert({
        user_id: userId,
        content: normalized,
        attachment_url: attUrl,
        attachment_type: attType,
        attachment_key: attKey,
        attachment_name: attName,
        attachment_size: attSize,
        reply_to_id: replyToId ?? null,
      })
      .select("*")
      .single();

    if (error) {
      setNotes((prev) => prev.filter((n) => n.id !== tempId));
      return friendlyMessage(error.message);
    }
    const saved = data as Note;
    setNotes((prev) => {
      const without = prev.filter((n) => n.id !== tempId && n.id !== saved.id);
      const next = [...without, saved];
      const { messages: windowed, trimmed } = trimToLatestWindow(next);
      if (trimmed) setNotesHasMore(true);
      return windowed;
    });
    return null;
  }, [userId, markActivity]);
  sendNoteRef.current = sendNote;

  const editNote = useCallback(async (noteId: string, content: string) => {
    if (!userId) return "Not signed in";
    const normalized = normalizeMessageContent(content);
    const target = notes.find((n) => n.id === noteId);

    if (!normalized && !target?.attachment_url) return "Note cannot be empty";
    const editedAt = new Date().toISOString();
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, content: normalized, edited_at: editedAt } : n)),
    );
    const { error } = await getSupabaseClient()
      .from("notes")
      .update({ content: normalized, edited_at: editedAt })
      .eq("id", noteId)
      .eq("user_id", userId);
    if (error) {
      await loadNotes(userId);
      return friendlyMessage(error.message);
    }
    return null;
  }, [userId, notes, loadNotes]);

  const deleteNote = useCallback(async (noteId: string) => {
    if (!userId) return;
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
    const { error } = await getSupabaseClient()
      .from("notes")
      .delete()
      .eq("id", noteId)
      .eq("user_id", userId);
    if (error) await loadNotes(userId);
  }, [userId, loadNotes]);

  const toggleNotePinned = useCallback(async (noteId: string) => {
    if (!userId) return;
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;
    const next = !target.pinned;
    setNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, pinned: next } : n)));
    const { error } = await getSupabaseClient()
      .from("notes")
      .update({ pinned: next })
      .eq("id", noteId)
      .eq("user_id", userId);
    if (error) await loadNotes(userId);
  }, [userId, notes, loadNotes]);

  const loadPinnedMessages = useCallback(async (sourceType: PinnedSourceType, sourceId: string) => {
    if (!userId) return;
    const key = `${sourceType}:${sourceId}`;
    const { data } = await getSupabaseClient().rpc("get_pinned_messages", {
      p_source_type: sourceType,
      p_source_id: sourceId,
    });
    if (data) setPinnedBySource((prev) => ({ ...prev, [key]: data as PinnedMessage[] }));
  }, [userId]);

  const pinMessage = useCallback(
    async (
      sourceType: PinnedSourceType,
      sourceId: string,
      message: { id: string; author_id: string | null; content: string },
    ) => {
      if (!userId) return;
      await getSupabaseClient().rpc("pin_message", {
        p_source_type: sourceType,
        p_source_id: sourceId,
        p_message_id: message.id,
        p_content: message.content ?? "",
        p_author_id: message.author_id,
      });
      await loadPinnedMessages(sourceType, sourceId);
    },
    [userId, loadPinnedMessages],
  );

  const unpinMessage = useCallback(
    async (sourceType: PinnedSourceType, sourceId: string, messageId: string) => {
      if (!userId) return;
      await getSupabaseClient().rpc("unpin_message", {
        p_source_type: sourceType,
        p_source_id: sourceId,
        p_message_id: messageId,
      });
      await loadPinnedMessages(sourceType, sourceId);
    },
    [userId, loadPinnedMessages],
  );

  const deleteDmMessage = useCallback(async (messageId: string) => {
    setDmMessages((prev) => prev.filter((m) => m.id !== messageId));
    const { error } = await getSupabaseClient().from("dm_messages").delete().eq("id", messageId);
    if (error && activeDmThreadId) await loadDmMessages(activeDmThreadId);
  }, [activeDmThreadId, loadDmMessages]);

  const editChannelMessage = useCallback(async (messageId: string, content: string) => {
    if (!userId || !activeChannelId) return "Not signed in";
    const normalized = normalizeMessageContent(content);
    if (!normalized) return "Message cannot be empty";
    const editWordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (editWordErr) return editWordErr;
    const editedAt = new Date().toISOString();
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, content: normalized, edited_at: editedAt } : m)),
    );
    const { error } = await getSupabaseClient()
      .from("messages")
      .update({ content: normalized, edited_at: editedAt })
      .eq("id", messageId)
      .eq("author_id", userId);
    if (error) {
      await loadMessages(activeChannelId);
      return friendlyMessage(error.message);
    }
    return null;
  }, [userId, activeChannelId, loadMessages]);

  const editDmMessage = useCallback(async (messageId: string, content: string) => {
    if (!userId || !activeDmThreadId) return "Not signed in";
    const normalized = normalizeMessageContent(content);
    if (!normalized) return "Message cannot be empty";
    const editWordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (editWordErr) return editWordErr;
    const editedAt = new Date().toISOString();
    setDmMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, content: normalized, edited_at: editedAt } : m)),
    );
    const { error } = await getSupabaseClient()
      .from("dm_messages")
      .update({ content: normalized, edited_at: editedAt })
      .eq("id", messageId)
      .eq("author_id", userId);
    if (error) {
      await loadDmMessages(activeDmThreadId);
      return friendlyMessage(error.message);
    }
    return null;
  }, [userId, activeDmThreadId, loadDmMessages]);

  const editGroupMessage = useCallback(async (messageId: string, content: string) => {
    if (!userId || !activeGroupChatId) return "Not signed in";
    const normalized = normalizeMessageContent(content);
    if (!normalized) return "Message cannot be empty";
    const editWordErr = messageCharLimitError(normalized, maxMessageCharsRef.current);
    if (editWordErr) return editWordErr;
    const editedAt = new Date().toISOString();
    setGroupMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, content: normalized, edited_at: editedAt } : m)),
    );
    const { error } = await getSupabaseClient()
      .from("group_messages")
      .update({ content: normalized, edited_at: editedAt })
      .eq("id", messageId)
      .eq("author_id", userId);
    if (error) {
      await loadGroupMessages(activeGroupChatId);
      return friendlyMessage(error.message);
    }
    return null;
  }, [userId, activeGroupChatId, loadGroupMessages]);

  const toggleReaction = useCallback(async (context: MessageContext, messageId: string, emoji: string) => {
    if (!userId) return;
    const supabase = getSupabaseClient();
    const existing = messageReactions.find(
      (r) => r.context_type === context && r.message_id === messageId && r.user_id === userId && r.emoji === emoji,
    );
    if (existing) {
      setMessageReactions((prev) => prev.filter((r) => r.id !== existing.id));
      await supabase.from("message_reactions").delete().eq("id", existing.id);
      return;
    }
    // Optimistic add: the row appears instantly and is swapped for the saved
    // row (or removed on failure) once the server responds.
    const tempId = `opt-rxn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setMessageReactions((prev) => [
      ...prev,
      {
        id: tempId,
        context_type: context,
        message_id: messageId,
        user_id: userId,
        emoji,
        created_at: new Date().toISOString(),
      },
    ]);
    const { data, error } = await supabase
      .from("message_reactions")
      .insert({ context_type: context, message_id: messageId, user_id: userId, emoji })
      .select("*")
      .single();
    if (!error && data) {
      // Swap the optimistic row for the saved one so counts stay exact.
      setMessageReactions((prev) => prev.map((r) => (r.id === tempId ? (data as MessageReaction) : r)));
    } else {
      // Nothing landed: pull the optimistic row back out.
      setMessageReactions((prev) => prev.filter((r) => r.id !== tempId));
    }
  }, [userId, messageReactions]);

  const markNotificationsRead = useCallback(async () => {
    if (!userId) return;
    await getSupabaseClient().from("notifications").update({ read: true }).eq("user_id", userId).eq("read", false);
    setChannelMentionMap(new Map());
    setServerMentionCounts(new Map());
    await loadNotifications(userId);
  }, [userId, loadNotifications]);

  const markNotificationsSeen = useCallback(async () => {
    if (!userId) return;
    const now = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => (n.seen_at ? n : { ...n, seen_at: now })),
    );
    await getSupabaseClient()
      .from("notifications")
      .update({ seen_at: now })
      .eq("user_id", userId)
      .is("seen_at", null);
    await loadNotifications(userId);
  }, [userId, loadNotifications]);

  const markNotificationRead = useCallback(async (id: string) => {
    if (!userId) return;
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    await getSupabaseClient().from("notifications").update({ read: true }).eq("id", id).eq("user_id", userId);
    await loadNotifications(userId);
  }, [userId, loadNotifications]);

  const loadVoicePresence = useCallback(async (channelId: string) => {
    const supabase = getSupabaseClient();
    const { data: rows } = await supabase
      .from("voice_presence_live")
      .select("*")
      .eq("channel_id", channelId);
    if (!rows?.length) {
      setVoicePresence([]);
      return;
    }
    const map = await fetchProfilesByIds(supabase, rows.map((r) => r.user_id));
    setVoicePresence(
      inVoiceOrder(rows).map((r) => ({ ...r, profile: map.get(r.user_id)! })).filter((r) => r.profile),
    );
  }, []);

  const setMaxMessageChars = useCallback((n: number) => { maxMessageCharsRef.current = n; }, []);
  const setMaxBioLength = useCallback((n: number) => { maxBioLengthRef.current = n; }, []);

  const getChannelMentionCount = useCallback(
    (channelId: string) => channelMentionMap.get(channelId) ?? 0,
    [channelMentionMap],
  );

  const getServerMentionCount = useCallback(
    (serverId: string) => serverMentionCounts.get(serverId) ?? 0,
    [serverMentionCounts],
  );

  const getChannelUnreadCount = useCallback(
    (channelId: string) => channelUnreadMap.get(channelId) ?? 0,
    [channelUnreadMap],
  );

  // Dock / taskbar / tab badge. Mentions are the things that addressed you by
  // name — a channel ping, any DM, any group message — and get a count. Plain
  // channel traffic is unread but not urgent, so it only lights the dot.
  //
  // `userId` gates it so a signed-out window does not inherit the last
  // session's count, and the cleanup clears the badge on unmount (closing the
  // last desktop window otherwise leaves a stale number on the dock icon).
  const mentionTotal = useMemo(() => {
    let total = 0;
    for (const n of channelMentionMap.values()) total += n;
    for (const entry of dmUnreadMap.values()) total += entry.count;
    for (const n of groupUnreadMap.values()) total += n;
    return total;
  }, [channelMentionMap, dmUnreadMap, groupUnreadMap]);

  const hasUnread = useMemo(() => {
    if (mentionTotal > 0) return true;
    if (serverIndicators.size > 0) return true;
    for (const n of channelUnreadMap.values()) if (n > 0) return true;
    return false;
  }, [mentionTotal, serverIndicators, channelUnreadMap]);

  useEffect(() => {
    if (!userId) {
      clearAppBadge();
      return;
    }
    setAppBadge({ mentions: mentionTotal, unread: hasUnread });
  }, [userId, mentionTotal, hasUnread]);

  useEffect(() => () => clearAppBadge(), []);

  const handleVoiceJoinedChannel = useCallback((channelId: string | null) => {
    markActivity();
    setVoiceJoinedChannelId(channelId);
  }, [markActivity]);

  const handleCallPhase = useCallback((phase: "idle" | "outgoing" | "incoming" | "active") => {
    markActivity();
    setCallPhase(phase);
  }, [markActivity]);

  useEffect(() => {
    if (!configured || !userId) return;
    let live = true;
    const load = async () => {
      const { data } = await getSupabaseClient()
        .from("profiles")
        .select("id")
        .eq("is_bot", true)
        .eq("bot_online", true)
        .limit(1000);
      if (!live || !data) return;
      const ids = (data as { id: string }[]).map((r) => r.id).sort();
      setOnlineBots((prev) => (prev.join(",") === ids.join(",") ? prev : ids));
    };
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [configured, userId]);
  const presenceWithBots = useMemo<PresenceMap>(() => {
    if (onlineBots.length === 0) return presenceMap;
    const next = new Map(presenceMap);
    for (const id of onlineBots) if (!next.has(id)) next.set(id, "online");
    return next;
  }, [presenceMap, onlineBots]);

  const value: AppContextValue = {
    ready,
    hydrated,
    configured,
    session,
    user,
    profile,
    tetherProfile,
    officialProfile,
    subscriptionPlan,
    servers,
    categories,
    channels,
    members,
    serverRoles,
    messages,
    dmThreads: sortedDmThreads,
    dmMessages,
    notes,
    groupChats,
    groupMessages,
    messagesLoading,
    dmLoading,
    groupLoading,
    membersLoading,
    membersHasMore,
    loadMoreMembers,
    loadAllMembers,
    friendships,
    friends,
    pendingIncoming,
    pendingOutgoing,
    notifications,
    voicePresence,
    viewMode,
    activeServerId,
    activeChannelId,
    activeDmThreadId,
    activeGroupChatId,
    activeChannel,
    activeServer,
    micMuted,
    deafened,
    setMicMuted,
    setDeafened,
    signIn,
    signUp,
    requestPasswordReset,
    updatePassword,
    mfaRequired,
    refreshMfaStatus,
    signOut,
    refreshAll,
    refreshProfile,
    savedSessions,
    switchAccount,
    removeSavedAccount,
    registerAnonymousAccount,
    adoptAnonymousSession,
    loginAnonymousAccount,
    exportAnonymousData,
    purgeAnonymousAccount,
    requestAccountDeletion,
    cancelAccountDeletion,
    addingAccount,
    beginAddAccount,
    cancelAddAccount,
    addAccountPrefill,
    updateProfile,
    setViewHome,

    setViewDiscover,
    setViewNotes,
    selectServer,
    selectChannel,
    prefetchChannel,
    prefetchDm,
    selectDmThread,
    selectGroupChat,
    refreshGroupChats,
    createGroupChat,
    leaveGroupChat,
    inviteToGroup,
    renameGroupChat,
    setGroupChatIcon,
    deleteGroupMessage,
    groupCallCounts,
    openDmWithFriend,
    sendInviteToFriend,
    sendFriendRequest,
    respondFriendRequest,
    removeFriend,
    blockUser,
    unblockUser,
    blockedUserIds,
    isBlocked,
    isBlockedEitherWay,
    createServer,
    updateServer,
    deleteServer,
    leaveServer,
    joinServerByInvite,
    joinServerById,
    kickMember,
    transferOwnership,
    banMember,
    unbanMember,
    timeoutMember,
    removeMemberTimeout,
    removeGroupMember,
    loadMutuals,
    serverTimeouts,
    rosterVersion,
    serverBans,
    serverFolders,
    serverListState,
    loadServerOrganization,
    createFolder,
    renameFolder,
    setFolderColor,
    deleteFolder,
    reorderFolders,
    setServerSlot,
    reorderServers,
    createRole,
    updateRole,
    setMemberRoles,
    setSelfRoles,
    myTopRolePosition,
    canModerateMember,
    getMemberColor,
    getMemberIconRole,
    createChannel,
    renameChannel,
    setChannelReadOnly,
    deleteChannel,
    createCategory,
    renameCategory,
    deleteCategory,
    moveChannel,
    moveCategory,
    deleteRole,
    moveRole,
    sendChannelMessage,
    sendDmMessage,
    messageFriend,
    sendGroupMessage,
    editChannelMessage,
    editDmMessage,
    editGroupMessage,
    toggleReaction,
    messageReactions,
    deleteMessage,
    deleteDmMessage,
    sendNote,
    editNote,
    deleteNote,
    toggleNotePinned,
    pinnedBySource,
    loadPinnedMessages,
    pinMessage,
    unpinMessage,
    markNotificationsRead,
    catalystCounts,
    myCatalysts,
    refreshCatalysts,
    transferCatalyst,
    allocateCatalyst,
    withdrawCatalyst,
    customEmojiMap,
    markNotificationsSeen,
    markNotificationRead,
    routeToNotification,
    openChannelById,
    loadVoicePresence,
    voiceJoinedChannelId,
    setVoiceJoinedChannelId: handleVoiceJoinedChannel,
    setCallPhase: handleCallPhase,
    setMaxMessageChars,
    setMaxBioLength,
    dmUnreads,
    dmListEntries,
    messageRequests,
    isIncomingRequest,
    isOutgoingRequest,
    respondMessageRequest,
    serverUnreadIds,
    getDmUnreadCount,
    clearDmUnread,
    closeDmThread,
    unhideDmFriend,
    channelUnreadMap,
    markServerRead,
    getChannelUnreadCount,
    getChannelMentionCount,
    serverMentionCounts,
    getServerMentionCount,
    groupUnreadMap,
    getGroupUnreadCount,
    clearGroupUnread,
    presenceMap: presenceWithBots,
    listeningMap,
    activityMap,
    setGameActivity,
    channelHasMore,
    dmHasMore,
    groupHasMore,
    notesHasMore,
    loadMoreChannelMessages,
    loadChannelContextWindow,
    loadDmContextWindow,
    loadGroupContextWindow,
    loadMoreDmMessages,
    loadMoreGroupMessages,
    loadMoreNotes,
    platformBan,
    restrictions,
    refreshRestrictions,
    refreshPlatformAccess,
    serverPermissions,
    hasServerPermission,
    channelEffects,
    platformBanUser,
    platformUnbanUser,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp requires AppProvider");
  return ctx;
}

/**
 * Nullable version for components that also render outside the provider —
 * e.g. GiftCard, which mounts both inside chat (/app, provider present)
 * and standalone at /gift/[code] (no provider). Returns null instead of
 * throwing so those pages can SSR.
 */
export function useOptionalApp() {
  return useContext(AppContext);
}

export type { AppContextValue };

/**
 * Development only: mounts the app over a hand-built context value, so the
 * signed-in UI can be reviewed with sample data and no account or network.
 * Used by /dev/preview, which 404s in production builds.
 */
export function AppPreviewProvider({ value, children }: { value: AppContextValue; children: ReactNode }) {
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
