"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "@/contexts/AppContext";
import { Avatar } from "@/components/ui/Avatar";
import { StreakFlame } from "@/components/ui/StreakFlame";
import { displayName } from "@/lib/utils";
import { safeImageUrl } from "@/lib/safe-url";
import { parseStreakLink, STREAK_COLOURS, streakLevel, type StreakLink } from "@/lib/streak";
import { refreshFriendStreaks } from "@/lib/friend-streak-store";
import { renderStreakShareImage, streakShareFileName } from "@/lib/streak-share-image";
import type { AppNotification } from "@/lib/supabase/types";

/*
 The milestone screen. The server writes a `streak` notification when a
 streak reaches a milestone (your own: 0306; with a friend: 0307), and this
 turns a fresh one into a celebration with a picture to save or share.
 Clicking an older one in the inbox opens it again.
*/

type Celebration = { notification: Pick<AppNotification, "id" | "title" | "body" | "read">; link: StreakLink };

let current: Celebration | null = null;
const listeners = new Set<() => void>();
function setCurrent(next: Celebration | null) {
  current = next;
  for (const fn of listeners) fn();
}

/** Opens the milestone screen for a `streak:` notification. False if it isn't one. */
export function openStreakCelebration(n: Pick<AppNotification, "id" | "title" | "body" | "read" | "link">): boolean {
  const link = parseStreakLink(n.link);
  if (!link) return false;
  setCurrent({ notification: n, link });
  return true;
}

const SHOWN_KEY = "disband:streak-celebrated:";
/** Only milestones from the last few days pop up by themselves. */
const FRESH_MS = 3 * 86_400_000;

function readShown(uid: string): string[] {
  try {
    const raw = window.localStorage.getItem(SHOWN_KEY + uid);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function markShown(uid: string, id: string) {
  try {
    const next = [id, ...readShown(uid).filter((x) => x !== id)].slice(0, 60);
    window.localStorage.setItem(SHOWN_KEY + uid, JSON.stringify(next));
  } catch {
    // Private mode: it may show again next session, nothing worse.
  }
}

export function StreakCelebration() {
  const { user, profile, notifications, dmThreads, markNotificationRead, selectDmThread } = useApp();
  const [celebration, setCelebration] = useState<Celebration | null>(current);
  const uid = user?.id ?? null;

  useEffect(() => {
    const sync = () => setCelebration(current);
    listeners.add(sync);
    return () => { listeners.delete(sync); };
  }, []);

  // A new milestone arrives (or was waiting from while you were away).
  useEffect(() => {
    if (!uid || current) return;
    const shown = new Set(readShown(uid));
    const now = Date.now();
    const next = notifications.find(
      (n) =>
        n.type === "streak" &&
        !n.read &&
        !shown.has(n.id) &&
        now - Date.parse(n.created_at) < FRESH_MS &&
        parseStreakLink(n.link),
    );
    if (!next) return;
    markShown(uid, next.id);
    const link = parseStreakLink(next.link)!;
    if (link.kind === "dm") void refreshFriendStreaks(uid, [link.threadId]);
    setCurrent({ notification: next, link });
  }, [uid, notifications]);

  const close = useCallback(() => {
    const c = current;
    setCurrent(null);
    if (c && !c.notification.read) void markNotificationRead(c.notification.id);
  }, [markNotificationRead]);

  if (!celebration || !uid || !profile || typeof document === "undefined") return null;

  const thread = celebration.link.kind === "dm" ? dmThreads.find((t) => t.id === (celebration.link as { threadId: string }).threadId) : null;
  // A friend streak whose conversation isn't in the list (blocked, deleted) has nothing to show.
  if (celebration.link.kind === "dm" && !thread) return null;

  return createPortal(
    <CelebrationScreen
      key={celebration.notification.id}
      days={celebration.link.days}
      body={celebration.notification.body}
      me={profile}
      friend={thread?.friend ?? null}
      onClose={close}
      onOpenChat={thread ? () => { close(); void selectDmThread(thread.id); } : undefined}
    />,
    document.body,
  );
}

type Person = Parameters<typeof Avatar>[0]["profile"];

function CelebrationScreen({
  days,
  body,
  me,
  friend,
  onClose,
  onOpenChat,
}: {
  days: number;
  body: string | null;
  me: Person;
  friend: Person | null;
  onClose: () => void;
  onOpenChat?: () => void;
}) {
  const level = streakLevel(days);
  const { flame, core } = STREAK_COLOURS[level];
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const friendName = friend ? displayName(friend) : null;
  const fileName = streakShareFileName(days, friendName);

  const myName = displayName(me);
  const myAvatar = safeImageUrl(me.avatar_url);
  const friendAvatar = friend ? safeImageUrl(friend.avatar_url) : null;

  // Draw the share picture as soon as the screen opens.
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    renderStreakShareImage({
      days,
      me: { name: myName, avatarUrl: myAvatar },
      friend: friendName ? { name: friendName, avatarUrl: friendAvatar } : null,
    })
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setImage({ blob, url });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [days, myName, myAvatar, friendName, friendAvatar]);

  useEffect(() => {
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const file = useMemo(() => (image ? new File([image.blob], fileName, { type: "image/png" }) : null), [image, fileName]);
  const canShareFile = useMemo(
    () => !!file && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] }),
    [file],
  );

  const save = () => {
    if (!image) return;
    const a = document.createElement("a");
    a.href = image.url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setStatus("Saved");
  };

  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: "My Disband streak" });
    } catch {
      // Closing the share sheet isn't an error worth showing.
    }
  };

  const copy = async () => {
    if (!image) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image.blob })]);
      setStatus("Copied");
    } catch {
      setStatus("Couldn't copy. Save it instead.");
    }
  };

  const heading = friend ? `${days}-day streak!` : `${days} days in a row!`;
  const subtitle = body ?? (friend ? `You and ${friendName} keep it going.` : "You keep showing up.");

  return (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <style>{`
        @keyframes streak-cel-in { from { opacity: 0; transform: translateY(16px) scale(.96) } to { opacity: 1; transform: none } }
        @keyframes streak-cel-flicker { 0%,100% { transform: scale(1) rotate(-2deg) } 50% { transform: scale(1.07) rotate(2deg) } }
        @keyframes streak-cel-ember { from { transform: translateY(0); opacity: .9 } to { transform: translateY(-160px); opacity: 0 } }
        @media (prefers-reduced-motion: reduce) { .streak-cel-anim { animation: none !important } }
      `}</style>
      <div
        className="streak-cel-anim relative flex w-full max-w-[760px] flex-col items-center gap-6 overflow-hidden rounded-2xl border border-white/10 bg-[#111118] p-6 text-center shadow-2xl sm:flex-row sm:items-stretch sm:text-left"
        style={{ animation: "streak-cel-in .32s cubic-bezier(.2,.8,.2,1)", boxShadow: `0 0 120px ${flame}33` }}
      >
        {/* Glow behind everything, in the streak's colour. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: `radial-gradient(circle at 30% 20%, ${flame}38, transparent 60%)` }}
        />

        {/* The picture to share. */}
        <div className="relative shrink-0">
          <div className="flex aspect-[9/16] h-[360px] max-h-[56vh] items-center justify-center overflow-hidden rounded-xl bg-black/40 ring-1 ring-white/10">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image.url} alt={`${heading} share picture`} className="h-full w-full object-cover" />
            ) : failed ? (
              <span className="px-4 text-[13px] text-white/60">The picture couldn&apos;t be made in this browser.</span>
            ) : (
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/20" style={{ borderTopColor: flame }} />
            )}
          </div>
        </div>

        <div className="relative flex min-w-0 flex-1 flex-col items-center sm:items-start">
          <div className="relative mb-3 mt-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <span
                key={i}
                aria-hidden
                className="streak-cel-anim absolute bottom-6 h-2 w-2 rounded-full"
                style={{
                  left: `${18 + i * 16}%`,
                  backgroundColor: core,
                  animation: `streak-cel-ember ${1.6 + (i % 3) * 0.4}s ease-out ${i * 0.35}s infinite`,
                }}
              />
            ))}
            <span className="streak-cel-anim block" style={{ animation: "streak-cel-flicker 1.4s ease-in-out infinite", filter: `drop-shadow(0 0 24px ${flame})` }}>
              <StreakFlame days={days} size={96} />
            </span>
          </div>

          <p className="text-[12px] font-bold uppercase tracking-[0.08em]" style={{ color: flame }}>
            {level > 0 ? `New milestone · Level ${level}` : "Streak started"}
          </p>
          <h2 className="mt-1 text-[34px] font-extrabold leading-tight text-white">{heading}</h2>
          <p className="mt-2 text-[15px] leading-6 text-white/70">{subtitle}</p>

          {friend && (
            <div className="mt-4 flex items-center gap-2">
              <Avatar profile={me} size="md" />
              <StreakFlame days={days} size={20} />
              <Avatar profile={friend} size="md" />
            </div>
          )}

          <p className="mt-5 text-[13px] text-white/50">Share the picture on Snapchat, Instagram or anywhere else.</p>
          <div className="mt-3 flex w-full flex-wrap justify-center gap-2 sm:justify-start">
            <button
              ref={primary}
              type="button"
              onClick={save}
              disabled={!image}
              className="h-10 rounded-lg px-4 text-[14px] font-semibold text-black transition-opacity disabled:opacity-50"
              style={{ backgroundColor: flame }}
            >
              Save image
            </button>
            {canShareFile && (
              <button type="button" onClick={() => void share()} className="h-10 rounded-lg bg-white/10 px-4 text-[14px] font-semibold text-white hover:bg-white/15">
                Share…
              </button>
            )}
            {typeof ClipboardItem !== "undefined" && (
              <button type="button" onClick={() => void copy()} disabled={!image} className="h-10 rounded-lg bg-white/10 px-4 text-[14px] font-semibold text-white hover:bg-white/15 disabled:opacity-50">
                Copy
              </button>
            )}
          </div>
          {status && <p className="mt-2 text-[12px] text-white/60" role="status">{status}</p>}

          <div className="mt-auto flex w-full justify-center gap-2 pt-6 sm:justify-end">
            {onOpenChat && friendName && (
              <button type="button" onClick={onOpenChat} className="h-9 rounded-lg px-3 text-[14px] font-medium text-white/80 hover:bg-white/10 hover:text-white">
                Message {friendName}
              </button>
            )}
            <button type="button" onClick={onClose} className="h-9 rounded-lg px-3 text-[14px] font-medium text-white/80 hover:bg-white/10 hover:text-white">
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
