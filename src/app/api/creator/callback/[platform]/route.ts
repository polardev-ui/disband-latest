import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  CREATOR_OAUTH_COOKIE,
  PLATFORMS,
  fetchAccount,
  platformConfigured,
  verifierFromState,
  verifyOAuthCookie,
  verifyState,
  type CreatorPlatform,
} from "@/lib/creator.server";
import { syncCreatorBadge } from "../../connect/badge";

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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

const PLATFORM_NAMES: Record<CreatorPlatform, string> = { youtube: "YouTube", tiktok: "TikTok", twitch: "Twitch" };

/**
 * A callback without the browser cookie: the connection was started in the
 * desktop app, or someone sent this person a link they started themselves.
 * Say which Disband account would get the connection and let them decide.
 */
function confirmPage(platform: CreatorPlatform, username: string, code: string, state: string): NextResponse {
  const name = PLATFORM_NAMES[platform];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect ${name}</title>
<style>body{font-family:system-ui,sans-serif;background:#111214;color:#f2f3f5;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:420px;padding:32px;background:#1e1f22;border-radius:12px}h1{font-size:20px;margin:0 0 12px}p{color:#b5bac1;line-height:1.5}button,a{display:inline-block;margin-top:16px;margin-right:8px;padding:10px 18px;border-radius:8px;border:0;font-size:15px;font-weight:600;text-decoration:none;cursor:pointer}button{background:#4641d9;color:#fff}a{background:#2b2d31;color:#f2f3f5}</style></head>
<body><main><h1>Connect ${name} to @${escapeHtml(username)}?</h1>
<p>Your ${name} account will be linked to the Disband account <strong>@${escapeHtml(username)}</strong>. If that isn't you, cancel: someone may have sent you their own link.</p>
<form method="post"><input type="hidden" name="code" value="${escapeHtml(code)}"><input type="hidden" name="state" value="${escapeHtml(state)}">
<button type="submit">Connect</button><a href="/app?creator=cancelled">Cancel</a></form></main></body></html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/** The platform sends people back here after they approve the connection. */
export async function GET(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return handle(req, ctx, false);
}

/** The confirmation page posts here. */
export async function POST(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return handle(req, ctx, true);
}

async function handle(req: Request, { params }: { params: Promise<{ platform: string }> }, confirmed: boolean) {
  const { platform } = await params;
  const url = new URL(req.url);
  let form: FormData | null = null;
  if (confirmed) {
    form = await req.formData().catch(() => null);
    // Only a form posted from our own confirmation page.
    const site = req.headers.get("sec-fetch-site");
    if (!form || (site && site !== "same-origin")) {
      return NextResponse.redirect(new URL("/app?creator=error", url.origin), 303);
    }
  }
  const field = (k: string) => (form ? String(form.get(k) ?? "") : url.searchParams.get(k) ?? "");
  const back = (status: string, message?: string) => {
    const to = new URL("/app", url.origin);
    to.searchParams.set("creator", status);
    if (message) to.searchParams.set("message", message.slice(0, 160));
    const res = NextResponse.redirect(to, 303);
    res.cookies.set(CREATOR_OAUTH_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/creator/callback",
      maxAge: 0,
    });
    return res;
  };
  if (!PLATFORMS.includes(platform as CreatorPlatform) || !platformConfigured(platform as CreatorPlatform)) return back("error", "That platform isn't available.");
  const p = platform as CreatorPlatform;
  if (!confirmed && url.searchParams.get("error")) return back("cancelled");
  const code = field("code");
  const state = field("state");
  const verified = verifyState(state, p);
  if (!code || code.length > 2048 || !verified) return back("error", "That connection link expired. Try again.");
  const rawCookie = readCookie(req, CREATOR_OAUTH_COOKIE);
  const cookieData = rawCookie ? verifyOAuthCookie(rawCookie, p) : null;
  const cookieMatches =
    !!cookieData &&
    cookieData.userId === verified.userId &&
    cookieData.platform === verified.platform &&
    safeEqual(cookieData.nonce, verified.nonce);
  const userId = verified.userId;
  const supabase = getServiceSupabase();
  if (!supabase) return back("error", "Connections are unavailable right now.");

  let codeVerifier: string | null = cookieMatches ? cookieData.codeVerifier : null;
  if (!codeVerifier) {
    if (!confirmed) {
      const { data: owner } = await supabase.from("profiles").select("username").eq("id", userId).maybeSingle();
      const username = (owner as { username?: string } | null)?.username;
      if (!username) return back("error", "That connection link expired. Try again.");
      return confirmPage(p, username, code, state);
    }
    codeVerifier = verifierFromState(state, p);
    if (!codeVerifier) return back("error", "That connection link expired. Try again.");
  }

  try {
    const account = await fetchAccount(p, code, url.origin, codeVerifier);
    const { data: other } = await supabase.from("creator_connections").select("user_id")
      .eq("platform", p).eq("account_id", account.accountId).neq("user_id", userId).maybeSingle();
    if (other) return back("error", "That account is already connected to another Disband account.");
    const { error } = await supabase.from("creator_connections").upsert({
      user_id: userId, platform: p, account_id: account.accountId, handle: account.handle,
      followers: account.followers, refreshed_at: new Date().toISOString(),
      verified_at: account.followers >= 2500 ? new Date().toISOString() : null,
    }, { onConflict: "user_id,platform" });
    if (error) throw new Error(error.message);
    const earned = await syncCreatorBadge(supabase, userId);
    return back(earned ? "verified" : "connected");
  } catch (err) {
    return back("error", err instanceof Error ? err.message : "Couldn't connect that account.");
  }
}
