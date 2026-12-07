/*
 The daily streak: days in a row someone has opened Disband on any device.
 Counted on the server (touch_streak, migration 0306) by the person's own
 calendar day. Shared by the client store, the settings panel and the
 checkout route.
*/

/** The days each badge level is reached at, level 1 first. Matches streak_levels(). */
export const STREAK_LEVELS = [7, 30, 60, 90, 100, 180, 365] as const;

/** What restoring a broken streak costs, in US cents. */
export const STREAK_RESTORE_CENTS = 99;

/** How many days after the missed day a broken streak can still be restored. */
export const STREAK_RESTORE_DAYS = 3;

export interface StreakRestoreOffer {
  /** The run that broke. */
  streak: number;
  /** Days missed between it and the run since (1 to 3). */
  missed: number;
  broken_start: string;
  broken_last_day: string;
  /** The last day (yyyy-mm-dd) it can be restored on. */
  until: string;
  /** The streak after restoring: the old run, the missed days and the run since. */
  restored_to: number;
}

export interface StreakState {
  current: number;
  best: number;
  /** Badge level from the best run: 0 below a week, up to 7 at a year. */
  level: number;
  /** The next level's day count, or null past a year. */
  next_level_days: number | null;
  run_start: string | null;
  last_day: string | null;
  /** The day the server counted this as (yyyy-mm-dd). */
  today: string;
  restore: StreakRestoreOffer | null;
}

/** Today's date where the person is, as yyyy-mm-dd. */
export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** A yyyy-mm-dd string, or null. Used to check the day a request sends. */
export function isDayString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** "Level 3 · 60 days in a row" for the badge's tooltip. */
export function streakBadgeDetail(level: number, days: number): string {
  return `Level ${level} · ${days} days in a row`;
}

/** "Tuesday 9 December" for a yyyy-mm-dd day, in UK style. */
export function formatStreakDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/**
 * The flame's colours, level 0 (under a week) to 7 (a year): it burns
 * hotter as the streak grows. Matches the streak* emblems in BadgeArt.tsx,
 * which the native apps get from scripts/generate-badge-art.mjs.
 */
export const STREAK_COLOURS = [
  { flame: "#ff9f43", core: "#ffe29a" },
  { flame: "#ff7a45", core: "#ffd166" },
  { flame: "#f5455c", core: "#ffc4a3" },
  { flame: "#e83e8c", core: "#ffc2df" },
  { flame: "#a259ff", core: "#e4d2ff" },
  { flame: "#3d8bff", core: "#c6e0ff" },
  { flame: "#19c3b3", core: "#c9fff5" },
  { flame: "#ffc233", core: "#fff8dc" },
] as const;

/** The streak flame on its 24px grid (BadgeArt's streak emblems), for drawing it on a canvas. */
export const FLAME_PATH = "M12 1c1 4 7 6 7 13a7 7 0 0 1-14 0c0-3 2-6 4-7 0 2 1 3 2 3-1-4 0-7 1-9Z";
export const FLAME_CORE_PATH = "M12 10.5c2 2 3.5 4 3.5 6.5a3.5 3.5 0 0 1-7 0c0-1.8 1-3 2-4 .3 1 .8 1.5 1.3 1.5-.3-1.5-.2-2.8.2-4Z";

/** The level a run of `days` reaches: 0 under a week, 7 at a year. Matches streak_level(). */
export function streakLevel(days: number): number {
  return STREAK_LEVELS.filter((d) => d <= days).length;
}

/** The emblem for a level: "streak0" … "streak7" ("streak" is level 1, the badge's own key). */
export function streakArtKey(level: number): string {
  const l = Math.max(0, Math.min(7, Math.floor(level)));
  return l === 1 ? "streak" : `streak${l}`;
}

/** Friend streaks show in the DM list from this many days. */
export const FRIEND_STREAK_SHOWN_FROM = 3;

/** The friend-streak days celebrated with a notification and an image. Matches friend_streak_milestones(). */
export const FRIEND_STREAK_MILESTONES = [3, ...STREAK_LEVELS] as const;

/**
 * A DM thread's streak as the list shows it: the count while it's alive
 * (the pair's last day was today or yesterday), else 0.
 */
export function liveFriendStreak(
  thread: { streak_count?: number | null; streak_day?: string | null },
  today = localDay(),
): number {
  const count = thread.streak_count ?? 0;
  if (!count || !thread.streak_day) return 0;
  const yesterday = localDay(new Date(Date.parse(`${today}T12:00:00`) - 86_400_000));
  return thread.streak_day >= yesterday ? count : 0;
}

/** What a `streak:` notification link points at: your own streak, or one with a friend. */
export type StreakLink = { kind: "me"; days: number } | { kind: "dm"; threadId: string; days: number };

export function parseStreakLink(link: string | null | undefined): StreakLink | null {
  if (!link?.startsWith("streak:")) return null;
  const parts = link.split(":");
  if (parts[1] === "me" && parts.length === 3) {
    const days = Number(parts[2]);
    return Number.isInteger(days) && days > 0 ? { kind: "me", days } : null;
  }
  if (parts[1] === "dm" && parts.length === 4) {
    const days = Number(parts[3]);
    return parts[2] && Number.isInteger(days) && days > 0 ? { kind: "dm", threadId: parts[2], days } : null;
  }
  return null;
}
