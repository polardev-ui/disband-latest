"use client";

import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { invalidateBadges } from "@/lib/badge-store";
import { localDay, type StreakState } from "@/lib/streak";

/*
 Your own streak, for this tab. Counting is one call a day: touch_streak()
 on the first open of the day and when the tab comes back on a new day. On a
 day already counted, the server only reads.
*/

let owner: string | null = null;
let state: StreakState | null = null;
let countedDay: string | null = null;
let inflight: Promise<StreakState | null> | null = null;
const listeners = new Set<() => void>();

function set(next: StreakState | null) {
  state = next;
  for (const fn of listeners) fn();
}

/**
 * Count today for `userId` and refresh the cached streak. Without `force`, a
 * day that this tab has counted already costs nothing.
 */
export function touchStreak(userId: string, { force = false }: { force?: boolean } = {}): Promise<StreakState | null> {
  const day = localDay();
  if (owner !== userId) {
    owner = userId;
    countedDay = null;
    inflight = null;
    set(null);
  }
  if (!force && countedDay === day && state) return Promise.resolve(state);
  if (inflight) return inflight;
  const levelBefore = state?.level ?? null;
  inflight = (async () => {
    try {
      const { data, error } = await getSupabaseClient().rpc("touch_streak", {
        p_day: day,
        // Minutes ahead of UTC, so friend streaks count your messages by your own day.
        p_tz_offset: -new Date().getTimezoneOffset(),
      });
      if (error || !data || owner !== userId) return state;
      countedDay = day;
      const next = data as StreakState;
      set(next);
      // A new level changes the badge on your profile.
      if (levelBefore !== null && next.level !== levelBefore) invalidateBadges(userId);
      return next;
    } catch {
      return state;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Your streak, counting today the first time it's asked for. */
export function useStreak(userId: string | null | undefined): StreakState | null {
  const [value, setValue] = useState<StreakState | null>(owner === userId ? state : null);
  useEffect(() => {
    if (!userId) { setValue(null); return; }
    const sync = () => setValue(owner === userId ? state : null);
    listeners.add(sync);
    sync();
    void touchStreak(userId);
    return () => { listeners.delete(sync); };
  }, [userId]);
  return value;
}

/**
 * Counts the day while the app is open: on sign-in, and whenever the window
 * comes back on a day that hasn't been counted (a tab left open overnight).
 */
export function useStreakTracker(userId: string | null | undefined) {
  useEffect(() => {
    if (!userId) return;
    const touch = () => {
      if (document.visibilityState === "visible") void touchStreak(userId);
    };
    touch();
    document.addEventListener("visibilitychange", touch);
    window.addEventListener("focus", touch);
    // A window kept in front past midnight still counts the new day.
    const timer = window.setInterval(touch, 30 * 60_000);
    return () => {
      document.removeEventListener("visibilitychange", touch);
      window.removeEventListener("focus", touch);
      window.clearInterval(timer);
    };
  }, [userId]);
}
