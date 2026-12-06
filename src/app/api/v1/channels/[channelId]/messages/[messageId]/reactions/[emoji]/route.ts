import { NextRequest, NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { botJsonError } from "@/lib/bot-auth";
import { authenticateBotForBucket } from "@/lib/bot-gateway-guard";
import { resolveMessageId } from "@/lib/bot-ids";

type Params = { params: Promise<{ channelId: string; messageId: string; emoji: string }> };

function statusFor(error: { message?: string }): number {
  if (/not found/i.test(error.message ?? "")) return 404;
  if (/permission denied/i.test(error.message ?? "")) return 403;
  return botJsonError(error);
}

/** Who reacted with this emoji, earliest first (messages.read). `?limit=` 1–100. */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });
    const bot = await authenticateBotForBucket(request, service, "read");
    if (bot instanceof Response) return bot;

    const { channelId, messageId, emoji } = await params;

    const id = await resolveMessageId(service, messageId, channelId);
    if (!id) return NextResponse.json({ error: "Message not found" }, { status: 404 });

    const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get("limit") ?? 100) || 100, 1), 100);
    const { data, error } = await service.rpc("bot_list_reactions", {
      p_bot_id: bot.botId,
      p_channel_id: channelId,
      p_message_id: id,
      p_emoji: emoji,
      p_limit: limit,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: statusFor(error) });
    return NextResponse.json({ users: data ?? [] });
  } catch (err) {
    console.error("v1/channels/[channelId]/messages/[messageId]/reactions GET error", err);
    return NextResponse.json({ error: "Internal space error" }, { status: 500 });
  }
}

/** Add the bot's reaction (messages.react + add_reactions in that channel). */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });
    const bot = await authenticateBotForBucket(request, service, "write");
    if (bot instanceof Response) return bot;

    const { channelId, messageId, emoji } = await params;

    const id = await resolveMessageId(service, messageId, channelId);
    if (!id) return NextResponse.json({ error: "Message not found" }, { status: 404 });

    const { data, error } = await service.rpc("bot_add_reaction", {
      p_bot_id: bot.botId,
      p_channel_id: channelId,
      p_message_id: id,
      p_emoji: emoji,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: statusFor(error) });

    return NextResponse.json({ reaction: data });
  } catch (err) {
    console.error("v1/channels/[channelId]/messages/[messageId]/reactions PUT error", err);
    return NextResponse.json({ error: "Internal space error" }, { status: 500 });
  }
}

/** Remove the bot's own reaction. Idempotent: removing a missing reaction is fine. */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });
    const bot = await authenticateBotForBucket(request, service, "write");
    if (bot instanceof Response) return bot;

    const { channelId, messageId, emoji } = await params;

    const id = await resolveMessageId(service, messageId, channelId);
    if (!id) return NextResponse.json({ error: "Message not found" }, { status: 404 });

    const { data, error } = await service.rpc("bot_remove_reaction", {
      p_bot_id: bot.botId,
      p_channel_id: channelId,
      p_message_id: id,
      p_emoji: emoji,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: statusFor(error) });

    return NextResponse.json({ removed: data === true });
  } catch (err) {
    console.error("v1/channels/[channelId]/messages/[messageId]/reactions DELETE error", err);
    return NextResponse.json({ error: "Internal space error" }, { status: 500 });
  }
}
