"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";
import { useRef, useState, useCallback, useMemo, useEffect, useLayoutEffect } from "react";
import { usePresence } from "@/hooks/usePresence";
import { createPortal } from "react-dom";
import { useMediaUpload } from "@/hooks/useMediaUpload";
import type { UploadEntry } from "@/hooks/useMediaUpload";
import { Avatar } from "@/components/ui/Avatar";
import { IconAttach, IconPoll, IconClose, IconGame, IconHash, IconMegaphone, IconPlus, IconSend } from "@/components/icons";
import { showErrorPopup } from "@/lib/error-popup";
import { channelLinkName, displayName, getMentionQuery, getChannelQuery, getEmojiQuery, getCompletedEmojiToken, normalizeMessageContent, roleMentionSlug } from "@/lib/utils";
import { applyAtomicEdit, resolveMentionSpans, type MentionSpan } from "@/lib/composer-tokens";
import { SLASH_COMMANDS, type SlashCommand } from "@/lib/slash-commands";
import { useMemberSearch } from "@/hooks/useMemberSearch";
import { SlashCommandComposer } from "./SlashCommandComposer";
import { BotCommandComposer } from "./BotCommandComposer";
import { useSpaceBotCommands } from "@/hooks/useSpaceBotCommands";
import type { SpaceBotCommand } from "@/lib/bot-commands";
import { SolidGiftIcon } from "@/components/icons/SolidIcons";
import { formatFileSize, type MessageSendOptions, type ReplyPreview } from "@/lib/messages";
import { lookupShortcode, searchEmojis, type EmojiMatch } from "@/lib/emoji-shortcodes";
import type { Profile, ServerRole } from "@/lib/supabase/types";
import type { ChannelLite } from "@/lib/markdown";
import { GifPicker } from "./GifPicker";
import { StickerPicker } from "./stickers/StickerPicker";
import { stickerAttachment } from "@/lib/stickers";
import { safeImageUrl } from "@/lib/safe-url";
import { decodeCustomEmoji, emojiChoices, encodeCustomEmoji, searchEmojiChoices, useExpressions, type EmojiChoice } from "@/lib/expressions";

/** The glyph a custom emoji occupies in the composer (an emoji, so it's emoji-wide). */
const EMOJI_SLOT = "\u{1F642}";
import { EmojiPicker, EmojiImg } from "./EmojiPicker";
import { PollCreateModal } from "./PollCreateModal";
import { ActivityPicker } from "./activities/ActivityPicker";
import { createActivity, type ActivityKind } from "@/lib/activities";
import { ComposerMarkdown } from "./ComposerMarkdown";
import { GiftModal } from "@/components/gift/GiftModal";
import { giftUrl } from "@/lib/gifts";
import { useApp } from "@/contexts/AppContext";
import { useI18n } from "@/contexts/I18nContext";
import { mentionsTether, TETHER_AERO_NUDGE } from "@/lib/tether-client";
import { friendlyMessage } from "@/lib/friendly-errors";

interface SavedDraft { text: string; spans: MentionSpan[] }
const drafts = new Map<string, SavedDraft>();
const DRAFT_PREFIX = "disband:draft:";

function readDraft(key: string): SavedDraft | null {
  const inMemory = drafts.get(key);
  if (inMemory) return inMemory;
  try {
    const raw = sessionStorage.getItem(DRAFT_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedDraft;
    if (typeof parsed?.text !== "string") return null;
    const draft = { text: parsed.text, spans: Array.isArray(parsed.spans) ? parsed.spans : [] };
    drafts.set(key, draft);
    return draft;
  } catch {
    return null;
  }
}

function writeDraft(key: string, text: string, spans: MentionSpan[]) {
  const empty = text.trim().length === 0;
  if (empty) drafts.delete(key);
  else drafts.set(key, { text, spans });
  try {
    if (empty) sessionStorage.removeItem(DRAFT_PREFIX + key);
    else sessionStorage.setItem(DRAFT_PREFIX + key, JSON.stringify({ text, spans }));
  } catch {
    // Storage blocked or full: the in-memory draft still covers this session.
  }
}


interface ChatInputProps {
  placeholder: string;
  /** Who posted the newest message here; clears "is thinking" when it's the bot. */
  lastMessageAuthorId?: string | null;
  lastMessageId?: string | null;
  members?: Profile[];
  roles?: ServerRole[];

  channels?: ChannelLite[];
  replyTo?: ReplyPreview | null;
  onClearReply?: () => void;
  editingMessageId?: string | null;
  editingContent?: string;
  onCancelEdit?: () => void;
  onSend: (content: string, options?: MessageSendOptions) => Promise<string | null>;
  onTypingActivity?: () => void;
  maxUploadBytes?: number;
  serverId?: string | null;

  allowPolls?: boolean;
  activityScope?: { kind: "channel" | "dm" | "group"; id: string } | null;
  onActivityCreated?: (activityId: string) => void;

  focusSignal?: number;

  /** Whether this surface can invoke Tether ('@tether'). Notes cannot. */
  tetherEnabled?: boolean;

  /** Show the gift button. Off in Notes, where there's nobody to gift. */
  allowGifts?: boolean;

  /**
   * Show the sticker button (when there are stickers to offer). Off in
   * Notes, whose table has no `attachments` column to keep a sticker in.
   */
  allowStickers?: boolean;
}

interface MentionItem {
  id: string;
  kind: "member" | "role";
  label: string;
  sublabel?: string;
  insert: string;
  color?: string;
  profile?: Profile;
}

function PreviewThumb({ entry, onRemove }: { entry: UploadEntry; onRemove: (id: string) => void }) {
  const { t } = useI18n();
  const type = entry.file.type.startsWith("video/") ? "video" : entry.file.type.startsWith("image/") ? "image" : "file";
  const pct = entry.progress ? Math.max(0, Math.min(100, Math.round(entry.progress.percent))) : null;

  const busy = entry.status === "uploading";
  const failed = entry.status === "error";

  return (
    <div className="group relative">
      {type === "video" ? (
        <video src={entry.localUrl} className="h-20 w-20 rounded object-cover" />
      ) : type === "file" ? (
        <div className={`flex h-20 w-36 flex-col justify-center rounded border bg-bg-secondary px-2 ${failed ? "border-status-dnd" : "border-divider"}`}>
          <p className="truncate text-xs font-medium">{entry.file.name}</p>
          <p className="text-[10px] text-text-muted">{formatFileSize(entry.file.size)}</p>
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={entry.localUrl} alt="" className="h-20 w-20 rounded object-cover" />
      )}
      {entry.status === "uploading" && entry.progress ? (
        <span className="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-b bg-black/40">
          <span
            className="block h-full bg-brand transition-[width]"
            style={{ width: `${pct ?? 0}%` }}
          />
        </span>
      ) : null}
      {failed ? (
        <span className="absolute inset-0 flex items-center justify-center rounded bg-black/50 text-[10px] font-bold text-white">
          {t("FAILED")}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onRemove(entry.id)}
        className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-md bg-status-dnd text-white opacity-90 hover:opacity-100"
        aria-label={t("Remove attachment")}
      >
        <IconClose size={12} />
      </button>
    </div>
  );
}

/** A row in the "/" list: one of Disband's own commands, or a bot's. */
type SlashEntry = { kind: "builtin"; def: SlashCommand } | { kind: "bot"; def: SpaceBotCommand };

/** The classic autocomplete popup above the composer, and its parts. */
const AUTOCOMPLETE =
  "menu-pop absolute bottom-full left-4 right-4 z-20 mb-2 max-h-[490px] overflow-y-auto rounded-xl border border-border-subtle bg-bg-floating pb-2 shadow-[var(--elevation-high)]";
const AUTOCOMPLETE_HEADER =
  "px-3 pb-1 pt-3 text-[12px] font-semibold uppercase leading-4 tracking-[0.04em] text-text-muted";
const AUTOCOMPLETE_ROW =
  "mx-2 flex h-[34px] w-[calc(100%-16px)] items-center gap-3 rounded-lg px-2 text-left";

/** Visible lines before the composer starts scrolling, matching Discord. */
const COMPOSER_MAX_LINES = 16;

export function ChatInput({
  placeholder,
  lastMessageAuthorId,
  lastMessageId,
  members = [],
  roles = [],
  channels = [],
  replyTo,
  onClearReply,
  editingMessageId,
  editingContent,
  onCancelEdit,
  onSend,
  onTypingActivity,
  maxUploadBytes = 50 * 1024 * 1024,
  serverId,
  allowPolls = false,
  activityScope = null,
  onActivityCreated,
  focusSignal,
  tetherEnabled,
  allowGifts = false,
  allowStickers = false,
}: ChatInputProps) {
  const [text, setText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [windowDrag, setWindowDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [channelIdx, setChannelIdx] = useState(0);
  const [emojiIdx, setEmojiIdx] = useState(0);
  const [cursor, setCursor] = useState(0);
  // Members picked from the @ list: shown as "@Display Name", sent as @username.
  const [spans, setSpans] = useState<MentionSpan[]>([]);
  const spansRef = useRef(spans);
  spansRef.current = spans;
  const [slashIdx, setSlashIdx] = useState(0);
  const [command, setCommand] = useState<{ def: SlashCommand; initial: Record<string, string> } | null>(null);
  const [botCommand, setBotCommand] = useState<{ def: SpaceBotCommand; initial: Record<string, string> } | null>(null);
  const [commandNotice, setCommandNotice] = useState<string | null>(null);
  // "Bruce is thinking…" after a bot command, as on Discord, until its answer lands.
  const [botThinking, setBotThinking] = useState<{ botUserId: string; name: string; avatarUrl: string | null; at: number; slow: boolean; after: string | null } | null>(null);
  useEffect(() => {
    if (botThinking && lastMessageAuthorId === botThinking.botUserId && lastMessageId !== botThinking.after) setBotThinking(null);
  }, [lastMessageAuthorId, lastMessageId, botThinking]);
  useEffect(() => {
    if (!botThinking) return;
    const slow = window.setTimeout(() => setBotThinking((b) => (b ? { ...b, slow: true } : b)), 15000);
    const gone = window.setTimeout(() => setBotThinking(null), 25000);
    return () => { window.clearTimeout(slow); window.clearTimeout(gone); };
  }, [botThinking?.at]);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const { mounted: plusMounted, exiting: plusExiting } = usePresence(plusMenuOpen);
  const [giftOpen, setGiftOpen] = useState(false);
  const { mounted: giftMounted, exiting: giftExiting } = usePresence(giftOpen);
  const plusButtonRef = useRef<HTMLButtonElement>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityBusy, setActivityBusy] = useState<ActivityKind | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Discord's "@ ON": a reply pings the person it answers unless switched
  // off. Back on for each new reply.
  const [replyPing, setReplyPing] = useState(true);
  useEffect(() => setReplyPing(true), [replyTo?.id]);
  const highlightRef = useRef<HTMLDivElement>(null);
  const chipLayerRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const { entries, add, remove, clear } = useMediaUpload();

  const { subscriptionPlan, tetherProfile, serverPermissions, servers } = useApp();
  // Custom emoji from every space you're in, usable here (see lib/expressions).
  const spaceIds = useMemo(() => servers.map((sv) => sv.id), [servers]);
  const exprVersion = useExpressions(spaceIds);
  const emojiChoiceList = useMemo(() => emojiChoices(spaceIds, serverId), [spaceIds, serverId, exprVersion]);
  const { t } = useI18n();
  // A failed send or file shows in the error popup, in plain words, rather
  // than as a line of red text under the box. The draft stays put.
  useEffect(() => {
    if (!error) return;
    showErrorPopup(error, t("Couldn't send that"));
    setError(null);
  }, [error, t]);

  /**
   Every text change goes through here so picked mentions stay atomic and
   keep their offsets; `cursor` overrides where the caret lands.
  */
  const applyText = useCallback((prev: string, next: string, cursorAt?: number) => {
    const r = applyAtomicEdit(prev, next, spansRef.current);
    setText(r.text);
    setSpans(r.spans);
    const pos = r.cursor ?? cursorAt;
    if (pos != null) {
      setCursor(pos);
      requestAnimationFrame(() => textareaRef.current?.setSelectionRange(pos, pos));
    }
    return r;
  }, []);

  const clearText = useCallback(() => {
    setText("");
    setSpans([]);
  }, []);

  /**
   A custom emoji in the composer: one emoji-wide placeholder glyph, kept
   atomic like a picked mention, with the emoji's image painted over it and
   <:name:id> sent in its place.
  */
  const customEmojiSpan = (start: number, choice: EmojiChoice): MentionSpan => ({
    start,
    end: start + EMOJI_SLOT.length,
    label: EMOJI_SLOT,
    username: "",
    raw: `<${choice.emoji.animated ? "a" : ""}:${choice.emoji.name}:${choice.emoji.id}>`,
    emojiUrl: choice.emoji.url,
  });

  const findChoice = (label: string) =>
    emojiChoiceList.find((c) => c.label.toLowerCase() === label.toLowerCase()) ?? null;

  /**
   Replace base[start, end) with a custom emoji and put the caret after it.
   `prev` is the composer text before this edit (they differ when the edit is
   the keystroke that completed the name).
  */
  function placeCustomEmoji(prev: string, base: string, start: number, end: number, choice: EmojiChoice, spacer = "") {
    const next = base.slice(0, start) + EMOJI_SLOT + spacer + base.slice(end);
    const r = applyText(prev, next, start + EMOJI_SLOT.length + spacer.length);
    const span = customEmojiSpan(start, choice);
    if (r.text.slice(span.start, span.end) === span.label) setSpans([...r.spans, span]);
  }

  /** Every :name: in some text as custom emoji slots (for a message being edited). */
  function withEmojiSlots(raw: string): { text: string; spans: MentionSpan[] } {
    let out = "";
    const spansOut: MentionSpan[] = [];
    let last = 0;
    for (const m of raw.matchAll(/:([a-zA-Z0-9_]{2,32}(?:~\d+)?):/g)) {
      const choice = findChoice(m[1]);
      if (!choice || m.index === undefined) continue;
      out += raw.slice(last, m.index);
      spansOut.push(customEmojiSpan(out.length, choice));
      out += EMOJI_SLOT;
      last = m.index + m[0].length;
    }
    return { text: out + raw.slice(last), spans: spansOut };
  }

  // Unsent text stays with its channel or DM: switch away and back and it's
  // still there. Kept for the session in memory, and in sessionStorage so a
  // reload doesn't lose it either.
  const draftKey = activityScope ? `${activityScope.kind}:${activityScope.id}` : null;
  const draftKeyRef = useRef<string | null>(null);
  const skipDraftWriteRef = useRef(false);
  useEffect(() => {
    draftKeyRef.current = draftKey;
    // This render still holds the previous channel's text; don't file it here.
    skipDraftWriteRef.current = true;
    const saved = draftKey ? readDraft(draftKey) : null;
    setText(saved?.text ?? "");
    setSpans(saved?.spans ?? []);
    // Files picked here belong to this conversation. The composer stays
    // mounted when you switch DMs, so they used to ride along and be sent in
    // whichever conversation you were in when you pressed Enter.
    clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    const key = draftKeyRef.current;
    if (skipDraftWriteRef.current) {
      skipDraftWriteRef.current = false;
      return;
    }
    if (!key || key !== draftKey || editingMessageId) return;
    writeDraft(key, text, spans);
  }, [draftKey, text, spans, editingMessageId]);

  useEffect(() => {
    if (editingMessageId && editingContent != null) {
      const slotted = withEmojiSlots(decodeCustomEmoji(editingContent, emojiChoiceList));
      setText(slotted.text);
      setSpans(slotted.spans);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [editingMessageId, editingContent]);

  useEffect(() => {
    if (!focusSignal || focusSignal <= 0) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement
      || active instanceof HTMLTextAreaElement
      || active instanceof HTMLSelectElement
      || (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return;
    }
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [focusSignal]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.isComposing) return;

      if (e.key.length !== 1) return;

      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }

      if (target?.closest("[role='dialog']")) return;

      const el = textareaRef.current;
      if (!el || el === document.activeElement || el.disabled) return;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const topmost = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      if (topmost !== el && !el.contains(topmost)) return;

      el.focus();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const typingActivityRef = useRef(onTypingActivity);
  typingActivityRef.current = onTypingActivity;
  const textRef = useRef(text);
  textRef.current = text;

  // Mount-once interval. The old version depended on `text`, so every
  // keystroke tore the timer down and recreated it (plus an extra immediate
  // ping — redundant, since onChange already pings via onTypingActivity).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (textRef.current.trim()) typingActivityRef.current?.();
    }, 2000);
    return () => window.clearInterval(id);
  }, []);

  const mentionCtx = getMentionQuery(text, cursor);
  const showMentions = !!mentionCtx;

  // Slash commands: only offered when the composer starts with "/" and the
  // user has the matching moderation permission.
  const slashCtx = useMemo(() => {
    const m = text.match(/^\/([a-zA-Z]*)$/);
    return m && !editingMessageId ? { query: m[1].toLowerCase() } : null;
  }, [text, editingMessageId]);
  // Only in spaces, and only the commands this member is allowed to run.
  const allowedCommands = useMemo(
    () => (serverId ? SLASH_COMMANDS.filter((c) => serverPermissions?.[c.permission]) : []),
    [serverId, serverPermissions],
  );
  // Bots' commands need a channel to answer in.
  const commandChannelId = activityScope?.kind === "channel" ? activityScope.id : null;
  const spaceBotCommands = useSpaceBotCommands(commandChannelId ? serverId : null);
  const slashCommands = useMemo((): SlashEntry[] => {
    if (!slashCtx) return [];
    const q = slashCtx.query;
    return [
      ...allowedCommands.filter((c) => c.name.startsWith(q)).map((def) => ({ kind: "builtin" as const, def })),
      ...spaceBotCommands.filter((c) => c.name.startsWith(q)).map((def) => ({ kind: "bot" as const, def })),
    ].slice(0, 25);
  }, [allowedCommands, spaceBotCommands, slashCtx]);
  const showSlash = !!slashCtx && slashCommands.length > 0;

  function enterCommand(def: SlashCommand, initial: Record<string, string> = {}) {
    clearText();
    setSlashIdx(0);
    setError(null);
    setCommandNotice(null);
    setCommand({ def, initial });
  }

  function enterBotCommand(def: SpaceBotCommand, initial: Record<string, string> = {}) {
    clearText();
    setSlashIdx(0);
    setError(null);
    setCommandNotice(null);
    setBotCommand({ def, initial });
  }

  function enterEntry(entry: SlashEntry) {
    if (entry.kind === "builtin") enterCommand(entry.def);
    else enterBotCommand(entry.def);
  }

  /** A bot command typed by name, when no built-in one has that name. */
  function findBotCommand(name: string): SpaceBotCommand | undefined {
    const n = name.toLowerCase();
    if (allowedCommands.some((c) => c.name === n)) return undefined;
    return spaceBotCommands.find((c) => c.name === n);
  }

  useEffect(() => {
    if (!commandNotice) return;
    const t = window.setTimeout(() => setCommandNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [commandNotice]);

  const emojiCtx = getEmojiQuery(text, cursor);
  const showEmoji = !!emojiCtx && !showMentions;

  const channelCtx = getChannelQuery(text, cursor);
  const showChannels = !!channelCtx && !showMentions && !showEmoji;

  // Custom emoji first (they're what a name like :disband finds), then standard ones.
  const emojiItems = useMemo((): (EmojiMatch & { url?: string; choice?: EmojiChoice })[] => {
    if (!emojiCtx) return [];
    const custom = searchEmojiChoices(emojiChoiceList, emojiCtx.query, 6).map((c) => ({
      emoji: `:${c.label}:`,
      shortcode: c.label,
      url: c.emoji.url,
      choice: c,
    }));
    return [...custom, ...searchEmojis(emojiCtx.query, custom.length ? 8 : 12)];
  }, [emojiCtx, emojiChoiceList]);

  const channelItems = useMemo((): ChannelLite[] => {
    if (!channelCtx) return [];
    const q = channelCtx.query.toLowerCase();
    return channels
      .filter((c) => channelLinkName(c.name) && (q === "" || channelLinkName(c.name).includes(q) || c.name.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [channelCtx, channels]);

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (plusMenuRef.current?.contains(e.target as Node)) return;
      setPlusMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [plusMenuOpen]);

  // The composer grows to COMPOSER_MAX_LINES before it starts scrolling. The
  // old cap was a flat 84px — about four lines — which made pasting or
  // drafting anything of length feel like typing through a letterbox.
  // Measured from the element's own line-height rather than assumed, so it
  // stays right if the font or density changes.
  const fitComposer = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    // Empty: one line. Measuring would count the placeholder, which wraps
    // into a tall column if the box is laid out narrow first (phones).
    if (!el.value) {
      el.style.height = "";
      el.style.overflowY = "hidden";
      return;
    }
    el.style.height = "auto";
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 21;
    const padding = el.offsetHeight - el.clientHeight
      + parseFloat(getComputedStyle(el).paddingTop)
      + parseFloat(getComputedStyle(el).paddingBottom);
    const max = lineHeight * COMPOSER_MAX_LINES + padding;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    // Only scroll once it is actually capped, so short drafts never show a bar.
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, []);

  // Before paint: fitted after paint, a new line first showed a frame of the
  // old height, where the textarea scrolled under its styled layer and the
  // text jumped about.
  useLayoutEffect(() => {
    fitComposer();
    const el = textareaRef.current;
    if (el && el.style.overflowY !== "auto") el.scrollTop = 0;
    if (highlightRef.current) highlightRef.current.scrollTop = el?.scrollTop ?? 0;
    if (chipLayerRef.current) chipLayerRef.current.scrollTop = el?.scrollTop ?? 0;
  }, [text, editingMessageId, fitComposer, command]);

  // Re-fit when the box changes width (window resize, sidebars opening),
  // since the same text wraps onto a different number of lines.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      fitComposer();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitComposer, command]);

  const memberMatches = useMemberSearch(serverId, mentionCtx ? mentionCtx.query : null, members, 8);

  const mentionItems = useMemo((): MentionItem[] => {
    if (!mentionCtx) return [];
    const q = mentionCtx.query.toLowerCase();
    // Tether is a first-class mention, shown first whenever the query touches
    // it (or the query is empty). It is not a server member, so it gets an
    // explicit entry instead of riding along with the member list.
    const tetherItems: MentionItem[] =
      tetherEnabled && (q === "" || "tether".startsWith(q) || "tether".includes(q))
        ? [
            {
              id: tetherProfile?.id ?? "tether",
              kind: "member" as const,
              label: tetherProfile?.display_name ?? "Tether",
              sublabel: t("@tether"),
              insert: "@tether",
              profile: tetherProfile ?? undefined,
            },
          ]
        : [];
    // @everyone is a real token in server channels (the server fans it out
    // to every member), so it gets an autocomplete row like a member, for
    // people with Mention @everyone. Never offered in DMs/groups, where the
    // token notifies nobody.
    const everyoneItems: MentionItem[] =
      serverId && serverPermissions?.mention_everyone && (q === "" || "everyone".startsWith(q) || "everyone".includes(q))
        ? [
            {
              id: "everyone",
              kind: "member" as const,
              label: "everyone",
              sublabel: t("Notify everyone in this server"),
              insert: "@everyone",
            },
          ]
        : [];
    // Username and display name both match: "@tev" finds the member called
    // Tev even when their username is something else.
    const memberItems: MentionItem[] = memberMatches
      .map((m) => ({
        id: m.id,
        kind: "member" as const,
        label: displayName(m),
        sublabel: m.username ? `@${m.username}` : undefined,
        insert: `@${displayName(m)}`,
        profile: m,
      }));
    // Roles live in their own @& namespace. Without that marker a role named
    // "Staff" and a member named "staff" resolve to the same token, and the
    // member wins — exactly the wrong person gets pinged.
    const canMentionRoles = !!serverId && !!serverPermissions?.mention_everyone;
    const roleItems: MentionItem[] = canMentionRoles
      ? roles
          .filter((r) => !r.is_default && (q === "" || r.name.toLowerCase().includes(q)))
          .map((r) => ({
            id: r.id,
            kind: "role" as const,
            label: r.name,
            sublabel: t("Role"),
            insert: `@&${roleMentionSlug(r.name)}`,
            color: r.color,
          }))
          .filter((item) => item.insert.length > 2)
      : [];
    return [...tetherItems, ...everyoneItems, ...memberItems, ...roleItems].slice(0, 8);
  }, [mentionCtx, memberMatches, roles, tetherEnabled, tetherProfile, serverId, serverPermissions, t]);

  // Validate at pick time so an oversize file never looks stageable only to
  // fail at send (uploadMedia enforces the same limit as a backstop).
  const handleFiles = useCallback((files: FileList | File[]) => {
    setError(null);
    const maxMb = Math.round(maxUploadBytes / (1024 * 1024));
    for (const file of Array.from(files)) {
      if (file.size > maxUploadBytes) {
        setError(t("{name} is too large (max {maxMb} MB).", { name: file.name, maxMb }));
        continue;
      }
      if (file.size === 0) {
        setError(t("{name} is empty.", { name: file.name }));
        continue;
      }
      add(file);
    }
  }, [add, maxUploadBytes]);

  const removeFile = useCallback((id: string) => {
    remove(id);
  }, [remove]);

  useEffect(() => {

    let depth = 0;

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const visible = () => {
      const el = textareaRef.current;
      return !!el && el.getClientRects().length > 0;
    };

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e) || !visible()) return;
      depth += 1;
      setWindowDrag(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e) || !visible()) return;

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setWindowDrag(false);
    };
    const onDrop = (e: DragEvent) => {
      depth = 0;
      setWindowDrag(false);
      if (!hasFiles(e) || !visible()) return;
      e.preventDefault();
      const files = e.dataTransfer?.files;
      if (files?.length) handleFiles(files);
      textareaRef.current?.focus();
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [handleFiles]);

  function insertMention(item: MentionItem) {
    if (!mentionCtx || !textareaRef.current) return;
    const before = text.slice(0, mentionCtx.start);
    const after = text.slice(textareaRef.current.selectionStart);
    const next = `${before}${item.insert} ${after}`;
    const pos = before.length + item.insert.length + 1;
    const r = applyText(text, next, pos);
    // A picked member becomes a token: "@Tev" on screen, "@5e" when sent.
    if (item.kind === "member" && item.profile?.username && item.id !== "everyone" && item.insert !== "@tether") {
      const start = before.length;
      const span: MentionSpan = { start, end: start + item.insert.length, label: item.insert, username: item.profile.username };
      if (r.text.slice(span.start, span.end) === span.label) setSpans([...r.spans, span]);
    }
    setMentionIdx(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function insertChannel(item: ChannelLite) {
    if (!channelCtx || !textareaRef.current) return;
    const before = text.slice(0, channelCtx.start);
    const after = text.slice(textareaRef.current.selectionStart);
    const link = channelLinkName(item.name);
    const next = `${before}#${link} ${after}`;
    applyText(text, next, before.length + link.length + 2);
    setChannelIdx(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function insertEmojiFromPicker(item: EmojiMatch & { choice?: EmojiChoice }) {
    if (!emojiCtx || !textareaRef.current) return;
    const before = text.slice(0, emojiCtx.start);
    const after = text.slice(textareaRef.current.selectionStart);
    const spacer = after && !after.startsWith(" ") ? " " : "";
    if (item.choice) {
      placeCustomEmoji(text, text, emojiCtx.start, textareaRef.current.selectionStart, item.choice, spacer);
      setEmojiIdx(0);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }
    const next = `${before}${item.emoji}${spacer}${after}`;
    applyText(text, next, before.length + item.emoji.length + spacer.length);
    setEmojiIdx(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function insertEmoji(emoji: string) {
    const ta = textareaRef.current;
    // From the emoji picker, a custom emoji arrives as :label:.
    const custom = /^:([a-zA-Z0-9_]{2,32}(?:~\d+)?):$/.exec(emoji);
    const choice = custom ? findChoice(custom[1]) : null;
    if (choice && ta) {
      placeCustomEmoji(text, text, ta.selectionStart, ta.selectionEnd, choice);
      requestAnimationFrame(() => {
        ta.focus();
        onTypingActivity?.();
      });
      return;
    }
    if (!ta) {
      setText((prev) => prev + emoji);
      return;
    }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const next = text.slice(0, start) + emoji + text.slice(end);
    applyText(text, next, start + emoji.length);
    requestAnimationFrame(() => {
      ta.focus();
      onTypingActivity?.();
    });
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const outgoing = encodeCustomEmoji(resolveMentionSpans(text, spans), emojiChoiceList);
    if (editingMessageId) {
      const content = normalizeMessageContent(outgoing);
      if (!content) return;
      setError(null);
      const err = await onSend(content, { replyToId: undefined });
      if (err) {
        setError(err);
        return;
      }
      // Exit edit mode AND clear the composer: without this the edited text
      // stays in the box after Enter even though the edit already saved
      // (the parent clears its editing state, but this local draft is ours).
      clearText();
      onCancelEdit?.();
      return;
    }

    const content = normalizeMessageContent(outgoing);
    if (!content && entries.length === 0) return;

    // "/ban polar spamming" typed or pasted in one go opens as the command,
    // prefilled, so it is checked before anything runs.
    const typedCmd = entries.length === 0 ? content.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i) : null;
    const typedDef = typedCmd ? allowedCommands.find((c) => c.name === typedCmd[1].toLowerCase()) : undefined;
    if (typedCmd && typedDef) {
      const rest = (typedCmd[2] ?? "").trim();
      const [userTok = "", ...more] = rest ? rest.split(/\s+/) : [];
      const initial: Record<string, string> = {};
      if (userTok) initial.user = userTok;
      if (typedDef.name === "timeout") {
        if (more[0]) initial.duration = more[0];
        if (more.length > 1) initial.reason = more.slice(1).join(" ");
      } else if (more.length) {
        initial.reason = more.join(" ");
      }
      enterCommand(typedDef, initial);
      return;
    }
    const typedBot = typedCmd ? findBotCommand(typedCmd[1]) : undefined;
    if (typedCmd && typedBot) {
      // The rest of the line fills the first option, the way it would be typed.
      const rest = (typedCmd[2] ?? "").trim();
      const first = typedBot.options[0];
      enterBotCommand(typedBot, rest && first ? { [first.name]: rest } : {});
      return;
    }

    setError(null);
    const replyToId = replyTo?.id;
    const pendingFiles = entries.map((e) => e.file);

    // Clear the composer optimistically, but keep the reply chip until the
    // first message lands: the parent owns reply state, so clearing it early
    // would make it unrecoverable on failure.
    clearText();
    clear();

    // One message carries the caption and every file. This used to loop and
    // send a message per file, which is why a caption and its images landed
    // as separate messages in the wrong order.
    if (pendingFiles.length > 0) {
      const err = await onSend(content, {
        pendingFiles,
        maxUploadBytes,
        replyToId,
        replyPing,
      });
      if (err) {
        // Nothing landed — it is one insert now, so there is no partial
        // state to reconcile. Restore the draft exactly as it was. (clear()
        // revoked the preview URLs, so add() re-creates them.)
        setText(text);
        setSpans(spans);
        for (const f of pendingFiles) add(f);
        setError(err);
        return;
      }
      onClearReply?.();
      return;
    }

    if (pendingFiles.length === 0 && content) {
      const err = await onSend(content, { replyToId, replyPing });
      if (err) {
        setText(text);
        setSpans(spans);
        setError(err);
        return;
      }
    }
    onClearReply?.();
  }

  async function startActivity(kind: ActivityKind) {
    if (!activityScope || activityBusy || editingMessageId) return;
    setActivityBusy(kind);
    setActivityError(null);
    try {
      const activity = await createActivity(kind, activityScope.kind, activityScope.id);
      const err = await onSend("", {
        attachment: { url: activity.id, type: "activity" },
        replyToId: replyTo?.id,
        replyPing,
      });
      if (err) {
        setActivityError(err);
        return;
      }
      setActivityOpen(false);
      onClearReply?.();
      onActivityCreated?.(activity.id);
    } catch (err) {
      setActivityError(err instanceof Error ? friendlyMessage(err.message) : t("Couldn't start that activity."));
    } finally {
      setActivityBusy(null);
    }
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of items) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (files.length === 0) return;
    e.preventDefault();
    void handleFiles(files);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape") {
      if (replyTo) {
        e.preventDefault();
        onClearReply?.();
        return;
      }
      if (editingMessageId) {
        e.preventDefault();
        onCancelEdit?.();
        clearText();
        return;
      }
    }
    if (showSlash) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = slashCommands.length;
        setSlashIdx((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        enterEntry(slashCommands[slashIdx] ?? slashCommands[0]);
        return;
      }
    }
    if (showMentions && mentionItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIdx((i) => (i + 1) % mentionItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIdx((i) => (i - 1 + mentionItems.length) % mentionItems.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(mentionItems[mentionIdx] ?? mentionItems[0]);
        return;
      }
    }
    if (showChannels && channelItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setChannelIdx((i) => (i + 1) % channelItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setChannelIdx((i) => (i - 1 + channelItems.length) % channelItems.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertChannel(channelItems[channelIdx] ?? channelItems[0]);
        return;
      }
    }
    if (showEmoji && emojiItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setEmojiIdx((i) => (i + 1) % emojiItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setEmojiIdx((i) => (i - 1 + emojiItems.length) % emojiItems.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertEmojiFromPicker(emojiItems[emojiIdx] ?? emojiItems[0]);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    // From md up the composer keeps 8px to the divider on its left, the same
    // gap the user panel keeps on the other side of it.
    <div className="relative shrink-0 px-4 md:pl-2">
      {windowDrag
        && createPortal(
          <div className="overlay-fade pointer-events-none fixed inset-0 z-[150] flex items-center justify-center bg-overlay-scrim p-8">
            <div className="modal-pop flex w-full max-w-lg flex-col items-center gap-3 rounded-lg border-2 border-dashed border-brand/70 bg-bg-secondary/95 px-10 py-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand/15 text-brand">
                <IconPlus size={30} />
              </span>
              <p className="text-lg font-semibold text-text-normal">{t("Drop to attach")}</p>
              <p className="text-sm text-text-muted">
                {t("Anything you drop here is added to your message before you send it.")}
              </p>
            </div>
          </div>,
          document.body,
        )}

      {botThinking && !command && !botCommand && (
        <div role="status" className="view-enter mb-2 flex items-center gap-2.5 px-1 py-1 text-[14px] text-text-muted">
          {botThinking.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={botThinking.avatarUrl} alt="" className="h-6 w-6 shrink-0 rounded-full" />
          ) : (
            <span className="h-6 w-6 shrink-0 rounded-full bg-button-secondary" />
          )}
          <span className="min-w-0 flex-1">
            <span className="font-semibold text-header-primary">{botThinking.name}</span>{" "}
            {botThinking.slow ? t("is taking a while to answer…") : t("is thinking")}
          </span>
          {!botThinking.slow && <LoadingDots size={6} className="text-text-muted" />}
        </div>
      )}

      {commandNotice && !command && !botCommand && (
        <div role="status" className="view-enter mb-2 flex items-center gap-2 rounded-lg bg-bg-secondary px-3 py-2 text-[14px] text-text-normal">
          <span aria-hidden className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-status-online text-[10px] font-bold text-white">✓</span>
          <span className="min-w-0 flex-1">{commandNotice}</span>
          <span className="shrink-0 text-[12px] text-text-muted">{t("Only you can see this")}</span>
        </div>
      )}

      {showSlash && (
        <div role="listbox" aria-label={t("Commands")} className={AUTOCOMPLETE}>
          <p className={AUTOCOMPLETE_HEADER}>{t("Commands")}</p>
          {slashCommands.map((entry, i) => {
            const c = entry.def;
            return (
            <button
              key={entry.kind === "bot" ? `${entry.def.bot_id}:${c.name}` : c.name}
              type="button"
              role="option"
              aria-selected={slashIdx === i}
              onMouseEnter={() => setSlashIdx(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                enterEntry(entry);
              }}
              className={`${AUTOCOMPLETE_ROW} h-auto py-2 ${slashIdx === i ? "bg-interactive-hover" : ""}`}
            >
              {entry.kind === "bot" ? (
                <Avatar profile={{ display_name: entry.def.bot_name, avatar_url: entry.def.bot_avatar_url }} size="sm" className="!h-8 !w-8 shrink-0" />
              ) : (
                <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-white">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M15.5 3 8.5 21" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                  </svg>
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] leading-5">
                  <span className="font-semibold text-header-primary">/{c.name}</span>
                  {c.options.map((o) => (
                    <span key={o.name} className="ml-2 text-[14px] text-header-secondary">{o.name}</span>
                  ))}
                </span>
                <span className="block truncate text-[14px] leading-[18px] text-header-secondary">{c.description}</span>
              </span>
              <span className="max-w-[140px] shrink-0 truncate text-[12px] font-semibold uppercase tracking-[0.02em] text-text-muted">
                {entry.kind === "bot" ? entry.def.bot_name : "Disband"}
              </span>
            </button>
            );
          })}
        </div>
      )}

      {showMentions && mentionItems.length > 0 && (
        <div role="listbox" aria-label={t("Mentions")} className={AUTOCOMPLETE}>
          {(() => {
            let idx = 0;
            const membersList = mentionItems.filter((m) => m.kind === "member");
            const rolesList = mentionItems.filter((m) => m.kind === "role");
            return (
              <>
                {membersList.length > 0 && <p className={AUTOCOMPLETE_HEADER}>{t("Members")}</p>}
                {membersList.map((item) => {
                  const myIdx = idx++;
                  return (
                    <button
                      key={`m-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={mentionIdx === myIdx}
                      onMouseEnter={() => setMentionIdx(myIdx)}
                      onMouseDown={(e) => { e.preventDefault(); insertMention(item); }}
                      className={`${AUTOCOMPLETE_ROW} ${mentionIdx === myIdx ? "bg-interactive-hover" : ""}`}
                    >
                      {item.profile ? (
                        <Avatar profile={item.profile} size="sm" className="!h-6 !w-6 !text-[10px]" />
                      ) : (
                        <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center text-[18px] font-medium text-header-secondary">@</span>
                      )}
                      <span className="min-w-0 truncate text-[16px] font-medium text-header-primary">{item.id === "everyone" ? t("@everyone") : item.label}</span>
                      {item.sublabel && (
                        <span className="ml-auto shrink-0 truncate pl-3 text-[14px] text-header-secondary">
                          {item.sublabel.startsWith("@") ? item.sublabel.slice(1) : item.sublabel}
                        </span>
                      )}
                    </button>
                  );
                })}
                {rolesList.length > 0 && <p className={AUTOCOMPLETE_HEADER}>{t("Roles")}</p>}
                {rolesList.map((item) => {
                  const myIdx = idx++;
                  return (
                    <button
                      key={`r-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={mentionIdx === myIdx}
                      onMouseEnter={() => setMentionIdx(myIdx)}
                      onMouseDown={(e) => { e.preventDefault(); insertMention(item); }}
                      className={`${AUTOCOMPLETE_ROW} ${mentionIdx === myIdx ? "bg-interactive-hover" : ""}`}
                    >
                      <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center text-[18px] font-medium" style={{ color: item.color ?? "#949ba4" }}>@</span>
                      <span className="truncate text-[16px] font-medium" style={{ color: item.color ?? undefined }}>{item.label}</span>
                      <span className="ml-auto shrink-0 text-[14px] text-header-secondary">{item.sublabel}</span>
                    </button>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}

      {showChannels && channelItems.length > 0 && (
        <div role="listbox" aria-label={t("Channels")} className={AUTOCOMPLETE}>
          <p className={AUTOCOMPLETE_HEADER}>{t("Text Channels")}</p>
          {channelItems.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={channelIdx === i}
              onMouseEnter={() => setChannelIdx(i)}
              onMouseDown={(e) => { e.preventDefault(); insertChannel(c); }}
              className={`${AUTOCOMPLETE_ROW} ${channelIdx === i ? "bg-interactive-hover" : ""}`}
            >
              {c.read_only ? (
                <IconMegaphone size={20} className="shrink-0 text-channels-default" />
              ) : (
                <IconHash size={20} className="shrink-0 text-channels-default" />
              )}
              <span className="truncate text-[16px] font-medium text-header-primary">{c.name}</span>
            </button>
          ))}
        </div>
      )}

      {showEmoji && emojiItems.length > 0 && (
        <div role="listbox" aria-label={t("Emoji")} className={AUTOCOMPLETE}>
          <p className={AUTOCOMPLETE_HEADER}>{t("Emoji matching")} :{emojiCtx?.query}</p>
          {emojiItems.map((item, i) => (
            <button
              key={`e-${item.shortcode}`}
              type="button"
              role="option"
              aria-selected={emojiIdx === i}
              onMouseEnter={() => setEmojiIdx(i)}
              onMouseDown={(e) => { e.preventDefault(); insertEmojiFromPicker(item); }}
              className={`${AUTOCOMPLETE_ROW} ${emojiIdx === i ? "bg-interactive-hover" : ""}`}
            >
              {item.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={safeImageUrl(item.url) ?? ""} alt="" className="h-[22px] w-[22px] object-contain" loading="lazy" />
              ) : (
                <EmojiImg emoji={item.emoji} />
              )}
              <span className="truncate text-[16px] font-medium text-header-primary">:{item.shortcode}:</span>
            </button>
          ))}
        </div>
      )}

      {botCommand && commandChannelId ? (
        <BotCommandComposer
          key={`${botCommand.def.bot_id}:${botCommand.def.name}`}
          command={botCommand.def}
          initial={botCommand.initial}
          members={members}
          channels={channels}
          serverId={serverId}
          channelId={commandChannelId}
          onExit={(restore) => {
            setBotCommand(null);
            setText(restore);
            setSpans([]);
            requestAnimationFrame(() => {
              const el = textareaRef.current;
              if (!el) return;
              el.focus();
              el.setSelectionRange(restore.length, restore.length);
            });
          }}
          onDone={(message, thinking) => {
            setBotCommand(null);
            if (thinking) setBotThinking({ ...thinking, at: Date.now(), slow: false, after: lastMessageId ?? null });
            else setCommandNotice(message);
            requestAnimationFrame(() => textareaRef.current?.focus());
          }}
        />
      ) : command ? (
        <SlashCommandComposer
          key={command.def.name}
          command={command.def}
          initial={command.initial}
          members={members}
          serverId={serverId}
          onExit={(restore) => {
            setCommand(null);
            setText(restore);
            setSpans([]);
            requestAnimationFrame(() => {
              const el = textareaRef.current;
              if (!el) return;
              el.focus();
              el.setSelectionRange(restore.length, restore.length);
            });
          }}
          onDone={(message) => {
            setCommand(null);
            setCommandNotice(message);
            requestAnimationFrame(() => textareaRef.current?.focus());
          }}
        />
      ) : (
      <>
      {(replyTo || editingMessageId) && (
        <div className="flex h-[36px] items-center gap-2 rounded-t-lg bg-bg-secondary-alt pl-4 pr-2 text-[14px]">
          <p className="min-w-0 flex-1 truncate text-header-secondary">
            {editingMessageId ? (
              t("Editing message — escape to cancel")
            ) : (
              <>
                {t("Replying to")}{" "}
                <span className="font-semibold text-header-primary">
                  {replyTo?.author ? displayName(replyTo.author as Profile) : t("message")}
                </span>
              </>
            )}
          </p>
          {replyTo && !editingMessageId && (
            <button
              type="button"
              onClick={() => setReplyPing((on) => !on)}
              aria-pressed={replyPing}
              title={replyPing ? t("Click to stop pinging the person you're replying to") : t("Click to ping the person you're replying to")}
              className={`shrink-0 rounded px-1.5 py-0.5 text-[12px] font-bold uppercase transition-colors hover:bg-interactive-hover ${replyPing ? "text-text-link" : "text-text-muted"}`}
            >
              @ {replyPing ? t("On") : t("Off")}
            </button>
          )}
          <button
            type="button"
            onClick={() => { onClearReply?.(); onCancelEdit?.(); clearText(); }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-interactive-normal hover:text-interactive-active"
            aria-label={t("Cancel")}
          >
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-interactive-normal text-bg-secondary hover:bg-interactive-active">
              <IconClose size={11} strokeWidth={3} />
            </span>
          </button>
        </div>
      )}

      <form
        onSubmit={submit}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-lg border bg-bg-composer ${dragOver ? "border-brand ring-2 ring-brand/40" : "border-transparent"} ${replyTo || editingMessageId ? "rounded-t-none" : ""}`}
      >
        {entries.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-divider px-3 py-2">
            {entries.map((entry) => (
              <PreviewThumb key={entry.id} entry={entry} onRemove={removeFile} />
            ))}
          </div>
        )}

        <div className="flex items-start gap-0 pl-4 pr-2.5">
          <div ref={plusMenuRef} className="relative shrink-0">
            <button
              type="button"
              aria-label={t("Upload file")}
              aria-expanded={plusMenuOpen}
              aria-haspopup={allowPolls ? "menu" : undefined}
              ref={plusButtonRef}
              disabled={!!editingMessageId}
              title={editingMessageId ? t("Finish editing before adding files") : t("Upload file")}
              onClick={() => {
                if (allowPolls) setPlusMenuOpen((v) => !v);
                else fileRef.current?.click();
              }}
              className="group/plus -ml-4 flex h-[50px] w-[56px] shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-bg-composer transition-colors ${
                plusMenuOpen ? "bg-interactive-active" : "bg-interactive-normal group-hover/plus:bg-interactive-active"
              }`}>
                <IconPlus size={16} strokeWidth={3} />
              </span>
            </button>
            {allowPolls && plusMounted && (
              <div
                role="menu"
                aria-label={t("Add to message")}
                onKeyDown={(e) => {
                  // Arrow keys move between items; Escape closes and returns focus.
                  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
                  const i = items.indexOf(document.activeElement as HTMLButtonElement);
                  if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
                  else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
                  else if (e.key === "Escape") {
                    setPlusMenuOpen(false);
                    plusButtonRef.current?.focus();
                  } else return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
                className={`menu-pop${plusExiting ? " pop-out" : ""} absolute bottom-full left-0 z-20 mb-2 w-[220px] rounded-xl border border-border-subtle bg-bg-floating px-1.5 py-1.5 shadow-[var(--elevation-high)]`}
              >
                {[
                  {
                    id: "upload",
                    icon: <IconAttach size={18} />,
                    label: t("Upload files"),
                    hint: t("Photos, videos or any file"),
                    disabled: false,
                    onSelect: () => fileRef.current?.click(),
                  },
                  {
                    id: "poll",
                    icon: <IconPoll size={18} />,
                    label: t("Create a poll"),
                    hint: editingMessageId ? t("Finish editing first") : t("Ask the channel to vote"),
                    disabled: !!editingMessageId,
                    onSelect: () => setPollOpen(true),
                  },
                ].map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    autoFocus={i === 0}
                    disabled={item.disabled}
                    onClick={() => { setPlusMenuOpen(false); item.onSelect(); }}
                    className="group/item flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-interactive-normal outline-none hover:bg-interactive-hover hover:text-interactive-active focus-visible:bg-interactive-hover focus-visible:text-interactive-active disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                      {item.icon}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[14px] font-medium leading-[18px]">{item.label}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            disabled={!!editingMessageId}
            className="hidden"
            onChange={(e) => { if (e.target.files?.length) void handleFiles(e.target.files); e.target.value = ""; }}
          />
          {/* Outer: at least as tall as the buttons, centring a single line
              against them. Inner: exactly the textarea's box, which the styled
              layer (absolute, inset-0) has to share or the caret drifts. The
              textarea used to be inline-block, so its wrapper also reserved
              descender space beneath it and the text sat ~3px high. */}
          <div className="flex min-h-[50px] min-w-0 flex-1 items-center py-[13px]">
          <div className="relative w-full">
            {/* The styled layer. aria-hidden: the textarea is the real input,
                and a screen reader must not read the text twice. */}
            <div
              ref={highlightRef}
              aria-hidden
              className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words py-px text-[16px] leading-[22px] text-text-normal"
            >
              <ComposerMarkdown text={text} />
            </div>
            {/* Picked mentions, painted over the same glyphs as chips. Paint
                only (background, colour), so the caret never drifts. */}
            {spans.length > 0 && (
              <div
                ref={chipLayerRef}
                aria-hidden
                className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words py-px text-[16px] leading-[22px] text-transparent"
              >
                {renderMentionChips(text, spans)}
              </div>
            )}
          {/* No scrollbar of its own: once the text reached the box's
              maximum height one appeared, narrowing where the textarea wraps
              but not the styled layer behind it, so the caret ended up lines
              away from the text it belonged to. It still scrolls. */}
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              const next = e.target.value;
              const selStart = e.target.selectionStart;
              // Typing a full command name and a space switches to the chips.
              const typed = next.match(/^\/([a-z]+) $/i);
              const def = typed ? allowedCommands.find((c) => c.name === typed[1].toLowerCase()) : undefined;
              if (def) {
                enterCommand(def);
                return;
              }
              const botDef = typed ? findBotCommand(typed[1]) : undefined;
              if (botDef) {
                enterBotCommand(botDef);
                return;
              }
              const token = getCompletedEmojiToken(next, selStart);
              const emoji = token ? lookupShortcode(token.code) : null;
              // A custom emoji's name typed in full (:disband: or :disband~1:).
              const typedCustom = emoji ? null : /:([a-zA-Z0-9_]{2,32}(?:~\d+)?):$/.exec(next.slice(0, selStart));
              const customChoice = typedCustom ? findChoice(typedCustom[1]) : null;
              if (typedCustom && customChoice) {
                const start = selStart - typedCustom[0].length;
                placeCustomEmoji(text, next, start, selStart, customChoice);
              } else if (token && emoji) {
                const replaced = next.slice(0, token.start) + emoji + next.slice(selStart);
                applyText(text, replaced, token.start + emoji.length);
              } else {
                if (applyText(text, next).cursor == null) setCursor(selStart);
              }
              setMentionIdx(0);
              setEmojiIdx(0);
              setSlashIdx(0);
              onTypingActivity?.();
            }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
            onClick={(e) => setCursor(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={editingMessageId ? t("Edit your message…") : placeholder}
            rows={1}
            enterKeyHint="send"
            className="relative z-[1] block min-h-0 w-full resize-none bg-transparent py-px text-[16px] leading-[22px] text-transparent caret-text-normal [scrollbar-width:none] placeholder:text-text-muted focus:outline-none [&::-webkit-scrollbar]:hidden"
            onScroll={(e) => {
              // Keep the styled layer pinned to the textarea once the text is
              // long enough to scroll, or the two drift apart.
              if (highlightRef.current) {
                highlightRef.current.scrollTop = e.currentTarget.scrollTop;
              }
              if (chipLayerRef.current) {
                chipLayerRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
          />
          </div>
          </div>
          {allowGifts && (
            <button
              type="button"
              aria-label={t("Send a gift")}
              title={editingMessageId ? t("Finish editing before sending a gift") : t("Send a gift")}
              disabled={!!editingMessageId}
              onClick={() => setGiftOpen(true)}
              className={`mt-[9px] flex h-8 w-10 shrink-0 items-center justify-center transition-colors hover:text-interactive-active disabled:cursor-not-allowed disabled:opacity-40 ${
                giftOpen ? "text-interactive-active" : "text-interactive-normal"
              }`}
            >
              <SolidGiftIcon size={24} />
            </button>
          )}
          <GifPicker
            disabled={!!editingMessageId}
            onSelect={(url) => {
              // Guarded twice (button is also disabled while editing): a GIF
              // must never become a stray new message with an edit left open.
              if (editingMessageId) return;
              void onSend("", { attachment: { url, type: "gif" }, replyToId: replyTo?.id, replyPing });
              onClearReply?.();
            }}
          />
          {allowStickers && (
            <StickerPicker
              disabled={!!editingMessageId}
              onSelect={(sticker) => {
                // Same guard as GIFs: never a new message with an edit left open.
                if (editingMessageId) return;
                void onSend("", { attachment: stickerAttachment(sticker), replyToId: replyTo?.id }).then((err) => {
                  if (err) setError(err);
                });
                onClearReply?.();
              }}
            />
          )}
          <EmojiPicker onSelect={insertEmoji} serverId={serverId} />
          {activityScope && !editingMessageId && (
            <button
              type="button"
              aria-label={t("Start an activity")}
              aria-expanded={activityOpen}
              aria-haspopup="dialog"
              title={t("Start an activity")}
              onClick={() => {
                setActivityError(null);
                setActivityOpen((value) => !value);
              }}
              className={`mt-[9px] flex h-8 w-10 shrink-0 items-center justify-center transition-colors hover:text-interactive-active ${
                activityOpen || activityBusy ? "text-interactive-active" : "text-interactive-normal"
              }`}
            >
              <svg aria-hidden viewBox="0 0 512 512" className="h-5 w-5 fill-current">
                <path d="M377.408,213.333H277.333v-128c0-11.755,9.579-21.333,21.333-21.333C310.421,64,320,73.579,320,85.333v21.333
			c0,35.285,28.715,64,64,64c35.285,0,64-28.715,64-64V21.333C448,9.557,438.443,0,426.667,0s-21.333,9.557-21.333,21.333v85.333
			c0,11.755-9.579,21.333-21.333,21.333c-11.755,0-21.333-9.579-21.333-21.333V85.333c0-35.285-28.715-64-64-64
			c-35.285,0-64,28.715-64,64v128h-98.283C61.184,213.333,0,280.32,0,362.667C0,433.941,48.064,510.976,119.637,512h2.069
			c18.795,0,49.323-3.413,81.152-13.12c33.365-10.197,74.773-10.197,108.053-0.021c34.133,10.453,70.677,12.992,83.328,13.141
			C466.987,510.613,512,433.408,512,362.667C512,280.32,451.627,213.333,377.408,213.333z M192,384h-21.333v21.333
			c0,11.776-9.557,21.333-21.333,21.333S128,417.109,128,405.333V384h-21.333c-11.776,0-21.333-9.557-21.333-21.333
			s9.557-21.333,21.333-21.333H128V320c0-11.776,9.557-21.333,21.333-21.333s21.333,9.557,21.333,21.333v21.333H192
			c11.776,0,21.333,9.557,21.333,21.333S203.776,384,192,384z M362.667,298.667c11.776,0,21.333,9.557,21.333,21.333
			s-9.557,21.333-21.333,21.333s-21.333-9.557-21.333-21.333S350.891,298.667,362.667,298.667z M320,384
			c-11.776,0-21.333-9.557-21.333-21.333s9.557-21.333,21.333-21.333s21.333,9.557,21.333,21.333S331.776,384,320,384z
			 M362.667,426.667c-11.776,0-21.333-9.557-21.333-21.333S350.891,384,362.667,384S384,393.557,384,405.333
			S374.443,426.667,362.667,426.667z M405.333,384C393.557,384,384,374.443,384,362.667s9.557-21.333,21.333-21.333
			s21.333,9.557,21.333,21.333S417.109,384,405.333,384z"/>
              </svg>
            </button>
          )}
          <ActivityPicker
            open={activityOpen}
            busyKind={activityBusy}
            error={activityError}
            onClose={() => setActivityOpen(false)}
            onPick={(kind) => void startActivity(kind)}
          />
          {(text.trim() || entries.length > 0) && (
            <button
              type="submit"
              aria-label={editingMessageId ? t("Save edit") : t("Send message")}
              title={editingMessageId ? t("Save edit") : t("Send message")}
              className="ml-1 mt-[9px] hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-white transition-colors hover:bg-brand-hover [@media(pointer:coarse)]:flex"
            >
              <IconSend size={16} />
            </button>
          )}
        </div>

        {tetherEnabled && !editingMessageId && subscriptionPlan !== "aero" && mentionsTether(text) && (
          <p className="flex items-center gap-1.5 px-4 pb-2 text-xs text-text-muted">
            <span aria-hidden>🤖</span> {TETHER_AERO_NUDGE}
          </p>
        )}
      </form>
      </>
      )}

      {giftMounted && (
        <GiftModal
          exiting={giftExiting}
          onClose={() => setGiftOpen(false)}
          onPurchased={(code) => {
            setGiftOpen(false);
            // Paid: post the link here. It renders as a claimable gift card.
            void onSend(giftUrl(code, window.location.origin)).then((err) => {
              if (err) setError(err);
            });
          }}
        />
      )}

      <PollCreateModal
        open={pollOpen}
        onClose={() => setPollOpen(false)}
        onCreated={(pollId) => {
          setPollOpen(false);
          // Same guard as GIFs: never fire a new-message send from edit mode.
          if (editingMessageId) return;
          void onSend("", { attachment: { url: pollId, type: "poll" } }).then((err) => {
            if (err) setError(err);
          });
        }}
      />
    </div>
  );
}

/** The composer text with each picked mention wrapped as a chip. */
function renderMentionChips(text: string, spans: MentionSpan[]) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of [...spans].sort((a, b) => a.start - b.start)) {
    out.push(text.slice(last, m.start));
    out.push(
      m.emojiUrl ? (
        // A custom emoji: its slot glyph covered by the image, on the
        // composer's own background so the glyph underneath doesn't show.
        <span key={m.start} className="relative bg-bg-composer">
          {text.slice(m.start, m.end)}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={safeImageUrl(m.emojiUrl) ?? ""} alt="" className="absolute inset-0 h-full w-full object-contain" />
        </span>
      ) : (
        <span key={m.start} className="rounded-md bg-brand-soft text-header-primary shadow-[0_0_0_1px_var(--brand-soft)]">
          {text.slice(m.start, m.end)}
        </span>
      ),
    );
    last = m.end;
  }
  out.push(text.slice(last));
  // A trailing newline needs a character after it to take up its line.
  out.push("\u200b");
  return out;
}
