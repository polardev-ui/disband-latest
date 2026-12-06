import { NextRequest, NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { authenticateBot } from "@/lib/bot-auth";
import { checkBotRateLimit, botRateLimited } from "@/lib/bot-gateway-guard";
import { acquireBotWake, pollBotEvents } from "@/lib/bot-gateway-push";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

// bot_heartbeat writes only when the last check-in is 20 s old, and the sweep
// marks a bot offline after 3 minutes: calling it more often is wasted trips.
const HEARTBEAT_EVERY_MS = 20_000;
const heartbeats = new Map<string, number>();

export async function GET(request: NextRequest) {
  const bot = await authenticateBot(request);
  if (!bot) return NextResponse.json({ error: "Invalid bot token" }, { status: 401 });

  const service = getServiceSupabase();
  if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });

  // Polling means it's running: show it online (migration 0246).
  const now = Date.now();
  if (now - (heartbeats.get(bot.botId) ?? 0) >= HEARTBEAT_EVERY_MS) {
    if (heartbeats.size >= 5_000) heartbeats.clear();
    heartbeats.set(bot.botId, now);
    void service.rpc("bot_heartbeat", { p_bot_id: bot.botId }).then(() => undefined, () => undefined);
  }

  const requested = Number(request.nextUrl.searchParams.get("timeout") ?? 20);
  const timeoutMs = Math.min(Math.max(Number.isFinite(requested) ? requested : 20, 1), 20) * 1000;

  // Join the bot's wake-up topic first, so nothing queued while we read the
  // queue is missed (see bot-gateway-push.ts).
  const wake = acquireBotWake(service, bot.botId);
  try {
    const result = await pollBotEvents({
      take: async () => {
        const { data, error } = await service.rpc("take_bot_events", { p_bot_id: bot.botId, p_limit: 50 });
        return { events: (data as unknown[] | null) ?? null, error: Boolean(error) };
      },
      // Long-polls hold a worker up to 20s each: cap polls per bot so one
      // token cannot exhaust worker concurrency. A poll that finds events
      // returns at once and holds nothing, so only waiting polls count.
      holdGate: () => checkBotRateLimit(service, "gateway", bot.botId),
      wake,
      timeoutMs,
      signal: request.signal,
    });

    if (result.kind === "error") {
      return NextResponse.json({ error: "Event delivery unavailable." }, { status: 503 });
    }
    if (result.kind === "limited") return botRateLimited(result.retryAfterSeconds);
    if (result.kind === "events") return NextResponse.json({ events: result.events });
    return NextResponse.json({ events: [] });
  } finally {
    wake?.release();
  }
}
