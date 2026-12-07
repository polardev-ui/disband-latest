"use client";

import { useState } from "react";
import { useApp } from "@/contexts/AppContext";
import { apiFetch } from "@/lib/api";
import { BadgeArt } from "@/components/ui/BadgeArt";
import { StripeEmbeddedCheckout } from "@/components/subscription/StripeEmbeddedCheckout";
import { touchStreak, useStreak } from "@/lib/streak-store";
import {
  formatStreakDay,
  localDay,
  STREAK_COLOURS,
  STREAK_LEVELS,
  STREAK_RESTORE_CENTS,
  streakArtKey,
  streakLevel,
  type StreakRestoreOffer,
  type StreakState,
} from "@/lib/streak";
import { formatPrice } from "@/lib/shop";
import { SettingsSection } from "./SettingsPrimitives";

const PRICE = formatPrice(STREAK_RESTORE_CENTS);
const FLAME = "#ff7a45";

/** Settings → Streak: the run, the badge's levels and, after a missed day, the restore. */
export function StreakPanel() {
  const app = useApp();
  const userId = app.user?.id;
  const streak = useStreak(userId);
  if (!userId) return null;
  return <StreakPanelView userId={userId} streak={streak} />;
}

/** The panel for a given streak (null while it loads). */
export function StreakPanelView({ userId, streak }: { userId: string; streak: StreakState | null }) {
  // Kept once paying starts, so the restored streak (which has no offer any
  // more) still shows how the payment went.
  const [paying, setPaying] = useState<StreakRestoreOffer | null>(null);
  const offer = streak?.restore ?? paying;

  if (!streak) return <div className="h-40 animate-pulse rounded-xl bg-bg-secondary" />;

  return (
    <div>
      <Summary streak={streak} />
      {offer && <RestoreOffer offer={offer} userId={userId} onPaying={() => setPaying(offer)} />}
      <Levels streak={streak} />
      <p className="mt-6 text-[13px] leading-5 text-text-muted">
        A day counts when you open Disband on the web, the desktop app or your phone. Days go by your own
        time zone.
      </p>
    </div>
  );
}

function Summary({ streak }: { streak: StreakState }) {
  const next = streak.next_level_days;
  const previous = [...STREAK_LEVELS].reverse().find((d) => d <= streak.current) ?? 0;
  const progress = next ? Math.min(1, (streak.current - previous) / (next - previous)) : 1;
  // The flame burns hotter as today's run grows.
  const level = streakLevel(streak.current);
  const FLAME = STREAK_COLOURS[level].flame;
  return (
    <div className="mb-10 flex items-center gap-6 rounded-xl bg-bg-secondary p-6">
      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: `${FLAME}24` }}>
        <BadgeArt badgeKey={streakArtKey(level)} size={44} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-bold uppercase tracking-[0.06em] text-text-muted">Your streak</p>
        <p className="mt-1 text-[32px] font-extrabold leading-none text-header-primary">
          {streak.current} <span className="text-[16px] font-semibold text-text-muted">{streak.current === 1 ? "day" : "days"} in a row</span>
        </p>
        <p className="mt-2 text-[14px] text-text-muted">
          Best: {streak.best} {streak.best === 1 ? "day" : "days"}
          {streak.level > 0 && <> · Badge level {streak.level}</>}
        </p>
        {next ? (
          <div className="mt-3">
            <div className="h-2 overflow-hidden rounded-full bg-bg-tertiary" role="progressbar" aria-valuemin={previous} aria-valuemax={next} aria-valuenow={streak.current} aria-label={`${streak.current} of ${next} days to the next level`}>
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.round(progress * 100)}%`, backgroundColor: FLAME }} />
            </div>
            <p className="mt-1.5 text-[12px] text-text-muted">
              {next - streak.current} more {next - streak.current === 1 ? "day" : "days"} to {next} days
            </p>
          </div>
        ) : (
          <p className="mt-2 text-[13px] font-semibold" style={{ color: FLAME }}>A year in a row: the top level.</p>
        )}
      </div>
    </div>
  );
}

function Levels({ streak }: { streak: StreakState }) {
  return (
    <SettingsSection
      title="Streak badge"
      description="It shows on your profile from 7 days and keeps the highest level you reach, even if the streak ends."
    >
      <ol className="grid grid-cols-7 gap-px bg-border-subtle">
        {STREAK_LEVELS.map((days, i) => {
          const reached = streak.best >= days;
          return (
            <li key={days} className="flex flex-col items-center gap-1 bg-surface-raised px-1 py-4 text-center">
              <span className={reached ? "" : "opacity-30 grayscale"}><BadgeArt badgeKey={streakArtKey(i + 1)} size={24} /></span>
              <span className="text-[13px] font-bold text-header-primary">{days}</span>
              <span className="text-[11px] text-text-muted">Level {i + 1}</span>
            </li>
          );
        })}
      </ol>
    </SettingsSection>
  );
}

type Stage =
  | { kind: "offer" }
  | { kind: "starting" }
  | { kind: "paying"; clientSecret: string }
  | { kind: "waiting" }
  | { kind: "done"; days: number }
  | { kind: "slow" };

function RestoreOffer({ offer, userId, onPaying }: { offer: StreakRestoreOffer; userId: string; onPaying: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "offer" });
  const [error, setError] = useState<string | null>(null);
  const missedDay = formatStreakDay(addDays(offer.broken_last_day, 1));
  const lastChance = formatStreakDay(offer.until);
  const missed = offer.missed === 1 ? "the day you missed" : `the ${offer.missed} days you missed`;

  const start = async () => {
    setStage({ kind: "starting" });
    setError(null);
    try {
      const res = await apiFetch("/api/stripe/create-streak-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day: localDay() }),
      });
      const data = (await res.json()) as { clientSecret?: string; error?: string };
      if (!res.ok || !data.clientSecret) {
        setError(data.error ?? "Couldn't start the checkout.");
        setStage({ kind: "offer" });
        if (res.status === 409) void touchStreak(userId, { force: true });
        return;
      }
      onPaying();
      setStage({ kind: "paying", clientSecret: data.clientSecret });
    } catch {
      setError("Couldn't reach Disband. Check your connection and try again.");
      setStage({ kind: "offer" });
    }
  };

  // The webhook restores it, usually within a few seconds of paying.
  const waitForRestore = async () => {
    setStage({ kind: "waiting" });
    for (let i = 0; i < 15; i++) {
      const next = await touchStreak(userId, { force: true });
      if (next && !next.restore && next.current >= offer.restored_to) {
        setStage({ kind: "done", days: next.current });
        return;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    setStage({ kind: "slow" });
  };

  return (
    <SettingsSection title="Restore your streak">
      <div className="px-5 py-4">
        {stage.kind === "paying" ? (
          <>
            <p className="mb-3 text-[14px] font-semibold text-header-primary">
              Restore your {offer.streak}-day streak · {PRICE}
            </p>
            <StripeEmbeddedCheckout
              clientSecret={stage.clientSecret}
              onSuccess={() => void waitForRestore()}
              onCancel={() => setStage({ kind: "offer" })}
            />
          </>
        ) : stage.kind === "waiting" ? (
          <p className="text-[14px] text-text-normal">Payment received. Restoring your streak…</p>
        ) : stage.kind === "done" ? (
          <p className="text-[14px] text-text-normal">Your streak is back: {stage.days} days in a row.</p>
        ) : stage.kind === "slow" ? (
          <p className="text-[14px] text-text-normal">
            Payment received. Your streak will be restored in a moment; reopen this page to see it.
          </p>
        ) : (
          <>
            <p className="text-[14px] leading-5 text-text-normal">
              Your {offer.streak}-day streak ended when you missed {missedDay}. Restore it for {PRICE} and it comes
              back as {offer.restored_to} days, counting {missed}.
            </p>
            <p className="mt-1 text-[13px] text-text-muted">You can restore it until the end of {lastChance}.</p>
            {error && <p className="mt-2 text-[13px] text-text-danger">{error}</p>}
            <button
              type="button"
              disabled={stage.kind === "starting"}
              onClick={() => void start()}
              className="mt-4 inline-flex h-10 items-center rounded-lg px-4 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: FLAME }}
            >
              {stage.kind === "starting" ? "Opening checkout…" : `Restore for ${PRICE}`}
            </button>
          </>
        )}
      </div>
    </SettingsSection>
  );
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
