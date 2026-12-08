import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sendResendEmail } from "@/lib/resend";
import { PUBLIC_ENV } from "@/lib/public-env";

function redirectTo(state: string): NextResponse {
  const url = `${PUBLIC_ENV.webAppUrl.replace(/\/$/, "")}/email-change?state=${state}`;
  return NextResponse.redirect(url, 303);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/**
 * The email links open this page, which changes nothing: mail scanners that
 * open links on their own would otherwise approve the change. The button
 * posts the token back to POST below.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token") ?? "";
  const which = searchParams.get("which") ?? "";
  if (!token || (which !== "old" && which !== "new")) {
    return redirectTo("invalid");
  }
  const heading = which === "old" ? "Approve this email change?" : "Confirm your new email?";
  const button = which === "old" ? "Approve email change" : "Confirm this email";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Disband email change</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;background:#0b0c0e;color:#e7e9ea;display:flex;min-height:100vh;align-items:center;justify-content:center">
<form method="post" style="max-width:420px;padding:32px;text-align:center">
<h1 style="font-size:22px;margin:0 0 12px">${heading}</h1>
<p style="color:#b5bac1;margin:0 0 20px">Nothing changes until you press the button.</p>
<input type="hidden" name="token" value="${escapeHtml(token)}"><input type="hidden" name="which" value="${which}">
<button type="submit" style="background:#5865f2;color:#fff;border:0;padding:10px 20px;border-radius:8px;font-weight:600;font-size:15px;cursor:pointer">${button}</button>
</form></body></html>`;
  return new NextResponse(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

/**
 * Confirm one half of an email change.
 *   which=old → marks the old address confirmed, mails the new one.
 *   which=new → applies the change in auth, shows "completed".
 */
export async function POST(request: Request) {
  let token = "";
  let which = "";
  try {
    const form = await request.formData();
    token = String(form.get("token") ?? "");
    which = String(form.get("which") ?? "");
  } catch {
    return redirectTo("invalid");
  }
  if (!token || (which !== "old" && which !== "new")) {
    return redirectTo("invalid");
  }

  const service = getServiceSupabase();
  if (!service) return redirectTo("invalid");

  const column = which === "old" ? "token_old" : "token_new";
  const { data: row } = await service
    .from("email_change_requests")
    .select("*")
    .eq(column, token)
    .is("completed_at", null)
    .maybeSingle();

  if (!row) return redirectTo("invalid");
  if (new Date(row.expires_at).getTime() < Date.now()) return redirectTo("expired");

  if (which === "old") {
    if (row.old_confirmed_at) return redirectTo("old-confirmed");
    // Only the first approval sends the second email.
    const { data: claimed, error } = await service
      .from("email_change_requests")
      .update({ old_confirmed_at: new Date().toISOString() })
      .eq("id", row.id)
      .is("old_confirmed_at", null)
      .is("completed_at", null)
      .select("id");
    if (error) return redirectTo("invalid");
    if (!claimed?.length) return redirectTo("old-confirmed");

    const confirmUrl = `${PUBLIC_ENV.webAppUrl.replace(/\/$/, "")}/api/account/email/confirm?token=${row.token_new}&which=new`;
    await sendResendEmail({
      to: row.new_email,
      subject: "Confirm your new Disband email",
      html: `
        <div style="font-family:system-ui,sans-serif;background:#0b0c0e;color:#e7e9ea;padding:32px">
          <h2 style="margin:0 0 12px">Confirm your new email</h2>
          <p style="margin:0 0 16px;color:#b5bac1">
            This address was set as the new email for a Disband account. Confirm it to finish the change.
          </p>
          <a href="${confirmUrl}" style="display:inline-block;background:#5865f2;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600">
            Confirm this email
          </a>
          <p style="margin:24px 0 0;color:#80848e;font-size:12px">
            If you didn't request this, ignore it — the change won't complete without this step. The link expires in 24 hours.
          </p>
        </div>
      `,
    });
    return redirectTo("old-confirmed");
  }

  // which === "new": the old address must have confirmed first.
  if (!row.old_confirmed_at) return redirectTo("invalid");

  // Claim the request first so two clicks can't both apply it.
  const { data: claimed } = await service
    .from("email_change_requests")
    .update({ completed_at: new Date().toISOString() })
    .eq("id", row.id)
    .is("completed_at", null)
    .not("old_confirmed_at", "is", null)
    .select("id");
  if (!claimed?.length) return redirectTo("invalid");

  const { error: updateError } = await service.auth.admin.updateUserById(row.user_id, {
    email: row.new_email,
    email_confirm: true,
  });
  if (updateError) {
    await service.from("email_change_requests").update({ completed_at: null }).eq("id", row.id);
    return redirectTo("taken");
  }
  return redirectTo("completed");
}
