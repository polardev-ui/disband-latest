import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * Unsubscribe from Disband's update emails (the occasional "what's new"
 * email to everyone). Account emails such as password resets are not affected.
 *
 * Links look like /api/email/unsubscribe?u=<user id>&t=<token>, where the
 * token is an HMAC of the user id, so a link only ever works for its own
 * account. The send script (emails/send-update-*.py) makes the same token.
 *
 *  GET  shows a confirm button rather than unsubscribing outright, because
 *       mail scanners open links on their own.
 *  POST unsubscribes. That is the button, and also Gmail's and Apple Mail's
 *       one-click unsubscribe (List-Unsubscribe-Post).
 *
 * The choice is stored on the account as user_metadata.email_updates = false.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function tokenForKey(userId: string, key: string): string {
  return createHmac("sha256", key).update(`email-updates:${userId}`).digest("base64url").slice(0, 32);
}

function emailUpdatesToken(userId: string): string | null {
  const key = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return tokenForKey(userId, key);
}

function verifiedUser(req: Request): string | null {
  const url = new URL(req.url);
  const u = url.searchParams.get("u") ?? "";
  const t = url.searchParams.get("t") ?? "";
  if (!UUID.test(u) || t.length !== 32) return null;

  const keys = [process.env.EMAIL_UNSUBSCRIBE_SECRET, process.env.SUPABASE_SERVICE_ROLE_KEY].filter(
    (k, i, all): k is string => Boolean(k) && all.indexOf(k) === i,
  );
  if (keys.length === 0) return null;

  const a = Buffer.from(t);
  for (const key of keys) {
    const b = Buffer.from(tokenForKey(u, key));
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return u;
    }
  }
  return null;
}

function page(title: string, body: string, button = false, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Disband</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#dbdee1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:24px;box-sizing:border-box">
<main style="max-width:420px;text-align:center">
<img src="/logo-white.png" width="36" height="36" alt="Disband" style="display:block;margin:0 auto 22px">
<h1 style="margin:0;font-family:'Arial Black','Helvetica Neue',Helvetica,Arial,sans-serif;font-weight:900;font-style:italic;text-transform:uppercase;font-size:28px;line-height:30px;color:#fff">${title}</h1>
<p style="margin:16px 0 0;font-size:16px;line-height:24px">${body}</p>
${button ? `<form method="post" style="margin:26px 0 0"><button type="submit" style="cursor:pointer;border:0;border-radius:8px;background:#fff;color:#000;font:600 16px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:14px 28px">Unsubscribe</button></form>` : ""}
<p style="margin:28px 0 0;font-size:14px"><a href="https://www.disband.dev" style="color:#949cf7;text-decoration:none">disband.dev</a></p>
</main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

const BAD_LINK = () =>
  page("Link not recognised", "This unsubscribe link isn&rsquo;t complete. Open it straight from the email, or reply to any Disband email and we&rsquo;ll take you off the list.", false, 400);

export async function GET(req: Request) {
  if (!verifiedUser(req)) return BAD_LINK();
  return page("Unsubscribe?", "You&rsquo;ll stop getting Disband update emails. Account emails, like password resets, still arrive.", true);
}

export async function POST(req: Request) {
  const userId = verifiedUser(req);
  if (!userId) return BAD_LINK();
  const service = getServiceSupabase();
  if (!service) return page("Try again later", "We couldn&rsquo;t reach your account just now. Please try the link again in a few minutes.", false, 503);

  const { error } = await service.auth.admin.updateUserById(userId, { user_metadata: { email_updates: false } });
  if (error) return page("Try again later", "We couldn&rsquo;t update your account just now. Please try the link again in a few minutes.", false, 500);

  return page("You&rsquo;re unsubscribed", "You won&rsquo;t get Disband update emails any more. Account emails, like password resets, still arrive.");
}
