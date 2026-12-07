"use client";

import { BadgeArt } from "@/components/ui/BadgeArt";
import { STREAK_COLOURS, streakArtKey, streakLevel } from "@/lib/streak";

/** The streak flame, coloured for a run of `days`. */
export function StreakFlame({ days, size = 16, className }: { days: number; size?: number; className?: string }) {
  return (
    <span className={className} aria-hidden>
      <BadgeArt badgeKey={streakArtKey(streakLevel(days))} size={size} />
    </span>
  );
}

/** A friend streak in the DM list: the flame and the day count, in its colour. */
export function FriendStreakChip({ days, label }: { days: number; label: string }) {
  const { flame } = STREAK_COLOURS[streakLevel(days)];
  return (
    <span
      className="flex shrink-0 items-center gap-0.5 text-[12px] font-bold tabular-nums leading-none"
      style={{ color: flame }}
      title={label}
      aria-label={label}
    >
      <StreakFlame days={days} size={14} />
      {days}
    </span>
  );
}
