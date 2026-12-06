import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

/**
 * Push wake-ups for the bot gateway's long poll.
 *
 * The gateway used to read the queue, sleep 1.5 s and read again, so an event
 * waited ~750 ms on average (up to 1.5 s) before a bot saw it. Migration 0298
 * adds a trigger that broadcasts an empty `wake` on the private Realtime topic
 * `bot-events:<bot_id>` whenever events are queued for that bot. The gateway
 * listens there and reads the queue as soon as one arrives.
 *
 * The queue in the database stays the only source of events, and
 * take_bot_events still decides what a bot may see: a wake-up carries no
 * data. No realtime.messages policy matches these topics, so only the
 * service role can join them.
 *
 * Polling remains as the fallback: every 1.5 s, as before, until this
 * instance has received a wake-up (proof the trigger is live), then every
 * 3 s. If Realtime can't be reached the poll behaves exactly as it used to.
 */

/** Poll interval with no push (unchanged from the old loop). */
export const BOT_GATEWAY_POLL_MS = 1500;
/** Poll interval once wake-ups are known to arrive: only a safety net. */
export const BOT_GATEWAY_PUSH_FALLBACK_MS = 3000;
/** How long a bot's topic stays joined after its last poll ends. */
const LINGER_MS = 15_000;
/** Give up on joining after this long and keep polling. */
const SUBSCRIBE_TIMEOUT_MS = 5_000;
/** After a failed join, don't try Realtime again for this long. */
const FAILURE_BACKOFF_MS = 60_000;

export function botWakeTopic(botId: string): string {
  return `bot-events:${botId}`;
}

export interface WakeSubscription {
  /** Counter that moves on every wake-up; read it before reading the queue. */
  seq(): number;
  /** True once wake-ups are known to arrive (relax the fallback poll). */
  live(): boolean;
  /** Resolves on a wake-up after `sinceSeq`, after `ms`, or on abort. */
  wait(sinceSeq: number, ms: number, signal?: AbortSignal): Promise<void>;
  release(): void;
}

interface Entry {
  channel: RealtimeChannel | null;
  service: SupabaseClient;
  seq: number;
  subscribed: boolean;
  waiters: Set<() => void>;
  refs: number;
  linger: ReturnType<typeof setTimeout> | null;
  joinTimer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
let pushConfirmed = false;
let disabledUntil = 0;

function wakeAll(entry: Entry) {
  entry.seq += 1;
  const waiters = [...entry.waiters];
  entry.waiters.clear();
  for (const resolve of waiters) resolve();
}

function drop(botId: string, entry: Entry) {
  if (entries.get(botId) === entry) entries.delete(botId);
  if (entry.linger) clearTimeout(entry.linger);
  if (entry.joinTimer) clearTimeout(entry.joinTimer);
  entry.linger = entry.joinTimer = null;
  entry.subscribed = false;
  const channel = entry.channel;
  entry.channel = null;
  if (channel) void entry.service.removeChannel(channel).catch(() => undefined);
  // Anyone still waiting falls back to the poll interval.
  wakeAll(entry);
}

function fail(botId: string, entry: Entry) {
  disabledUntil = Date.now() + FAILURE_BACKOFF_MS;
  drop(botId, entry);
}

function unref(timer: ReturnType<typeof setTimeout>) {
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

function open(service: SupabaseClient, botId: string): Entry {
  const entry: Entry = {
    channel: null,
    service,
    seq: 0,
    subscribed: false,
    waiters: new Set(),
    refs: 0,
    linger: null,
    joinTimer: null,
  };
  entries.set(botId, entry);
  try {
    const channel = service.channel(botWakeTopic(botId), { config: { private: true } });
    entry.channel = channel;
    channel.on("broadcast", { event: "wake" }, () => {
      pushConfirmed = true;
      wakeAll(entry);
    });
    entry.joinTimer = unref(setTimeout(() => {
      if (!entry.subscribed) fail(botId, entry);
    }, SUBSCRIBE_TIMEOUT_MS));
    channel.subscribe((status) => {
      if (entries.get(botId) !== entry) return;
      if (status === "SUBSCRIBED") {
        if (entry.joinTimer) clearTimeout(entry.joinTimer);
        entry.joinTimer = null;
        entry.subscribed = true;
        // Events queued between the first read and the join sent their
        // wake-up before anyone listened: read the queue once more.
        wakeAll(entry);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        fail(botId, entry);
      } else if (status === "CLOSED") {
        drop(botId, entry);
      }
    });
  } catch {
    fail(botId, entry);
  }
  return entry;
}

/**
 * Joins (or shares) the bot's wake-up topic for one poll. Returns null when
 * push is switched off or Realtime recently failed: poll as before.
 */
export function acquireBotWake(service: SupabaseClient, botId: string): WakeSubscription | null {
  if (process.env.BOT_GATEWAY_PUSH === "off") return null;
  if (Date.now() < disabledUntil) return null;

  let entry = entries.get(botId);
  if (!entry) entry = open(service, botId);
  if (!entries.has(botId)) return null; // failed synchronously
  entry.refs += 1;
  if (entry.linger) {
    clearTimeout(entry.linger);
    entry.linger = null;
  }

  const held = entry;
  let released = false;
  return {
    seq: () => held.seq,
    live: () => held.subscribed && pushConfirmed,
    wait(sinceSeq, ms, signal) {
      if (held.seq !== sinceSeq || signal?.aborted || ms <= 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", done);
          held.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        signal?.addEventListener("abort", done, { once: true });
        held.waiters.add(done);
      });
    },
    release() {
      if (released) return;
      released = true;
      held.refs -= 1;
      if (held.refs > 0 || entries.get(botId) !== held) return;
      // Keep the topic joined a little: a bot polls again right after each
      // reply, and re-joining every time would cost a round trip.
      held.linger = unref(setTimeout(() => {
        if (held.refs === 0) drop(botId, held);
      }, LINGER_MS));
    },
  };
}

export type BotPollResult =
  | { kind: "events"; events: unknown[] }
  | { kind: "empty" }
  | { kind: "error" }
  | { kind: "limited"; retryAfterSeconds: number };

/**
 * One long poll. Reads the queue at once, so a busy bot never waits or counts
 * against the hold limit; only a poll that is about to wait asks `holdGate`.
 * Then waits for a wake-up (or the fallback interval) and reads again, until
 * events arrive or `timeoutMs` passes.
 */
export async function pollBotEvents(opts: {
  take: () => Promise<{ events: unknown[] | null; error: boolean }>;
  holdGate: () => Promise<{ limited: boolean; retryAfterSeconds: number }>;
  wake: WakeSubscription | null;
  timeoutMs: number;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<BotPollResult> {
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.timeoutMs;
  const { wake, signal } = opts;

  let seq = wake?.seq() ?? 0;
  let read = await opts.take();
  if (read.error) return { kind: "error" };
  if (read.events?.length) return { kind: "events", events: read.events };

  const gate = await opts.holdGate();
  if (gate.limited) return { kind: "limited", retryAfterSeconds: gate.retryAfterSeconds };

  while (now() < deadline && !signal?.aborted) {
    const interval = wake?.live() ? BOT_GATEWAY_PUSH_FALLBACK_MS : BOT_GATEWAY_POLL_MS;
    const ms = Math.min(interval, deadline - now());
    if (wake) await wake.wait(seq, ms, signal);
    else await sleep(ms, signal);
    if (signal?.aborted) break;

    seq = wake?.seq() ?? 0;
    read = await opts.take();
    if (read.error) return { kind: "error" };
    if (read.events?.length) return { kind: "events", events: read.events };
  }
  return { kind: "empty" };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Test hook: forget joined topics and learned state. */
export function resetBotWakeState(): void {
  for (const [botId, entry] of [...entries]) drop(botId, entry);
  pushConfirmed = false;
  disabledUntil = 0;
}
