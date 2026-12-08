import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

export type BotScope =
  | "messages.read"
  | "messages.write"
  | "messages.delete"
  | "messages.react"
  | "members.read"
  | "members.kick"
  | "members.ban"
  | "members.timeout"
  | "channels.read"
  | "channels.manage"
  | "webhooks.manage"
  | "roles.manage"
  | "servers.read"
  | "servers.manage"
  | "audit.read";

export const BOT_SCOPES: BotScope[] = [
  "messages.read",
  "messages.write",
  "messages.delete",
  "messages.react",
  "members.read",
  "members.kick",
  "members.ban",
  "members.timeout",
  "channels.read",
  "channels.manage",
  "webhooks.manage",
  "roles.manage",
  "servers.read",
  "servers.manage",
  "audit.read",
];

export interface BotActor {
  botId: string;
  userId: string;
  ownerId: string;
  name: string;
  avatarUrl: string | null;
  scopes: string[];
}

export function hashBotToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isBotScope(value: string): value is BotScope {
  return (BOT_SCOPES as string[]).includes(value);
}

// last_seen_at drives "Connected" (seen in the last 2 minutes), so one write
// per bot every 30 s is plenty; it was one write per request.
const LAST_SEEN_EVERY_MS = 30_000;
const LAST_SEEN_MAX = 5_000;
const lastSeenWrites = new Map<string, number>();

/** Records that the bot is in use, at most once per 30 s per instance. */
export function noteBotSeen(service: SupabaseClient, botId: string): void {
  const now = Date.now();
  if (now - (lastSeenWrites.get(botId) ?? 0) < LAST_SEEN_EVERY_MS) return;
  if (lastSeenWrites.size >= LAST_SEEN_MAX) lastSeenWrites.clear();
  lastSeenWrites.set(botId, now);
  void service
    .from("bots")
    .update({ last_seen_at: new Date(now).toISOString() })
    .eq("id", botId)
    .then(() => {}, () => {});
}

/** Test hook: forget when each bot was last recorded as seen. */
export function resetBotSeen(): void {
  lastSeenWrites.clear();
}

/** The token from an `Authorization: Bot <token>` header, or null. */
export function botTokenFrom(request: Pick<NextRequest, "headers">): string | null {
  const header = request.headers.get("authorization");
  const token = header?.startsWith("Bot ") ? header.slice(4).trim() : null;
  return token || null;
}

export interface BotRow {
  id: string;
  user_id: string;
  owner_id: string;
  name: string;
  avatar_url: string | null;
  scopes: string[] | null;
}

export function botActorFromRow(row: BotRow): BotActor {
  return {
    botId: row.id,
    userId: row.user_id,
    ownerId: row.owner_id,
    name: row.name,
    avatarUrl: row.avatar_url,
    scopes: row.scopes ?? [],
  };
}

/**
 * Looks the token up on every call. Not cached: a reset token must stop
 * working at once on every instance, and the database functions check a
 * bot's revocation but not which token it currently has. Routes that also
 * take a rate limit should use authenticateBotForBucket, which does both in
 * one round trip.
 */
export async function authenticateBot(request: NextRequest): Promise<BotActor | null> {
  const token = botTokenFrom(request);
  if (!token) return null;

  const service = getServiceSupabase();
  if (!service) return null;

  const { data } = await service
    .from("bots")
    .select("id, user_id, owner_id, name, avatar_url, scopes, revoked_at")
    .eq("token_hash", hashBotToken(token))
    .maybeSingle();

  if (!data || data.revoked_at) return null;

  noteBotSeen(service, data.id);
  return botActorFromRow(data);
}

export function botJsonError(error: { message?: string } | null | undefined): number {
  const msg = error?.message ?? "";
  if (/^Invalid|is required|too many|Reply target/.test(msg)) return 400;
  if (/highest role|cannot give it|cannot change|cannot edit|cannot delete|cannot be given/.test(msg)) return 403;
  if (/revoked|not a member|does not have|permission|read-only|restricted|Only the/.test(msg)) return 403;
  // The docs promise 404 for anything missing or out of sight; this was 400.
  if (/not found/i.test(msg)) return 404;
  if (/content is required|too long|invalid|expired|already been used/.test(msg)) return 400;
  if (/too quickly|rate limit/.test(msg)) return 429;
  return 500;
}
