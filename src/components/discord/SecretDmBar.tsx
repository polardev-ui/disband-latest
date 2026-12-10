"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Ghost } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { OVERLAY_Z, handleTopmostEscape, pushEscapeHandler } from "@/lib/overlay";

/**
 * Secret DMs on web and desktop (migration 0311). Messages disappear: this is
 * not end-to-end encryption. Shows the banner and system line, lets either
 * person change the mode, and reports "leave" when you close or switch the
 * chat, hide the tab or close the window.
 */
export type SecretMode = "off" | "leave" | "1d" | "2d" | "7d";

export const SECRET_MODE_LABEL: Record<SecretMode, string> = {
  off: "Off",
  leave: "When you leave the chat",
  "1d": "After 1 day",
  "2d": "After 2 days",
  "7d": "After 1 week",
};

function describe(mode: SecretMode): string {
  return mode === "leave" ? "messages disappear when you leave" : `messages disappear ${SECRET_MODE_LABEL[mode].toLowerCase()}`;
}

const SECRET_DM_MENU_EVENT = "disband:secret-dm-menu";
const MENU_WIDTH = 240;

/** Where the menu opens: just under the control that opened it. */
type MenuAnchor = { top: number; left: number };

function anchorBelow(el: Element): MenuAnchor {
  const r = el.getBoundingClientRect();
  // Line the menu up with the control's left edge, kept inside the window.
  const left = Math.max(8, Math.min(r.left, window.innerWidth - MENU_WIDTH - 8));
  return { top: r.bottom + 8, left };
}

/** The ghost in the DM header: opens the Secret Chat menu. */
export function SecretDmMenuButton() {
  return (
    <button
      type="button"
      title="Secret Chat"
      aria-label="Secret Chat"
      aria-haspopup="menu"
      onClick={(e) =>
        window.dispatchEvent(new CustomEvent<MenuAnchor>(SECRET_DM_MENU_EVENT, { detail: anchorBelow(e.currentTarget) }))
      }
      className="rounded-md p-1.5 text-white/60 hover:bg-white/5 hover:text-white"
    >
      <Ghost className="h-5 w-5" aria-hidden />
    </button>
  );
}

/** Fired after a leave so cached messages for the thread are dropped. */
export const SECRET_DM_LEFT_EVENT = "disband:secret-dm-left";

export function SecretDmBar({
  threadId,
  currentUserId,
  friendName,
}: {
  threadId: string;
  currentUserId?: string;
  friendName: string;
}) {
  const [mode, setMode] = useState<SecretMode>("off");
  const [setBy, setSetBy] = useState<string | null>(null);
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);

  useEffect(() => {
    const open = (e: Event) => {
      const at = (e as CustomEvent<MenuAnchor>).detail;
      setMenuAt((cur) => (cur ? null : at));
    };
    window.addEventListener(SECRET_DM_MENU_EVENT, open);
    return () => window.removeEventListener(SECRET_DM_MENU_EVENT, open);
  }, []);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return;
    const { data } = await sb.from("dm_threads").select("secret_mode, secret_set_by").eq("id", threadId).maybeSingle();
    const row = data as { secret_mode?: SecretMode; secret_set_by?: string | null } | null;
    if (row) {
      setMode(row.secret_mode ?? "off");
      setSetBy(row.secret_set_by ?? null);
    }
  }, [threadId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  // Leave: switching chat or unmounting, the tab being hidden, the window closing.
  useEffect(() => {
    const leave = () => {
      const sb = getSupabaseClient();
      if (!sb) return;
      void sb.rpc("dm_secret_leave", { p_thread: threadId }).then(() => {
        window.dispatchEvent(new CustomEvent(SECRET_DM_LEFT_EVENT, { detail: { threadId } }));
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [threadId]);

  useEffect(() => {
    if (!menuAt) return;
    const pop = pushEscapeHandler(() => setMenuAt(null));
    const onKey = (e: KeyboardEvent) => void handleTopmostEscape(e);
    window.addEventListener("keydown", onKey);
    return () => {
      pop();
      window.removeEventListener("keydown", onKey);
    };
  }, [menuAt]);

  const choose = async (next: SecretMode) => {
    setMenuAt(null);
    const sb = getSupabaseClient();
    if (!sb) return;
    const { error } = await sb.rpc("dm_set_secret_mode", { p_thread: threadId, p_mode: next });
    if (!error) {
      setMode(next);
      setSetBy(currentUserId ?? null);
    }
  };

  const who = setBy && setBy === currentUserId ? "You" : friendName;

  return (
    <div className="relative">
      {mode !== "off" && (
        <div className="flex items-center gap-2 border-b border-white/5 bg-violet-500/10 px-4 py-1.5 text-xs text-violet-200">
          <Ghost className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {who} turned on Secret Chat · {describe(mode)}. Messages disappear; they are not encrypted.
          </span>
          <button type="button" className="shrink-0 underline-offset-2 hover:underline" aria-haspopup="menu" onClick={(e) => { const at = anchorBelow(e.currentTarget); setMenuAt((cur) => (cur ? null : at)); }}>
            Change
          </button>
        </div>
      )}
      {menuAt && createPortal(
        // Portalled, so neither the chat header nor the message list can
        // paint over it; styled like the header's other menus.
        <div className="fixed inset-0" style={{ zIndex: OVERLAY_Z.contextMenu }}>
          <button type="button" tabIndex={-1} aria-label="Close menu" className="absolute inset-0 cursor-default" onClick={() => setMenuAt(null)} />
          <div
            role="menu"
            aria-label="Secret Chat"
            className="menu-pop absolute origin-top-left rounded-xl border border-border-subtle bg-bg-floating px-1.5 py-1.5 shadow-[var(--elevation-high)]"
            style={{ top: menuAt.top, left: menuAt.left, width: MENU_WIDTH }}
          >
            <div className="flex items-center gap-1.5 px-2 pb-1.5 pt-1 text-[12px] font-semibold text-text-muted">
              <Ghost className="h-3.5 w-3.5" aria-hidden />
              Delete messages
            </div>
            {(Object.keys(SECRET_MODE_LABEL) as SecretMode[]).map((m) => (
              <button
                key={m}
                role="menuitemradio"
                aria-checked={mode === m}
                type="button"
                onClick={() => void choose(m)}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[14px] font-medium text-interactive-normal hover:bg-interactive-hover hover:text-interactive-active"
              >
                {m === "off" ? "Never (Secret Chat off)" : SECRET_MODE_LABEL[m]}
                <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 ${mode === m ? "border-brand" : "border-current"}`}>
                  {mode === m && <span className="h-2 w-2 rounded-full bg-brand" />}
                </span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
