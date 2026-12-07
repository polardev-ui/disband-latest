"use client";

import { useEffect, useMemo, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { FRIEND_STREAK_SHOWN_FROM, liveFriendStreak, localDay } from "@/lib/streak";

/*
 Friend streaks for the DM list. The DM threads already come with their
 streak columns (select *), but the list only reloads now and then, so this
 keeps a small cache of fresher counts:

  - when a message lands in the open chat and that pair hasn't counted today
    yet (once today has counted nothing can change until tomorrow),
  - when the window comes back to the front, at most every five minutes,
  - when a streak notification arrives (the milestone screen calls in).

 Each refresh is one small select of four columns.
*/

type StreakRow = { id: string; streak_count: number | null; streak_best: number | null; streak_day: string | null };

const fresh = new Map<string, StreakRow>();
const listeners = new Set<() => void>();
let lastFull = 0;

function emit() {
  for (const fn of listeners) fn();
}

/** Re-read streaks: for the given threads, or all of yours with one going. */
export async function refreshFriendStreaks(userId: string, threadIds?: string[]): Promise<void> {
  try {
    let query = getSupabaseClient().from("dm_threads").select("id, streak_count, streak_best, streak_day");
    if (threadIds?.length) {
      query = query.in("id", threadIds);
    } else {
      lastFull = Date.now();
      query = query.or(`user_a.eq.${userId},user_b.eq.${userId}`).gt("streak_count", 0);
    }
    const { data, error } = await query;
    if (error || !data) return;
    for (const row of data as StreakRow[]) fresh.set(row.id, row);
    emit();
  } catch {
    // The list keeps the counts it had.
  }
}

/** The freshest streak row this tab has for a thread, if any. */
export function cachedFriendStreak(threadId: string): StreakRow | undefined {
  return fresh.get(threadId);
}

type ThreadLike = { id: string; streak_count?: number | null; streak_best?: number | null; streak_day?: string | null };

/**
 * Live streak days per thread id, only for streaks long enough to show in the
 * list (3 days and up). `activeThreadId` and `activeMessageCount` let a new
 * message in the open chat pick up the day it completes.
 */
export function useFriendStreaks(
  userId: string | null | undefined,
  threads: ThreadLike[],
  activeThreadId: string | null,
  activeMessageCount: number,
): Map<string, number> {
  const [version, setVersion] = useState(0);
  const [today, setToday] = useState(() => localDay());

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    listeners.add(bump);
    return () => { listeners.delete(bump); };
  }, []);

  // Coming back to the window: a new day, and maybe new counts.
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setToday(localDay());
      if (Date.now() - lastFull > 5 * 60_000) void refreshFriendStreaks(userId);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const timer = window.setInterval(onVisible, 10 * 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(timer);
    };
  }, [userId]);

  // A message in the open chat may finish today's day for that pair. Waits a
  // moment so the database trigger has run, and skips pairs already counted.
  useEffect(() => {
    if (!userId || !activeThreadId || activeMessageCount === 0) return;
    const thread = threads.find((t) => t.id === activeThreadId);
    if (!thread) return;
    const row = fresh.get(activeThreadId) ?? thread;
    if (row.streak_day && row.streak_day >= localDay()) return;
    const timer = window.setTimeout(() => void refreshFriendStreaks(userId, [activeThreadId]), 1500);
    return () => window.clearTimeout(timer);
    // `threads` changes identity often; the id and count are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, activeThreadId, activeMessageCount]);

  return useMemo(() => {
    const out = new Map<string, number>();
    for (const t of threads) {
      const row = fresh.get(t.id) ?? t;
      const days = liveFriendStreak(row, today);
      if (days >= FRIEND_STREAK_SHOWN_FROM) out.set(t.id, days);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, today, version]);
}
