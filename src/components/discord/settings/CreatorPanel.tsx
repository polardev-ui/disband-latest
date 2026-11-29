"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/contexts/AppContext";
import { getSupabaseClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { isTauri } from "@/lib/platform";
import { BadgeGlyph } from "@/lib/badge-icons";
import { SettingsSection } from "./SettingsPrimitives";
import { btn } from "@/components/modals/server-settings/ui";
import { useI18n } from "@/contexts/I18nContext";
import { friendlyMessage } from "@/lib/friendly-errors";

type Platform = "youtube" | "tiktok" | "twitch";
interface Connection { platform: Platform; handle: string | null; followers: number; refreshed_at: string }

const META: Record<Platform, { label: string; colour: string; noun: string }> = {
  youtube: { label: "YouTube", colour: "#ff0033", noun: "subscribers" },
  tiktok: { label: "TikTok", colour: "#25f4ee", noun: "followers" },
  twitch: { label: "Twitch", colour: "#9146ff", noun: "followers" },
};
const THRESHOLD = 2500;

/** The public profile a connected handle belongs to, so people can check it's theirs. */
function profileUrl(p: Platform, handle: string | null): string | null {
  if (!handle) return null;
  if (p === "tiktok") return handle.startsWith("@") ? `https://www.tiktok.com/@${encodeURIComponent(handle.slice(1))}` : null;
  if (p === "youtube") return handle.startsWith("@") ? `https://www.youtube.com/@${encodeURIComponent(handle.slice(1))}` : null;
  return /^[a-z0-9_]+$/i.test(handle) ? `https://www.twitch.tv/${handle}` : null;
}

export function compactCount(n: number): string {
  return new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Creator Program: connect platforms, see where you stand against the threshold. */
export function CreatorPanel() {
  const { t } = useI18n();
  const { user } = useApp();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [available, setAvailable] = useState<Record<Platform, boolean> | null>(null);
  const [busy, setBusy] = useState<Platform | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await getSupabaseClient().from("creator_connections").select("platform, handle, followers, refreshed_at").eq("user_id", user.id);
    setConnections((data as Connection[] | null) ?? []);
  }, [user]);

  useEffect(() => {
    void load();
    void apiFetch("/api/creator/connect").then((r) => r.json()).then((j: { platforms: Record<Platform, boolean> }) => setAvailable(j.platforms)).catch(() => setAvailable(null));
    const q = new URLSearchParams(window.location.search);
    const status = q.get("creator");
    if (status === "verified") setNote("Verified. Your Content Creator badge is live.");
    else if (status === "connected") setNote(`Connected. The badge unlocks at ${THRESHOLD.toLocaleString("en-GB")} followers.`);
    else if (status === "error") setNote(q.get("message") ?? "That didn't connect.");
  }, [load]);

  async function connect(p: Platform) {
    setBusy(p);
    setNote(null);
    try {
      const res = await apiFetch("/api/creator/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ platform: p }) });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!json.url) throw new Error(json.error ?? "Couldn't start the connection.");
      if (isTauri()) {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("plugin:opener|open_url", { url: json.url });
        setNote("Finish connecting in your browser, then come back.");
      } else {
        window.location.href = json.url;
      }
    } catch (err) {
      setNote(err instanceof Error ? friendlyMessage(err.message) : "Couldn't start the connection.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(p: Platform) {
    setBusy(p);
    await apiFetch(`/api/creator/connect?platform=${p}`, { method: "DELETE" });
    setBusy(null);
    void load();
  }

  const best = Math.max(0, ...connections.map((c) => c.followers));
  const verified = best >= THRESHOLD;

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-4 rounded-lg border border-border-subtle bg-bg-secondary p-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-bg-tertiary"><BadgeGlyph badgeKey="creator" size={26} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold text-header-primary">{verified ? t("You have the Content Creator badge") : t("Content Creator badge")}</p>
          <p className="mt-1 text-[14px] leading-5 text-text-muted">
            {verified
              ? t("It's on your profile and shows your follower count on hover.")
              : t("Connect a channel below. Once one platform passes {n} followers, the badge appears on your profile and shows your count on hover.", { n: THRESHOLD.toLocaleString("en-GB") })}
          </p>
          {!verified && best > 0 && (
            <div className="mt-3 max-w-sm">
              <div className="h-1.5 overflow-hidden rounded-full bg-bg-tertiary">
                <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(1, best / THRESHOLD) * 100}%` }} />
              </div>
              <p className="mt-1.5 text-[12px] tabular-nums text-text-muted">
                {t("{have} of {need} on your biggest platform", { have: best.toLocaleString("en-GB"), need: THRESHOLD.toLocaleString("en-GB") })}
              </p>
            </div>
          )}
        </div>
      </div>

      {note && <p role="status" className="rounded-md bg-bg-secondary px-3 py-2 text-[14px] text-text-normal">{note}</p>}

      <SettingsSection title={t("Your platforms")} description={t("We only read your public follower count and handle. You can disconnect at any time.")}>
        <ul className="divide-y divide-border-subtle">
          {(Object.keys(META) as Platform[]).map((p) => {
            const c = connections.find((x) => x.platform === p);
            const progress = c ? Math.min(1, c.followers / THRESHOLD) : 0;
            const ready = available?.[p];
            return (
              <li key={p} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: META[p].colour }} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-header-primary">{META[p].label}</p>
                  {c ? (
                    <>
                      <p className="text-[13px] text-text-muted">
                        {profileUrl(p, c.handle) ? (
                          <a href={profileUrl(p, c.handle)!} target="_blank" rel="noopener noreferrer" className="font-medium text-text-link hover:underline">{c.handle}</a>
                        ) : c.handle}
                        {" · "}{c.followers.toLocaleString("en-GB")} {META[p].noun}
                      </p>
                      <div className="mt-2 h-1.5 max-w-xs overflow-hidden rounded-full bg-bg-tertiary">
                        <div className="h-full rounded-full" style={{ width: `${progress * 100}%`, background: META[p].colour }} />
                      </div>
                    </>
                  ) : (
                    <p className="text-[13px] text-text-muted">{ready === false ? t("Not available yet") : t("Not connected")}</p>
                  )}
                </div>
                {c ? (
                  <button type="button" disabled={busy === p} onClick={() => void disconnect(p)} className={btn.secondary}>{t("Disconnect")}</button>
                ) : (
                  <button type="button" disabled={busy === p || ready === false} onClick={() => void connect(p)} className={btn.primary}>
                    {busy === p ? <LoadingDots size={6} className="mx-auto" /> : t("Connect")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </SettingsSection>
    </div>
  );
}
