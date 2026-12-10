"use client";

import { useCallback, useEffect, useState } from "react";
import { Ghost } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";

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

/** The ghost in the DM header: opens the Secret Chat menu. */
export function SecretDmMenuButton() {
  return (
    <button
      type="button"
      title="Secret Chat"
      aria-label="Secret Chat"
      onClick={() => window.dispatchEvent(new Event(SECRET_DM_MENU_EVENT))}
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
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const open = () => setMenuOpen((o) => !o);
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

  const choose = async (next: SecretMode) => {
    setMenuOpen(false);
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
    // Stacks above the chat header (z-30) that follows it, so the menu is
    // never painted under the header's search field.
    <div className="relative z-40">
      {mode !== "off" && (
        <div className="flex items-center gap-2 border-b border-white/5 bg-violet-500/10 px-4 py-1.5 text-xs text-violet-200">
          <Ghost className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {who} turned on Secret Chat · {describe(mode)}. Messages disappear; they are not encrypted.
          </span>
          <button type="button" className="shrink-0 underline-offset-2 hover:underline" onClick={() => setMenuOpen((o) => !o)}>
            Change
          </button>
        </div>
      )}
      {menuOpen && (
        <div role="menu" className="absolute right-3 top-[calc(100%+60px)] w-60 rounded-lg border border-white/10 bg-[#1e1f22] p-1 text-sm shadow-xl">
          <div className="px-3 py-2 text-xs text-white/50">Secret Chat: delete messages</div>
          {(Object.keys(SECRET_MODE_LABEL) as SecretMode[]).map((m) => (
            <button
              key={m}
              role="menuitemradio"
              aria-checked={mode === m}
              type="button"
              onClick={() => void choose(m)}
              className={`flex w-full rounded px-3 py-1.5 text-left hover:bg-white/5 ${mode === m ? "text-violet-300" : "text-white/80"}`}
            >
              {m === "off" ? "Turn off Secret Chat" : SECRET_MODE_LABEL[m]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
