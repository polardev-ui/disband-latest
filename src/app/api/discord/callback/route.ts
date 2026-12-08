import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  DISCORD_OAUTH_COOKIE,
  assignGuildRole,
  ensureGuildRole,
  exchangeCode,
  fetchDiscordUser,
  isAllowedDiscordGuild,
  verifyOAuthCookie,
  verifyOAuthState,
} from "@/lib/discord";
import { PUBLIC_ENV } from "@/lib/public-env";

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function backTo(guild: string, params: Record<string, string>): NextResponse {
  const url = new URL(`${PUBLIC_ENV.webAppUrl}/discord-connect`);
  url.searchParams.set("guild", guild);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url);
  res.cookies.set(DISCORD_OAUTH_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/discord/callback",
    maxAge: 0,
  });
  return res;
}

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const code = query.get("code") ?? "";
  const state = query.get("state") ?? "";

  const payload = await verifyOAuthState(state);
  const rawCookie = readCookie(req, DISCORD_OAUTH_COOKIE);
  const cookiePayload = rawCookie ? await verifyOAuthCookie(rawCookie) : null;

  if (
    !code ||
    !payload ||
    !cookiePayload ||
    !isAllowedDiscordGuild(payload.guild) ||
    cookiePayload.userId !== payload.userId ||
    cookiePayload.guild !== payload.guild ||
    !safeEqual(cookiePayload.nonce, payload.nonce)
  ) {
    return backTo(payload?.guild ?? "", { error: "connect-failed" });
  }

  try {
    const accessToken = await exchangeCode(code);
    const discordUser = await fetchDiscordUser(accessToken);

    const supabase = getServiceSupabase();
    if (!supabase) throw new Error("Service not available");

    const [{ data: profile }, { data: existingLink }] = await Promise.all([
      supabase
        .from("profiles")
        .select("username, display_name")
        .eq("id", payload.userId)
        .maybeSingle(),
      supabase
        .from("discord_links")
        .select("role_id, guild_id")
        .eq("user_id", payload.userId)
        .maybeSingle(),
    ]);

    const roleName = (
      profile?.display_name?.trim() ||
      profile?.username?.trim() ||
      discordUser.username
    ).slice(0, 32);

    const trackedRoleId =
      existingLink?.guild_id === payload.guild && typeof existingLink.role_id === "string"
        ? existingLink.role_id
        : null;

    const role = await ensureGuildRole(payload.guild, roleName, { existingRoleId: trackedRoleId });
    await assignGuildRole(payload.guild, discordUser.id, role.id);

    const { error } = await supabase.from("discord_links").upsert(
      {
        user_id: payload.userId,
        discord_user_id: discordUser.id,
        discord_username: discordUser.username,
        guild_id: payload.guild,
        role_id: role.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error("Could not save the link");

    return backTo(payload.guild, { linked: "1" });
  } catch (err) {
    console.error("Discord callback error:", err);
    const message = err instanceof Error ? err.message : "connect-failed";
    return backTo(payload.guild, { error: message.slice(0, 120) });
  }
}
