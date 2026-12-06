import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { persistentRateLimitCheck } from "@/lib/auth-guard";
import {
  authenticateBot,
  botActorFromRow,
  botTokenFrom,
  hashBotToken,
  noteBotSeen,
  type BotActor,
  type BotRow,
} from "@/lib/bot-auth";

/**
 * Bot gateway rate guard.
 *
 * The v1 bot API previously had no throttling at all: the gateway holds a
 * worker for up to 20s per request with unlimited concurrency, and the list
 * endpoints serve up to 100 rows per call as fast as a token-holder can ask.
 * Bots are long-lived credentials that get pasted into servers and CI logs,
 * so a leaked token must not mean unbounded scraping or worker exhaustion.
 *
 * Limits (per bot unless noted), enforced persistently so they hold across
 * Cloudflare isolates, with the in-memory limiter as a burst pre-filter:
 * - gateway long-poll: 15/min (a 20s hold = ~3 req/min per connection)
 * - reads (list messages/members/channels): 120/min
 * - writes (send/create/rename/delete/leave): 60/min on top of the DB
 *   message-rate triggers
 * - invite creation: 10/min
 * - public invite lookup: 10/min per IP (codes are unguessable; this caps
 *   enumeration + protects the shared anon throttle inside bot_invite_info)
 * - bot registration: 10/day per owner (revoke/recreate loop = auth-user
 *   sprawl otherwise)
 */

export type BotBucket = "gateway" | "read" | "write" | "invite" | "register";

const BUCKET_LIMITS: Record<BotBucket, { max: number; windowSeconds: number }> = {
  gateway: { max: 15, windowSeconds: 60 },
  read: { max: 120, windowSeconds: 60 },
  write: { max: 60, windowSeconds: 60 },
  invite: { max: 10, windowSeconds: 60 },
  register: { max: 10, windowSeconds: 86400 },
};

export function botBucketKey(bucket: BotBucket, id: string): string {
  return `bot:${bucket}:${id}`;
}

export async function checkBotRateLimit(
  service: SupabaseClient | null,
  bucket: BotBucket,
  id: string,
): Promise<{ limited: boolean; retryAfterSeconds: number }> {
  const { max, windowSeconds } = BUCKET_LIMITS[bucket];
  const key = botBucketKey(bucket, id);

  // The in-memory pre-filter only spares the database from callers already
  // over the limit. It used to allow 20 a minute whatever the bucket, which
  // capped reads and writes far below the documented 120 and 60.
  const burst = rateLimit(key, max, windowSeconds * 1000);
  if (!burst.allowed) return { limited: true, retryAfterSeconds: burst.retryAfterSeconds };

  const hit = await persistentRateLimitCheck(service, [{ key, max, windowSeconds }]);
  if (hit) {
    return { limited: true, retryAfterSeconds: Math.min(windowSeconds, 60) };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

export function botRateLimited(retryAfterSeconds: number): Response {
  return tooManyRequests(retryAfterSeconds);
}

function invalidBotToken(): Response {
  return Response.json({ error: "Invalid bot token" }, { status: 401 });
}

// Set when bot_api_gate isn't in the database (migration 0303 not applied):
// use the two-step path without asking again for a while.
let gateMissingUntil = 0;

/** Test hook. */
export function resetBotGateState(): void {
  gateMissingUntil = 0;
}

/**
 * The token check and the bucket's rate limit in one database round trip
 * (bot_api_gate, migration 0303), where they were two in a row, ~95 ms each
 * from the functions' region. Same rules as authenticateBot followed by
 * checkBotRateLimit, the same counters (bot:<bucket>:<bot id>), and an
 * unknown or revoked token is refused before anything is counted.
 *
 * Returns the bot, or the response to send instead (401 or 429). Falls back
 * to those two calls if the function is missing or fails.
 */
export async function authenticateBotForBucket(
  request: NextRequest,
  service: SupabaseClient,
  bucket: BotBucket,
): Promise<BotActor | Response> {
  const token = botTokenFrom(request);
  if (!token) return invalidBotToken();
  const { max, windowSeconds } = BUCKET_LIMITS[bucket];

  if (Date.now() >= gateMissingUntil) {
    const tokenHash = hashBotToken(token);
    // The in-memory pre-filter, keyed by token since the bot isn't known yet.
    const burst = rateLimit(`bot:${bucket}:token:${tokenHash.slice(0, 32)}`, max, windowSeconds * 1000);
    if (!burst.allowed) return botRateLimited(burst.retryAfterSeconds);

    const { data, error } = await service.rpc("bot_api_gate", {
      p_token_hash: tokenHash,
      p_bucket: bucket,
      p_max: max,
      p_window_seconds: windowSeconds,
    });
    if (!error) {
      if (!data) return invalidBotToken();
      const bot = botActorFromRow(data as BotRow);
      noteBotSeen(service, bot.botId);
      return bot;
    }
    if (/rate limit exceeded/i.test(error.message ?? "")) {
      return botRateLimited(Math.min(windowSeconds, 60));
    }
    if (error.code === "PGRST202" || error.code === "42883") gateMissingUntil = Date.now() + 5 * 60_000;
  }

  const bot = await authenticateBot(request);
  if (!bot) return invalidBotToken();
  const gate = await checkBotRateLimit(service, bucket, bot.botId);
  if (gate.limited) return botRateLimited(gate.retryAfterSeconds);
  return bot;
}
