import { NextRequest, NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { authenticateBot, botJsonError } from "@/lib/bot-auth";
import { checkBotRateLimit, botRateLimited } from "@/lib/bot-gateway-guard";
import { normalizeEmbeds } from "@/lib/embeds";
import { normalizeComponents } from "@/lib/bot-commands";
import { resolveMessageId } from "@/lib/bot-ids";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  try {
    const bot = await authenticateBot(request);
    if (!bot) return NextResponse.json({ error: "Invalid bot token" }, { status: 401 });

    const { channelId } = await params;
    const search = request.nextUrl.searchParams;
    const limit = Math.min(Math.max(Number(search.get("limit") ?? 50) || 50, 1), 100);
    // Page by any one of these; each takes a message id or display_id.
    const anchors = (["before", "after", "around"] as const).filter((key) => search.get(key));
    if (anchors.length > 1) {
      return NextResponse.json({ error: "Use only one of before, after, or around" }, { status: 400 });
    }
    const anchor = anchors[0];

    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });

    const readGate = await checkBotRateLimit(service, "read", bot.botId);
    if (readGate.limited) return botRateLimited(readGate.retryAfterSeconds);

    let anchorId: string | null = null;
    if (anchor) {
      anchorId = await resolveMessageId(service, search.get(anchor) ?? "", channelId);
      if (!anchorId) return NextResponse.json({ messages: [] });
    }

    const { data: messages, error } = await service.rpc("bot_list_messages", {
      p_bot_id: bot.botId,
      p_channel_id: channelId,
      p_limit: limit,
      p_before_id: anchor === "before" ? anchorId : null,
      ...(anchor === "after" ? { p_after_id: anchorId } : {}),
      ...(anchor === "around" ? { p_around_id: anchorId } : {}),
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: botJsonError(error) });
    }

    return NextResponse.json({ messages: messages ?? [] });
  } catch (err) {
    console.error("v1/channels/[channelId]/messages GET error", err);
    return NextResponse.json({ error: "Internal space error" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  try {
    const bot = await authenticateBot(request);
    if (!bot) return NextResponse.json({ error: "Invalid bot token" }, { status: 401 });

    const { channelId } = await params;
    const body = (await request.json().catch(() => ({}))) as {
      content?: string;
      reply_to_id?: string | null;
      /** Discord-shaped embeds (up to 10); see src/lib/embeds.ts. */
      embeds?: unknown;
      /** Up to 5 rows of buttons; see src/lib/bot-commands.ts. */
      components?: unknown;
    };
    const embeds = normalizeEmbeds(body.embeds);
    if (!embeds.ok) return NextResponse.json({ error: embeds.error }, { status: 400 });
    const components = normalizeComponents(body.components);
    if (!components.ok) return NextResponse.json({ error: components.error }, { status: 400 });

    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Service not available" }, { status: 500 });

    const writeGate = await checkBotRateLimit(service, "write", bot.botId);
    if (writeGate.limited) return botRateLimited(writeGate.retryAfterSeconds);

    const { data: message, error } = await service.rpc("bot_send_message", {
      p_bot_id: bot.botId,
      p_channel_id: channelId,
      // Undefined would drop the argument, and Postgres then finds no such
      // function: every embed-only message failed with a 500.
      p_content: body.content ?? "",
      p_reply_to_id: body.reply_to_id ?? null,
      p_embeds: embeds.embeds.length ? embeds.embeds : null,
      p_components: components.value,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: botJsonError(error) });
    }

    return NextResponse.json({ message }, { status: 201 });
  } catch (err) {
    console.error("v1/channels/[channelId]/messages POST error", err);
    return NextResponse.json({ error: "Internal space error" }, { status: 500 });
  }
}
