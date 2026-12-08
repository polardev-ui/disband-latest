import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request-ip";

type Params = { params: Promise<{ id: string }> };
/** `assets`: Rich Presence image keys → CDN URLs, so "large_image": "map_dust2" can be shown. */
type AppInfo = { name: string; icon_url: string | null; assets?: Record<string, string> };

// Names rarely change; a per-instance cache keeps the desktop app from
// asking Discord again for every Rich Presence update.
const cache = new Map<string, { info: AppInfo | null; at: number }>();
const TTL_MS = 6 * 3600_000;
const CACHE_MAX = 2000;

function remember(id: string, info: AppInfo | null) {
  cache.delete(id);
  cache.set(id, { info, at: Date.now() });
  // Oldest first in a Map: drop from the front once full.
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * The name and icon behind a Rich Presence application id. Games that speak
 * Discord's protocol send only a numeric id; Discord publishes the name for
 * it. A Disband Link id resolves to the Link.
 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return reply(hit.info);

  // Only lookups we haven't cached count, so a running game never hits this.
  const limit = rateLimit(`rpc-app:${getClientIp(req) || "unknown"}`, 30, 60_000);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let info: AppInfo | null = null;
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    const supabase = getServiceSupabase();
    const { data } = supabase ? await supabase.from("oauth_links").select("name, icon_url, revoked_at").eq("id", id).maybeSingle() : { data: null };
    if (data && !data.revoked_at) info = { name: data.name, icon_url: data.icon_url };
  } else if (/^\d{15,22}$/.test(id)) {
    try {
      const res = await fetch(`https://discord.com/api/v10/applications/${id}/rpc`, { headers: { "User-Agent": "Disband (https://www.disband.dev)" } });
      if (res.ok) {
        const app = (await res.json()) as { name?: string; icon?: string | null };
        if (app.name) {
          const assets: Record<string, string> = {};
          const a = await fetch(`https://discord.com/api/v10/oauth2/applications/${id}/assets`, { headers: { "User-Agent": "Disband (https://www.disband.dev)" } }).catch(() => null);
          if (a?.ok) {
            for (const asset of ((await a.json()) as { id: string; name: string }[]).slice(0, 300)) {
              assets[asset.name] = `https://cdn.discordapp.com/app-assets/${id}/${asset.id}.png`;
            }
          }
          info = { name: app.name, icon_url: app.icon ? `https://cdn.discordapp.com/app-icons/${id}/${app.icon}.png?size=160` : null, assets };
        }
      }
    } catch {
      // Unknown or unreachable: the caller falls back to the process name.
    }
  } else {
    return NextResponse.json({ error: "Bad application id" }, { status: 400 });
  }
  remember(id, info);
  return reply(info);
}

function reply(info: AppInfo | null) {
  return NextResponse.json(info ?? { error: "Unknown application" }, {
    status: info ? 200 : 404,
    headers: { "Cache-Control": "public, max-age=21600" },
  });
}
