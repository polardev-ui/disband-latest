"use client";

import { alertDialog } from "@/lib/dialogs";
import { formatMessageTime } from "@/lib/utils";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  memo,
  forwardRef,
} from "react";
import { ChatMessage, shouldGroupMessages, buildReplyPreviews, type ChatMessageData } from "./ChatMessage";
import { MessageSkeleton } from "./MessageSkeleton";
import { ChatInput } from "./ChatInput";
import { ExpressionCardHost } from "./expressions/ExpressionCard";
import { ActivityModal } from "./activities/ActivityModal";
import { ReactionPicker } from "./MessageReactions";
import { IconArrowDown, IconHash, IconShield } from "@/components/icons";
import { useTypingPresence } from "@/hooks/useTypingPresence";
import { TypingIndicator } from "./TypingIndicator";
import { useApp } from "@/contexts/AppContext";
import { useI18n } from "@/contexts/I18nContext";
import { getSupabaseClient } from "@/lib/supabase/client";
import { toReplyAuthor, type MessageSendOptions, type MessageContext, type MessageReaction, type ReplyPreview } from "@/lib/messages";
import type { ChannelLite } from "@/lib/markdown";
import {
  findNewMessagesDividerId,
  markChatReadNow,
  setReadCursor,
  type ReadCursorScope,
} from "@/lib/read-cursors";
import {
  clearUnreadJump,
  isSeekingUnreadJump,
  seekingTimestamp,
} from "@/lib/notification-jump";
import type { Profile, ServerRole } from "@/lib/supabase/types";

/** Replies being written, by conversation, for this session. */
const pendingReplies = new Map<string, ReplyPreview>();

function NewMessagesDivider({ animate = true }: { animate?: boolean }) {
  const { t } = useI18n();
  return (
    <div
      className={`${animate ? "divider-in " : ""}relative mx-4 mb-2 mt-6 flex h-0 items-center border-t border-status-dnd`}
      role="separator"
      aria-label={t("New messages")}
    >
      <span className="absolute -top-[9px] right-0 rounded-full bg-status-dnd px-2 py-px text-[10px] font-bold uppercase leading-[15px] tracking-[0.04em] text-white">
        {t("New")}
      </span>
    </div>
  );
}

/** The "@" that heads a direct message. */
function AtIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M12 2C6.486 2 2 6.486 2 12s4.486 10 10 10c1.466 0 2.888-.322 4.229-.957l-.858-1.807A7.9 7.9 0 0 1 12 20c-4.411 0-8-3.589-8-8s3.589-8 8-8 8 3.589 8 8v1c0 .692-.313 2-1.5 2-1.396 0-1.494-1.819-1.5-2V8h-2v.025A4.954 4.954 0 0 0 12 7c-2.757 0-5 2.243-5 5s2.243 5 5 5c1.45 0 2.748-.631 3.662-1.621.588.796 1.501 1.621 2.838 1.621 2.273 0 3.5-2.061 3.5-4v-1c0-5.514-4.486-10-10-10Zm0 13c-1.654 0-3-1.346-3-3s1.346-3 3-3 3 1.346 3 3-1.346 3-3 3Z" />
    </svg>
  );
}

/** The date rule between days, centred text on a hairline. */
function DayDivider({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="relative mx-4 mb-1 mt-6 flex h-0 items-center justify-center border-t border-divider">
      <span className="rounded-full border border-divider bg-bg-primary px-2.5 py-0.5 text-[11px] font-semibold leading-[14px] text-text-muted">{label}</span>
    </div>
  );
}

function dayLabel(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

const REPLY_AUTHOR_COLUMNS = "id, username, display_name, avatar_url, accent_color, accent_color_2, avatar_crop, equipped_ring_effect";
const REPLY_TARGET_COLUMNS = `id, author_id, content, attachment_type, author:profiles(${REPLY_AUTHOR_COLUMNS})`;

interface ReplyTargetRow {
  id: string;
  author_id: string | null;
  content: string;
  attachment_type: ReplyPreview["attachment_type"];
  author?: Profile | Profile[] | null;
}

interface NoteReplyTargetRow {
  id: string;
  user_id: string;
  content: string;
  attachment_type: ReplyPreview["attachment_type"];
}

function replyTable(context: MessageContext): string {
  switch (context) {
    case "channel": return "messages";
    case "dm": return "dm_messages";
    case "group": return "group_messages";
    case "notes": return "notes";
  }
}

/**
 * Loads reply targets that aren't in the rendered message window. Replies used
 * to point at paginated-away history and render as "deleted"; reply_to_id is
 * only non-null while the target exists, so those quotes were simply missing
 * their data. Fetch a compact preview (content plus the author's avatar
 * fields) and let buildReplyPreviews merge it in.
 */
async function fetchReplyPreviews(
  context: MessageContext,
  ids: string[],
  noteAuthor: Profile | null | undefined,
): Promise<Map<string, ReplyPreview> | null> {
  if (ids.length === 0) return new Map();
  const supabase = getSupabaseClient();
  try {
    if (context === "notes") {
      const { data, error } = await supabase
        .from("notes")
        .select("id, user_id, content, attachment_type")
        .in("id", ids);
      if (error) return null;
      const out = new Map<string, ReplyPreview>();
      for (const row of (data ?? []) as NoteReplyTargetRow[]) {
        out.set(row.id, {
          id: row.id,
          author_id: row.user_id,
          content: row.content,
          attachment_type: row.attachment_type,
          author: toReplyAuthor(noteAuthor),
        });
      }
      return out;
    }

    const { data, error } = await supabase
      .from(replyTable(context))
      .select(REPLY_TARGET_COLUMNS)
      .in("id", ids);
    if (error) return null;
    const out = new Map<string, ReplyPreview>();
    for (const row of (data ?? []) as ReplyTargetRow[]) {
      const author = Array.isArray(row.author) ? row.author[0] : row.author;
      out.set(row.id, {
        id: row.id,
        author_id: row.author_id,
        content: row.content,
        attachment_type: row.attachment_type,
        author: toReplyAuthor(author),
      });
    }
    return out;
  } catch {
    return null;
  }
}

function useReplyPreviews(
  messages: ChatMessageData[],
  messageContext: MessageContext,
  noteAuthor: Profile | null | undefined,
): ReadonlyMap<string, ReplyPreview> {
  const [previews, setPreviews] = useState<Map<string, ReplyPreview>>(() => new Map());
  const requestedRef = useRef<Set<string>>(new Set());
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  useEffect(() => {
    const loaded = new Set(messages.map((m) => m.id));
    const ids: string[] = [];
    for (const m of messages) {
      const id = m.reply_to_id;
      if (!id || loaded.has(id) || previews.has(id) || requestedRef.current.has(id)) continue;
      requestedRef.current.add(id);
      ids.push(id);
    }
    if (ids.length === 0) return;

    void fetchReplyPreviews(messageContext, ids, noteAuthor).then((found) => {
      if (!aliveRef.current) return;
      if (!found) {
        for (const id of ids) requestedRef.current.delete(id);
        return;
      }
      if (found.size === 0) return;
      setPreviews((prev) => {
        const next = new Map(prev);
        for (const [id, preview] of found) next.set(id, preview);
        return next;
      });
    });
  }, [messages, messageContext, noteAuthor, previews]);

  return previews;
}

export interface ChatCanvasHandle {
  setReplyTo: (reply: ReplyPreview | null) => void;
  setEditing: (edit: { id: string; content: string } | null) => void;
  openReactionPicker: (messageId: string, x: number, y: number) => void;
  jumpToMessage: (messageId: string) => void;
  highlightMessage: (messageId: string | null) => void;
}

/** Shared empty list so reaction-less rows keep a stable reference. */
const EMPTY_REACTIONS: MessageReaction[] = [];

interface MessageRowProps {
  message: ChatMessageData;
  grouped: boolean;
  /** Set on the first message of a new calendar day. */
  dayBreak?: string | null;
  showDivider: boolean;
  dividerAnimate: boolean;
  highlight: boolean;
  currentUserId?: string | null;
  currentUserName?: string | null;
  authorColor?: string | null;
  authorRoleIcon?: string | null;
  authorRoleName?: string | null;
  blocked?: boolean;
  reactions: MessageReaction[];
  members: Profile[];
  channels?: ChannelLite[];
  roles?: ServerRole[];
  myRoleIds?: string[];
  customEmoji?: Record<string, string>;
  canReact: boolean;
  canForward: boolean;
  onAuthorClick?: (profile: Profile) => void;
  onAuthorContextMenu?: (profile: Profile, e: React.MouseEvent) => void;
  onChannelClick?: (channelId: string) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onMessageContext: (message: ChatMessageData, x: number, y: number) => void;
  onForward: (message: ChatMessageData) => void;
  onReply: (reply: ReplyPreview) => void;
  onEdit: (edit: { id: string; content: string } | null) => void;
  onOpenActivity: (activityId: string) => void;
  onOpenReactionPicker: (messageId: string) => void;
  onJumpToReply: (messageId: string) => void;
  onContentResize: () => void;
}

/**
 * One chat row, memoized and self-contained. The parent passes only stable
 * callbacks and referentially stable data, so when the canvas re-renders for
 * reasons that don't concern this row (context fan-out, other messages
 * arriving, presence, notifications) the row is skipped entirely. The per-row
 * closures that bind `message.id` are created here instead of in the parent's
 * map, which is what lets the memo actually hold.
 */
const MessageRow = memo(function MessageRow({
  message,
  grouped,
  dayBreak,
  showDivider,
  dividerAnimate,
  highlight,
  currentUserId,
  currentUserName,
  authorColor,
  authorRoleIcon,
  authorRoleName,
  blocked,
  reactions,
  members,
  channels,
  roles,
  myRoleIds,
  customEmoji,
  canReact,
  canForward,
  onAuthorClick,
  onAuthorContextMenu,
  onChannelClick,
  onToggleReaction,
  onMessageContext,
  onForward,
  onReply,
  onEdit,
  onOpenActivity,
  onOpenReactionPicker,
  onJumpToReply,
  onContentResize,
}: MessageRowProps) {
  // Deterministic long-press for touch: iOS long-presses selectable text
  // into a selection loupe instead of firing contextmenu, so rely on a
  // timer rather than the native event. Links, media and buttons keep
  // native behavior; anything else held still for 550ms opens the message
  // menu at the touch point.
  const touchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const cancelTouchTimer = () => {
    if (touchTimer.current) {
      clearTimeout(touchTimer.current);
      touchTimer.current = null;
    }
    touchOrigin.current = null;
  };
  return (
    <div
      onTouchStart={(e) => {
        if (e.touches.length !== 1) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("a,img,video,button")) return;
        const touch = e.touches[0];
        touchOrigin.current = { x: touch.clientX, y: touch.clientY };
        touchTimer.current = setTimeout(() => {
          touchTimer.current = null;
          touchOrigin.current = null;
          onMessageContext(message, touch.clientX, touch.clientY);
        }, 550);
      }}
      onTouchMove={(e) => {
        const origin = touchOrigin.current;
        if (!origin) return;
        const touch = e.touches[0];
        if (!touch || Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 12) {
          cancelTouchTimer();
        }
      }}
      onTouchEnd={cancelTouchTimer}
      onTouchCancel={cancelTouchTimer}
    >
      {showDivider && <NewMessagesDivider animate={dividerAnimate} />}
      <ChatMessage
        message={message}
        showHeader={!grouped}
        compact={grouped}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        authorColor={authorColor}
        authorRoleIcon={authorRoleIcon}
        authorRoleName={authorRoleName}
        blocked={blocked}
        reactions={reactions}
        onAuthorClick={onAuthorClick}
        onAuthorContextMenu={onAuthorContextMenu}
        members={members}
        channels={channels}
        roles={roles}
        myRoleIds={myRoleIds}
        customEmoji={customEmoji}
        onChannelClick={onChannelClick}
        highlight={highlight}
        onJumpToReply={onJumpToReply}
        onToggleReaction={canReact ? (emoji) => onToggleReaction(message.id, emoji) : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          onMessageContext(message, e.clientX, e.clientY);
        }}
        onReply={canReact ? onReply : undefined}
        onOpenReactionPicker={canReact ? () => onOpenReactionPicker(message.id) : undefined}
        onForward={canForward ? () => onForward(message) : undefined}
        onEdit={currentUserId === message.author_id ? () => {
          onEdit({ id: message.id, content: message.content });
          onReply({ id: message.id, author_id: message.author_id, content: message.content, attachment_type: message.attachment_type, author: toReplyAuthor(message.author) });
          setTimeout(() => {
            const composer = document.querySelector('textarea[placeholder*="Message"], textarea[placeholder*="Note"]') as HTMLTextAreaElement | null;
            composer?.focus();
          }, 10);
        } : undefined}
        onOpenActivity={onOpenActivity}
        onContentResize={onContentResize}
      />
    </div>
  );
});

interface ChatCanvasProps {
  channelName: string;
  messages: ChatMessageData[];
  members: Profile[];
  roles?: ServerRole[];
  currentUserId?: string | null;
  currentUserName?: string | null;
  messageContext: MessageContext;
  reactions?: MessageReaction[];

  reactionsEnabled?: boolean;
  getAuthorColor?: (authorId: string) => string | null | undefined;
  /** The author's icon-bearing role, if any (role icons). */
  getAuthorIconRole?: (authorId: string) => { icon?: string | null; name: string } | null | undefined;
  /** Whether the author of a message is blocked by the viewer (either direction). */
  isBlockedAuthor?: (userId: string) => boolean;
  headerExtra?: React.ReactNode;
  headerTrailing?: React.ReactNode;
  /** Before the channel icon; the phone layout puts its menu button here. */
  headerLeading?: React.ReactNode;
  callPanel?: React.ReactNode;
  channelIcon?: React.ReactNode;

  introText?: string;
  /** The channel topic: shown beside the name and under the intro. */
  topic?: string | null;

  placeholder?: string;

  composerLockedReason?: string | null;
  /** Shown just above the composer, e.g. the message request bar. */
  composerNotice?: React.ReactNode;
  typingScope?: { kind: "channel" | "dm" | "group"; id: string; serverId?: string } | null;

  channels?: ChannelLite[];

  customEmoji?: Record<string, string>;

  onChannelClick?: (channelId: string) => void;
  readCursorScope?: ReadCursorScope | null;
  onSend: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  onEdit?: (messageId: string, content: string) => Promise<string | null>;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  onForward?: (message: ChatMessageData) => void;
  onMessageContext: (message: ChatMessageData, x: number, y: number) => void;
  onAuthorClick?: (profile: Profile) => void;
  onAuthorContextMenu?: (profile: Profile, e: React.MouseEvent) => void;
  onLoadMore?: () => void | Promise<void>;
  hasMore?: boolean;
  maxUploadBytes?: number;

  loading?: boolean;
  highlightMessageId?: string | null;
}

export const ChatCanvas = forwardRef<ChatCanvasHandle, ChatCanvasProps>(function ChatCanvas(
  {
    channelName,
    messages,
    members,
    roles = [],
    currentUserId,
    currentUserName,
    messageContext,
    reactions = [],
    reactionsEnabled = true,
    getAuthorColor,
    getAuthorIconRole,
    isBlockedAuthor,    headerExtra,
    headerTrailing,
    headerLeading,
    callPanel,
    channelIcon,
    introText,
    topic = null,
    placeholder,
    composerLockedReason,
    composerNotice,
    typingScope = null,
    readCursorScope = null,
    channels,
    customEmoji,
    onChannelClick,
    onSend,
    onEdit,
    onToggleReaction,
    onForward,
    onMessageContext,
    onAuthorClick,
    onAuthorContextMenu,
    onLoadMore,
    hasMore,
    maxUploadBytes,
    loading = false,
    highlightMessageId = null,
  },
  ref,
) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(0);
  const scrollRestoreRef = useRef<number | null>(null);
  // Holds the user's position while async content (images, link previews)
  // settles after older messages load, so the view doesn't jump around.
  const topAnchorRef = useRef<{ dist: number; until: number } | null>(null);
  // Opening a channel scrolls to the bottom once, but avatars, images, link
  // previews and embeds resolve afterwards and grow the content underneath
  // that position. While this is set, growth re-pins to the bottom instead of
  // leaving the view stranded part-way up. Any deliberate move away from the
  // bottom — a scroll, a jump to a message, paginating older history — clears
  // it, so it only ever covers the settling-in period.
  const pinToBottomRef = useRef(false);
  // Own-send intent: a user's own message must always come into view, even
  // if they were reading slightly scrolled up (where the follow gate below
  // would otherwise hold their position).
  const followOnceRef = useRef(false);
  const sentSuppressUntilRef = useRef(0);
  const tickingRef = useRef(false);
  const prevFirstIdRef = useRef<string | null>(null);
  const prevMessageCountRef = useRef(0);
  const loadingMoreRef = useRef(false);
  // The reply you were writing stays with its conversation, like the typed
  // draft: switching channels and back used to keep the text but drop the
  // "Replying to" (bug report, Nov 10).
  const replyKey = typingScope ? `${typingScope.kind}:${typingScope.id}` : null;
  const [replyTo, setReplyToState] = useState<ReplyPreview | null>(() => (replyKey ? pendingReplies.get(replyKey) ?? null : null));
  const replyKeyRef = useRef(replyKey);
  useEffect(() => {
    if (replyKeyRef.current === replyKey) return;
    replyKeyRef.current = replyKey;
    setReplyToState(replyKey ? pendingReplies.get(replyKey) ?? null : null);
  }, [replyKey]);
  const setReplyTo = useCallback((reply: ReplyPreview | null) => {
    const key = replyKeyRef.current;
    if (key) {
      if (reply) pendingReplies.set(key, reply);
      else pendingReplies.delete(key);
    }
    setReplyToState(reply);
  }, []);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  useEffect(() => {
    if (highlightMessageId) {
      setHighlightId(highlightMessageId);
      const t = setTimeout(() => setHighlightId(null), 2000);
      return () => clearTimeout(t);
    }
  }, [highlightMessageId]);
  const [picker, setPicker] = useState<{ messageId: string; x: number; y: number } | null>(null);
  const [activeActivityId, setActiveActivityId] = useState<string | null>(null);
  const openActivity = useCallback((activityId: string) => setActiveActivityId(activityId), []);
  const [newMessagesDividerId, setNewMessagesDividerId] = useState<string | null>(null);
  const newMessagesDividerIdRef = useRef<string | null>(null);
  newMessagesDividerIdRef.current = newMessagesDividerId;
  // Discord's "N new messages since 5:48 AM" bar: shown while the first
  // unread message sits above what's on screen.
  const [unreadAbove, setUnreadAbove] = useState(false);
  const checkUnreadAbove = useCallback(() => {
    const el = scrollRef.current;
    const id = newMessagesDividerIdRef.current;
    if (!el || !id) {
      setUnreadAbove(false);
      return;
    }
    const row = el.querySelector(`#msg-${CSS.escape(id)}`);
    setUnreadAbove(!row || row.getBoundingClientRect().top < el.getBoundingClientRect().top + 8);
  }, []);
  const [showNewMessages, setShowNewMessages] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const prevLenRef = useRef(messages.length);
  const prevLastIdRef = useRef<string | null>(messages[messages.length - 1]?.id ?? null);
  // The composer's height, so the jump buttons sit just above it however
  // tall it has grown.
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  useEffect(() => {
    const el = composerWrapRef.current;
    if (!el) return;
    let last = el.offsetHeight;
    const observer = new ResizeObserver(() => {
      const height = el.offsetHeight;
      // The composer grew (another line) or shrank: move the chat by the same
      // amount so the messages above it are pushed up rather than covered.
      const delta = height - last;
      last = height;
      const scroller = scrollRef.current;
      if (delta !== 0 && scroller) {
        programmaticScrollRef.current = Date.now();
        if (stickToBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
        else scroller.scrollTop += delta;
      }
      setComposerHeight(height);
    });
    observer.observe(el);
    setComposerHeight(last);
    return () => observer.disconnect();
  }, []);
  const [composerFocus, setComposerFocus] = useState(0);
  const readScopeRef = useRef<ReadCursorScope | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // Lags one render behind messagesRef so a scope change can still save the
  // previous conversation's read cursor before its messages are replaced.
  const prevMessagesRef = useRef(messages);

  // Latest-parent-handler ref. DiscordApp passes several inline arrows
  // (`onToggleReaction={(id, emoji) => ...}`), which get a new identity on every
  // parent render and would defeat row memoization. Reading them through a ref
  // lets us expose one stable callback for the lifetime of the canvas.
  const handlersRef = useRef({
    onToggleReaction,
    onMessageContext,
    onForward,
    onAuthorClick,
    onAuthorContextMenu,
    onChannelClick,
  });
  handlersRef.current = {
    onToggleReaction,
    onMessageContext,
    onForward,
    onAuthorClick,
    onAuthorContextMenu,
    onChannelClick,
  };

  const typingSelf = useMemo(
    () => (currentUserId && currentUserName ? { id: currentUserId, name: currentUserName } : null),
    [currentUserId, currentUserName],
  );
  const { typers, notifyTyping } = useTypingPresence(typingScope, typingSelf);
  const handleTypingActivity = useCallback(() => {
    notifyTyping();
  }, [notifyTyping]);

  const {
    tetherProfile,
    profile: currentProfile,
    loadChannelContextWindow,
    loadDmContextWindow,
    loadGroupContextWindow,
    members: spaceMembers,
  } = useApp();
  // Your roles in the open space, so a role ping can colour your row.
  const myRoleIds = useMemo(() => {
    if (messageContext !== "channel" || !currentUserId) return undefined;
    const me = spaceMembers.find((m) => m.user_id === currentUserId);
    if (!me) return undefined;
    return me.role_ids?.length ? me.role_ids : me.role_id ? [me.role_id] : undefined;
  }, [messageContext, currentUserId, spaceMembers]);
  const { t, language } = useI18n();
  const replyPreviews = useReplyPreviews(messages, messageContext, currentProfile);
  // Tether is a mentionable entity but never a real server member: append its
  // profile to the render list so "@tether" tokenizes as a blue mention chip
  // in message bodies. Notes aren't a Tether surface, so leave those alone.
  const renderMembers = useMemo(() => {
    if (!tetherProfile || messageContext === "notes" || members.some((m) => m.id === tetherProfile.id)) {
      return members;
    }
    return [...members, tetherProfile];
  }, [members, tetherProfile, messageContext]);

  useImperativeHandle(ref, () => ({
    setReplyTo,
    setEditing,
    openReactionPicker: (messageId, x, y) => setPicker({ messageId, x, y }),
    jumpToMessage,
    highlightMessage: (messageId) => setHighlightId(messageId),
  }));

  const enriched = useMemo(() => buildReplyPreviews(messages, replyPreviews), [messages, replyPreviews]);

  // Grouping decides whether a row shows its author header. It depends only on
  // the enriched list and the viewer, but it used to run per row on every
  // render — each call parsing two dates via toDateString(). Precompute the
  // whole list once so unrelated re-renders (presence, notifications, typing)
  // don't redo O(rows) date parsing.
  const groupedFlags = useMemo(() => {
    const flags = new Array<boolean>(enriched.length);
    for (let i = 0; i < enriched.length; i += 1) {
      flags[i] = shouldGroupMessages(enriched[i - 1], enriched[i], currentUserId, currentUserName);
    }
    return flags;
  }, [enriched, currentUserId, currentUserName]);

  // A date rule above the first message of each calendar day.
  const dayBreaks = useMemo(() => {
    const out = new Array<string | null>(enriched.length);
    let prev = "";
    for (let i = 0; i < enriched.length; i += 1) {
      const d = new Date(enriched[i].created_at).toDateString();
      out[i] = d !== prev ? dayLabel(enriched[i].created_at, language) : null;
      prev = d;
    }
    return out;
  }, [enriched, language]);

  // Per-message reaction lookup. The old code ran `reactions.filter(...)`
  // per row (O(rows × reactions)) on every render; one grouped pass is O(n).
  const reactionsByMessageId = useMemo(() => {
    const map = new Map<string, typeof reactions>();
    for (const r of reactions) {
      if (r.context_type !== messageContext) continue;
      const list = map.get(r.message_id);
      if (list) list.push(r);
      else map.set(r.message_id, [r]);
    }
    return map;
  }, [reactions, messageContext]);

  const canReact = !!(onToggleReaction && reactionsEnabled);

  // Distance (px) from the bottom within which content growth (new messages,
  // image/preview loads) follows the user down. Beyond this the user is
  // considered to be reading and their position is held instead of yanked.
  const NEAR_BOTTOM_PX = 40;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto", force = false) => {
    const el = scrollRef.current;
    if (!el) return;
    if (!force && el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_BOTTOM_PX) return;
    stickToBottomRef.current = true;
    programmaticScrollRef.current = Date.now();
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  // Stable handler surface handed to every row. See handlersRef above.
  const handleToggleReaction = useCallback((messageId: string, emoji: string) => {
    handlersRef.current.onToggleReaction?.(messageId, emoji);
  }, []);
  const handleMessageContext = useCallback((message: ChatMessageData, x: number, y: number) => {
    handlersRef.current.onMessageContext(message, x, y);
  }, []);
  const handleForward = useCallback((message: ChatMessageData) => {
    handlersRef.current.onForward?.(message);
  }, []);
  const handleAuthorClick = useCallback((profile: Profile) => {
    handlersRef.current.onAuthorClick?.(profile);
  }, []);
  const handleAuthorContextMenu = useCallback((profile: Profile, e: React.MouseEvent) => {
    handlersRef.current.onAuthorContextMenu?.(profile, e);
  }, []);
  const handleChannelClick = useCallback((channelId: string) => {
    handlersRef.current.onChannelClick?.(channelId);
  }, []);
  const handleReply = useCallback((reply: ReplyPreview) => {
    setReplyTo(reply);
  }, []);
  const handleOpenReactionPicker = useCallback((messageId: string) => {
    setPicker({ messageId, x: 0, y: 0 });
  }, []);
  const handleContentResize = useCallback(() => {
    scrollToBottom();
  }, [scrollToBottom]);

  // Scoped to this canvas's own scroll container: the old global
  // getElementById + scrollIntoView scrolled the whole page and missed when
  // the chat scrolled inside a nested container. Falls back to centering in
  // the viewport only if the row somehow isn't inside our scroller.
  const jumpToMessage = useCallback((messageId: string) => {
    const scroller = scrollRef.current;
    const node = scroller?.querySelector(`#msg-${CSS.escape(messageId)}`)
      ?? document.getElementById(`msg-${messageId}`);
    if (!node || !(node instanceof HTMLElement)) return;
    programmaticScrollRef.current = Date.now();
    pinToBottomRef.current = false;
    if (scroller && scroller.contains(node)) {
      // offsetTop is relative to the offsetParent chain, not the scroller:
      // walk up accumulating so intermediate positioned rows don't skew it.
      let top = 0;
      let el: HTMLElement | null = node;
      while (el && el !== scroller) {
        top += el.offsetTop;
        el = el.offsetParent as HTMLElement | null;
      }
      top += node.clientHeight / 2 - scroller.clientHeight / 2;
      scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    } else {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setHighlightId(messageId);
    setTimeout(() => setHighlightId(null), 2000);
  }, []);

  // A reply target can live outside the loaded page. Load a window around it
  // before scrolling, instead of leaving the newly-resolved quote unclickable.
  const handleJumpToReply = useCallback(async (messageId: string) => {
    if (document.getElementById(`msg-${messageId}`)) {
      jumpToMessage(messageId);
      return;
    }
    let loaded = false;
    if (messageContext === "channel") {
      loaded = await loadChannelContextWindow(messageId);
    } else if (messageContext === "dm") {
      loaded = await loadDmContextWindow(messageId);
    } else if (messageContext === "group") {
      loaded = await loadGroupContextWindow(messageId);
    }
    if (loaded) setTimeout(() => jumpToMessage(messageId), 200);
  }, [
    jumpToMessage,
    loadChannelContextWindow,
    loadDmContextWindow,
    loadGroupContextWindow,
    messageContext,
  ]);

  const requestLoadMore = useCallback(async () => {
    if (!hasMore || !onLoadMore || loadingMoreRef.current) return;
    const el = scrollRef.current;
    if (el) scrollRestoreRef.current = el.scrollHeight - el.scrollTop;
    loadingMoreRef.current = true;
    try {
      await onLoadMore();
    } finally {
      loadingMoreRef.current = false;
    }
  }, [hasMore, onLoadMore]);

  useEffect(() => {
    stickToBottomRef.current = true;
    prevFirstIdRef.current = null;
    prevMessageCountRef.current = 0;
    scrollRestoreRef.current = null;
    pinToBottomRef.current = false;
  }, [channelName, messageContext, typingScope?.id, readCursorScope?.kind, readCursorScope?.id]);

  useEffect(() => {
    setComposerFocus((c) => c + 1);
  }, [channelName, messageContext, typingScope?.id, readCursorScope?.kind, readCursorScope?.id]);

  useEffect(() => {
    const prevScope = readScopeRef.current;
    const nextScope = readCursorScope ?? null;

    if (
      prevScope
      && (!nextScope || prevScope.kind !== nextScope.kind || prevScope.id !== nextScope.id)
      && prevMessagesRef.current.length > 0
    ) {
      setReadCursor(prevScope, prevMessagesRef.current);
    }

    readScopeRef.current = nextScope;
    setNewMessagesDividerId(null);
  }, [readCursorScope?.kind, readCursorScope?.id]);

  // Keep prevMessagesRef one render behind messagesRef.
  useEffect(() => {
    prevMessagesRef.current = messages;
  });

  // Recomputed on every message change with no once-per-scope lock: the
  // stored read cursor can advance while the scope is active (e.g. new
  // arrivals after a read), which previously left a stale divider behind.
  // Recomputing is a no-op visually when the cursor hasn't moved, since the
  // divider is keyed by message id.
  useEffect(() => {
    if (!readCursorScope || messages.length === 0) return;
    // After the user sends, suppress the divider for a short window so the
    // optimistic row and its server echo cannot reintroduce a "NEW" line
    // between the user's own consecutive messages.
    if (Date.now() < sentSuppressUntilRef.current) {
      setNewMessagesDividerId(null);
      return;
    }
    setNewMessagesDividerId(findNewMessagesDividerId(messages, readCursorScope));
  }, [messages, readCursorScope]);

  useEffect(() => {
    const frame = requestAnimationFrame(checkUnreadAbove);
    return () => cancelAnimationFrame(frame);
  }, [newMessagesDividerId, messages.length, checkUnreadAbove]);

  useEffect(() => {
    // Only something new at the bottom counts. Older history loading in at
    // the top also makes the list longer, and used to light this up.
    const lastId = messages[messages.length - 1]?.id ?? null;
    const last = messages[messages.length - 1];
    if (
      messages.length > prevLenRef.current &&
      lastId !== prevLastIdRef.current &&
      last?.author_id !== currentUserId
    ) {
      if (!stickToBottomRef.current) setShowNewMessages(true);
    }
    prevLastIdRef.current = lastId;
    if (stickToBottomRef.current) {
      setShowNewMessages(false);
      setShowScrollDown(false);
    }
    prevLenRef.current = messages.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  useEffect(() => {
    return () => {
      const scope = readScopeRef.current;
      if (scope && messagesRef.current.length > 0) {
        setReadCursor(scope, messagesRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Collapsed to one handling per frame: during momentum scrolling near
    // the top the raw event fires dozens of times per second and used to
    // re-evaluate (and re-fire) load-more on every one.
    const onScroll = () => {
      if (tickingRef.current) return;
      tickingRef.current = true;
      requestAnimationFrame(() => {
        tickingRef.current = false;
        if (Date.now() - programmaticScrollRef.current < 250) return;
        stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
        // The user took over: cancel any top-anchoring from a paginate, and
        // stop re-pinning to the bottom as late content loads.
        topAnchorRef.current = null;
        pinToBottomRef.current = false;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        setShowScrollDown(distanceFromBottom > 1800);
        checkUnreadAbove();
        if (stickToBottomRef.current) {
          setShowNewMessages(false);
          setShowScrollDown(false);
        }
        if (el.scrollTop < 96) void requestLoadMore();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener("scroll", onScroll);
  }, [requestLoadMore]);

  // A deliberate move up releases the bottom at once. The scroll handler
  // ignores events for a moment after the app scrolls by itself, and while
  // images or new messages kept resizing the chat, that window kept eating
  // the reader's scroll and the next message yanked them back down.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const release = () => {
      stickToBottomRef.current = false;
      pinToBottomRef.current = false;
      topAnchorRef.current = null;
      programmaticScrollRef.current = 0;
    };
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) release(); };
    let touchY: number | null = null;
    const onTouchStart = (e: TouchEvent) => { touchY = e.touches[0]?.clientY ?? null; };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      // Finger moving down drags the history up into view.
      if (touchY !== null && y !== undefined && y - touchY > 8) release();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "PageUp" || e.key === "Home" || (e.key === "ArrowUp" && e.target === el)) release();
    };
    // Grabbing the scrollbar itself.
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === el && e.offsetX > el.clientWidth) release();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("pointerdown", onPointerDown);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  // Mobile keyboards resize the visual viewport without scrolling the chat
  // container, which used to strand the view mid-history when the keyboard
  // opened. While the user is pinned to the bottom, follow the resize so
  // the newest messages stay in view.
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    const onResize = () => {
      if (stickToBottomRef.current) scrollToBottom("auto", true);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, [scrollToBottom]);

  // Fallback for engines where the visual-viewport resize fires late or not
  // at all (notably iOS): when the composer takes focus while pinned to the
  // bottom, the keyboard is opening — follow it down on the next frame.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "TEXTAREA") {
        // On iOS the keyboard animation finishes after focus; wait before
        // re-pinning so the newest message isn't hidden behind the composer.
        window.setTimeout(() => {
          if (stickToBottomRef.current) scrollToBottom("auto", true);
        }, 320);
      }
    };
    window.addEventListener("focusin", onFocusIn);
    return () => window.removeEventListener("focusin", onFocusIn);
  }, [scrollToBottom]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const firstId = messages[0]?.id ?? null;
    const count = messages.length;
    const prevFirst = prevFirstIdRef.current;
    const prevCount = prevMessageCountRef.current;
    const loadedOlder =
      count > prevCount && prevFirst !== null && firstId !== prevFirst;
    prevFirstIdRef.current = firstId;
    prevMessageCountRef.current = count;

    if (scrollRestoreRef.current !== null) {
      const dist = scrollRestoreRef.current;
      el.scrollTop = el.scrollHeight - dist;
      // Keep holding this position briefly: images and link previews inside
      // the newly loaded messages resolve async and grow the content, which
      // would otherwise jump the view on every load. Any manual scroll
      // cancels the anchor (see the scroll handler).
      topAnchorRef.current = { dist, until: Date.now() + 1500 };
      pinToBottomRef.current = false;
      programmaticScrollRef.current = Date.now();
      scrollRestoreRef.current = null;
      return;
    }

    if (loadedOlder) return;
    // First population always lands at the bottom. Appends follow only when
    // the user is near the bottom or just sent the message themselves;
    // edits and reaction-only updates never steal the scroll.
    const firstLoad = prevCount === 0 && count > 0;
    const appended = count > prevCount;
    if (firstLoad) pinToBottomRef.current = true;
    scrollToBottom("auto", firstLoad || followOnceRef.current || (appended && stickToBottomRef.current));
    followOnceRef.current = false;
  }, [messages, scrollToBottom]);

  useEffect(() => {
    const el = scrollRef.current;
    const target = contentRef.current;
    if (!el || !target) return;
    const ro = new ResizeObserver(() => {
      const anchor = topAnchorRef.current;
      if (anchor && Date.now() < anchor.until) {
        el.scrollTop = el.scrollHeight - anchor.dist;
        programmaticScrollRef.current = Date.now();
        return;
      }
      topAnchorRef.current = null;
      // Still settling after opening the channel: follow the growth all the
      // way down. Unforced, scrollToBottom gives up once the content has
      // grown more than NEAR_BOTTOM_PX, which is why a channel with images
      // used to land just short of the end.
      scrollToBottom("auto", pinToBottomRef.current || stickToBottomRef.current);
    });
    ro.observe(target);
    return () => ro.disconnect();
  }, [scrollToBottom]);

  // Notification-click seek: land on the ping itself when we know its
  // timestamp (first message at/after it), else the first unread divider.
  // Pages back until the target row is loaded. Runs only for the scope the
  // notification targeted; anything else ignores it.
  useEffect(() => {
    if (!readCursorScope || loading || messages.length === 0) return;
    if (!isSeekingUnreadJump(readCursorScope.kind, readCursorScope.id)) return;
    const at = seekingTimestamp();
    let targetId: string | null = null;
    if (at) {
      const newest = messages[messages.length - 1];
      if (newest && newest.created_at < at) {
        // Target is newer than everything loaded (clock skew, or it just
        // arrived): the newest message is the closest row. Never page
        // backwards for a target that sits ahead of the window.
        targetId = newest.id;
      } else {
        const hit = messages.find((m) => m.created_at >= at);
        if (hit) {
          targetId = hit.id;
        } else if (hasMore && onLoadMore && !loadingMoreRef.current) {
          // Everything loaded so far is newer than the ping: keep paging back.
          void requestLoadMore();
          return;
        } else {
          // Ping is older than all history: the oldest loaded message is
          // the closest we can get.
          targetId = messages[0]?.id ?? null;
        }
      }
    } else {
      targetId = findNewMessagesDividerId(messages, readCursorScope);
      if (!targetId) {
        clearUnreadJump();
        return;
      }
    }
    if (!targetId) {
      clearUnreadJump();
      return;
    }
    if (document.getElementById(`msg-${targetId}`)) {
      jumpToMessage(targetId);
      clearUnreadJump();
      return;
    }
    if (hasMore && onLoadMore && !loadingMoreRef.current) {
      void requestLoadMore();
    }
  });

  // Scoped to this canvas's own scroll container: the old global
  // getElementById + scrollIntoView scrolled the whole page and missed when
  // the chat scrolled inside a nested container. Falls back to centering in
  // the viewport only if the row somehow isn't inside our scroller.
  async function handleSend(content: string, options?: MessageSendOptions) {
    if (editing && onEdit) {
      const err = await onEdit(editing.id, content);
      if (!err) {
        setEditing(null);
        setReplyTo(null);
      }
      return err;
    }
    stickToBottomRef.current = true;
    followOnceRef.current = true;
    // A failed own send must not erase the "New" divider for everyone else's
    // messages: only clear once the send actually lands.
    const err = await onSend(content, options);
    if (!err) {
      sentSuppressUntilRef.current = Date.now() + 60000;
      setNewMessagesDividerId(null);
      if (readCursorScope) {
        setReadCursor(readCursorScope, messagesRef.current);
        markChatReadNow(readCursorScope);
      }
    }
    return err;
  }

  return (
    <main className="chat-wallpaper-host relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg-primary">
      <header className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-column-border px-4">
        {headerLeading}
        <span className="flex shrink-0 items-center text-channels-default [&_svg]:h-[22px] [&_svg]:w-[22px]">
          {channelIcon ?? (messageContext === "dm" ? <AtIcon /> : <IconHash size={22} />)}
        </span>
        <h1 className={`min-w-0 truncate text-[16px] font-semibold leading-5 text-header-primary ${topic ? "shrink" : "flex-1"}`}>{channelName}</h1>
        {topic && (
          <>
            <span aria-hidden className="mx-1 hidden h-5 w-px shrink-0 bg-divider md:block" />
            <button
              type="button"
              onClick={() => void alertDialog(topic, channelName)}
              title={topic}
              className="hidden min-w-0 flex-1 truncate text-left text-[14px] text-text-muted transition-colors hover:text-text-normal md:block"
            >
              {topic}
            </button>
          </>
        )}
        {headerExtra}
        {headerTrailing}
      </header>

      {callPanel && <div className="shrink-0">{callPanel}</div>}

      <div className="relative flex min-h-0 flex-1 flex-col">
      {unreadAbove && newMessagesDividerId && (() => {
        const start = messages.findIndex((m) => m.id === newMessagesDividerId);
        if (start < 0) return null;
        const count = messages.slice(start).filter((m) => (m as { author_id?: string | null }).author_id !== currentUserId).length;
        if (count === 0) return null;
        const since = formatMessageTime(messages[start].created_at);
        return (
          <div className="absolute inset-x-4 top-0 z-20 flex h-7 items-center overflow-hidden rounded-b-lg bg-brand text-[14px] font-medium text-white shadow-[0_2px_6px_rgba(0,0,0,0.25)]">
            <button
              type="button"
              onClick={() => jumpToMessage(newMessagesDividerId)}
              className="flex h-full min-w-0 flex-1 items-center truncate px-4 text-left hover:underline"
            >
              {count === 1 ? t("1 new message since {time}", { time: since }) : t("{count} new messages since {time}", { count: String(count), time: since })}
            </button>
            <button
              type="button"
              onClick={() => {
                if (readCursorScope) {
                  setReadCursor(readCursorScope, messagesRef.current);
                  markChatReadNow(readCursorScope);
                }
                setNewMessagesDividerId(null);
                setUnreadAbove(false);
              }}
              className="flex h-full shrink-0 items-center gap-1.5 px-4 font-semibold hover:underline"
            >
              {t("Mark As Read")}
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                <path fill="currentColor" d="M12 2C6.48 2 2 6.03 2 11c0 2.53 1.16 4.82 3.02 6.46L4 22l4.7-2.35c1.04.29 2.15.45 3.3.45 5.52 0 10-4.03 10-9S17.52 2 12 2Zm-1.2 13.2-3.5-3.5 1.4-1.4 2.1 2.1 4.8-4.8 1.4 1.4-6.2 6.2Z" />
              </svg>
            </button>
          </div>
        );
      })()}
      <div ref={scrollRef} data-selectable className="chat-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] pb-6 pt-4">
        <div ref={contentRef}>
          {loading && messages.length === 0 ? (
            <MessageSkeleton />
          ) : (
            <>
              {hasMore && onLoadMore && (
                <div className="mb-4 flex justify-center px-4">
                  <button
                    type="button"
                    onClick={() => void requestLoadMore()}
                    className="rounded-full border border-border-subtle bg-bg-secondary-alt px-4 py-1.5 text-xs font-semibold text-text-muted transition-colors hover:border-border-strong hover:text-text-normal"
                  >
                    {t("Load earlier messages")}
                  </button>
                </div>
              )}

              {/* The channel intro, only at the true start of history. */}
              {!hasMore && (
                <div className="mx-4 mb-4 mt-6 flex flex-col items-start">
                  <span className="mb-3 flex h-[72px] w-[72px] items-center justify-center rounded-[22px] bg-bg-tertiary text-header-primary [&_svg]:h-10 [&_svg]:w-10">
                    {messageContext === "channel" ? <IconHash size={42} /> : (channelIcon ?? <IconHash size={42} />)}
                  </span>
                  <h3 className="mb-1.5 text-[30px] font-bold leading-9 tracking-[-0.01em] text-header-primary">
                    {messageContext === "channel" ? t("Welcome to #{channelName}!", { channelName }) : channelName}
                  </h3>
                  {topic && (
                    <p className="mb-2 max-w-[720px] whitespace-pre-wrap break-words text-[15px] leading-[22px] text-text-normal">{topic}</p>
                  )}
                  <p className="text-[15px] leading-5 text-text-muted">
                    {introText ?? (messageContext === "channel"
                      ? t("This is the start of the #{channelName} channel.", { channelName })
                      : messageContext === "dm"
                        ? t("This is the beginning of your direct message history with {channelName}.", { channelName })
                        : t("Welcome to the beginning of {channelName}.", { channelName }))}
                  </p>
                </div>
              )}

              {enriched.map((msg, i) => {
                const grouped = groupedFlags[i];
                const msgReactions = reactionsByMessageId.get(msg.id) ?? EMPTY_REACTIONS;
                return (
                  <MessageRow
                    key={msg.id}
                    message={msg}
                    grouped={grouped && !dayBreaks[i]}
                    dayBreak={dayBreaks[i]}
                    showDivider={newMessagesDividerId === msg.id}
                    dividerAnimate={!(currentUserId && msg.author_id === currentUserId)}
                    highlight={highlightId === msg.id}
                    currentUserId={currentUserId}
                    currentUserName={currentUserName}
                    authorColor={msg.author_id ? getAuthorColor?.(msg.author_id) : null}
                    authorRoleIcon={msg.author_id ? getAuthorIconRole?.(msg.author_id)?.icon ?? null : null}
                    authorRoleName={msg.author_id ? getAuthorIconRole?.(msg.author_id)?.name ?? null : null}
                    blocked={msg.author_id ? isBlockedAuthor?.(msg.author_id) ?? false : false}
                    reactions={msgReactions}
                    members={renderMembers}
                    channels={channels}
                    roles={roles}
                    myRoleIds={myRoleIds}
                    customEmoji={customEmoji}
                    canReact={canReact}
                    canForward={!!onForward}
                    onAuthorClick={onAuthorClick ? handleAuthorClick : undefined}
                    onAuthorContextMenu={onAuthorContextMenu ? handleAuthorContextMenu : undefined}
                    onChannelClick={onChannelClick ? handleChannelClick : undefined}
                    onToggleReaction={handleToggleReaction}
                    onMessageContext={handleMessageContext}
                    onForward={handleForward}
                    onReply={handleReply}
                    onEdit={setEditing}
                    onOpenActivity={openActivity}
                    onOpenReactionPicker={handleOpenReactionPicker}
                    onJumpToReply={handleJumpToReply}
                    onContentResize={handleContentResize}
                  />
                );
              })}
            </>
          )}
        </div>
      </div>
      </div>

      <ReactionPicker
        open={!!picker}
        onSelect={(emoji) => picker && onToggleReaction?.(picker.messageId, emoji)}
        onClose={() => setPicker(null)}
      />

      {(showNewMessages || showScrollDown) && (
        <div
          style={{ bottom: composerHeight + 12 }}
          className="pointer-events-none absolute left-1/2 z-[200] flex -translate-x-1/2 flex-col items-center gap-2 md:left-auto md:right-4 md:translate-x-0">
          {showNewMessages && (
            <button
              type="button"
              onClick={() => { scrollToBottom("smooth", true); setShowNewMessages(false); setShowScrollDown(false); }}
              className="pointer-events-auto rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-105"
            >
              {t("New messages")}
            </button>
          )}
          {showScrollDown && (
            <button
              type="button"
              onClick={() => { scrollToBottom("smooth", true); setShowNewMessages(false); setShowScrollDown(false); }}
              className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full border border-border-subtle bg-bg-floating text-text-normal shadow-[var(--elevation-high)] transition-transform hover:scale-105"
              aria-label={t("Scroll to bottom")}
            >
              <IconArrowDown size={18} strokeWidth={2.25} />
            </button>
          )}
        </div>
      )}

      <div ref={composerWrapRef} className="relative shrink-0 pb-3">
        {composerNotice}
        <ExpressionCardHost />
        {composerLockedReason ? (
          <div className="mx-4 flex min-h-[52px] items-center gap-2 rounded-lg bg-bg-composer px-4 py-2">
            <IconShield size={15} className="shrink-0 text-text-muted" />
            <p className="text-[14px] text-text-muted">{composerLockedReason}</p>
          </div>
        ) : (
        <ChatInput
          lastMessageAuthorId={messages.length ? (messages[messages.length - 1] as { author_id?: string | null }).author_id ?? null : null}
          lastMessageId={messages.length ? messages[messages.length - 1].id : null}
          placeholder={placeholder ?? (messageContext === "dm" ? t("Message @{name}", { name: channelName }) : messageContext === "channel" ? t("Message #{name}", { name: channelName }) : t("Message {name}", { name: channelName }))}
          members={members}
          roles={roles}
          channels={channels}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
          editingMessageId={editing?.id ?? null}
          editingContent={editing?.content}
          onCancelEdit={() => setEditing(null)}
          onSend={handleSend}
          onTypingActivity={handleTypingActivity}
          maxUploadBytes={maxUploadBytes}
          serverId={typingScope?.serverId}
          allowPolls={messageContext === "channel" || messageContext === "group"}
          activityScope={typingScope}
          onActivityCreated={openActivity}
          focusSignal={composerFocus}
          tetherEnabled={messageContext !== "notes"}
          allowGifts={messageContext !== "notes"}
          allowStickers={messageContext !== "notes"}
        />
        )}
        {/* Sits just above the composer instead of taking a row under it, so the
            composer keeps a small, even gap to the bottom (matching the user panel). */}
        <div className="pointer-events-none absolute inset-x-0 bottom-full">
          <TypingIndicator
            typers={typers}
            members={renderMembers}
            groupContext={messageContext === "channel" || messageContext === "group"}
          />
        </div>
      </div>
      <ActivityModal activityId={activeActivityId} onClose={() => setActiveActivityId(null)} />
    </main>
  );
});
