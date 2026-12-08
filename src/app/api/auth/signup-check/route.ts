import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getClientIp, hashIp, hashValue } from "@/lib/request-ip";
import { checkVpnStrict } from "@/lib/vpn-check";
import { usernameContainsBlockedWord, usernameFormatError } from "@/lib/username-policy";
import { rateLimit } from "@/lib/rate-limit";
import { persistentRateLimitCheck, logGateEvent } from "@/lib/auth-guard";
import { requireTurnstile } from "@/lib/turnstile";
import { checkEmailDomain } from "@/lib/email-domain-check";
import { activeRestriction, restrictedResponse, withRestriction } from "@/lib/network-restriction.server";

// Agreed limits: 3/hr + 5/day per IP, 3/hr per email, plus existing 15/min burst guard.
export async function POST(request: Request) {
  const checkIp = getClientIp(request) || "unknown";
  const checkLimit = rateLimit(`signup-check:${checkIp}`, 15, 60_000);
  if (!checkLimit.allowed) {
    return withRestriction(
      { allowed: false, error: "Too many attempts. Try again later." },
      429, "rate_limited", Math.max(60, checkLimit.retryAfterSeconds),
      { "Retry-After": String(checkLimit.retryAfterSeconds) },
    );
  }

  let body: { email?: string; username?: string; turnstileToken?: string; platform?: string; purpose?: string; nr?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ allowed: false, error: "Invalid request." }, { status: 400 });
  }

  // A device still restricted from an earlier refusal stays refused until
  // the time runs out, whatever network it's on now.
  const held = activeRestriction(request, body.nr);
  if (held) return restrictedResponse(held);

  const email = body.email?.trim().toLowerCase() ?? "";
  const isMobile = body.platform === "ios" || body.platform === "android";
  const username = body.username?.trim().toLowerCase() ?? "";
  // The Support page signs people in with a one-time code, which makes a login
  // for an address that has no account yet. It has no username to check.
  const forSupport = body.purpose === "support";
  if (forSupport && !email) {
    return NextResponse.json({ allowed: false, error: "Enter your email address." }, { status: 400 });
  }

  const sanitized = username.replace(/[^a-z0-9_]/g, "");
  const ip = getClientIp(request);
  const ipHash = ip ? hashIp(ip) : null;

  const service = getServiceSupabase();
  if (!service) {
    return NextResponse.json({ allowed: false, error: "Signup is unavailable." }, { status: 503 });
  }

  // Persistent account-creation limits (multi-instance safe).
  const emailHash = email ? hashValue(email, "signup-email") : null;
  const persistentHit = await persistentRateLimitCheck(service,
    checkIp === "unknown"
      ? emailHash
        ? [
            { key: `signup:email:${emailHash}:hr`, max: 6, windowSeconds: 3600 },
            { key: `signup:email:${emailHash}:day`, max: 12, windowSeconds: 86400 },
          ]
        : []
      : [
          { key: `signup:ip:${ipHash}:hr`, max: 6, windowSeconds: 3600 },
          { key: `signup:ip:${ipHash}:day`, max: 12, windowSeconds: 86400 },
          ...(emailHash
            ? [
                { key: `signup:email:${emailHash}:hr`, max: 6, windowSeconds: 3600 },
                { key: `signup:email:${emailHash}:day`, max: 12, windowSeconds: 86400 },
              ]
            : []),
        ],
  );
  if (persistentHit) {
    await logGateEvent(service, "signup_rate_limited", ipHash, emailHash);
    // Held for the hour this refusal has always given (its Retry-After).
    return withRestriction(
      { allowed: false, error: "Too many accounts created from your network. Try again later." },
      429, "rate_limited", 3600, { "Retry-After": "3600" },
    );
  }

  // Cloudflare Turnstile on every sign-up, on every platform: the iOS and
  // Android apps show the check when this answers TURNSTILE_REQUIRED. It
  // used to be optional (and skipped entirely for anything that said it was
  // a phone), which is the gap VPN sign-up waves were using.
  {
    const token = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!token && process.env.TURNSTILE_SECRET_KEY) {
      return NextResponse.json(
        { allowed: false, code: "TURNSTILE_REQUIRED", challengeRequired: true, error: "Please complete the verification to continue." },
        { status: 403 },
      );
    }
    if (token) {
      const turnstileFail = await requireTurnstile(token, {
        ip: checkIp === "unknown" ? undefined : checkIp,
      });
      if (turnstileFail) {
        const json = (await turnstileFail.json()) as { error?: string; code?: string };
        return NextResponse.json({ allowed: false, challengeRequired: true, ...json }, { status: turnstileFail.status });
      }
    }
  }

  if (ipHash) {
    const { data: blocked } = await service.rpc("is_signup_ip_blocked", { p_ip_hash: ipHash });
    if (blocked) {
      return withRestriction({
        allowed: false,
        blocked: true,
        error: "Account creation is temporarily blocked from your network. Try again in 6 hours.",
      }, 403, "network_blocked", 6 * 3600);
    }
  }

  if (email) {
    // Resolve the email to a user via the service-role-only account_emails
    // table, then check platform_bans by user_id. Emails are never stored in
    // public.platform_bans.
    const { data: acct } = await service
      .from("account_emails")
      .select("user_id")
      .eq("canonical", email.trim().toLowerCase())
      .maybeSingle();
    if (acct?.user_id) {
      const { data: bannedUser } = await service
        .from("platform_bans")
        .select("user_id")
        .eq("user_id", acct.user_id)
        .maybeSingle();
      if (bannedUser) {
        return NextResponse.json({
          allowed: false,
          error: "This email cannot create an account while a platform ban is active.",
        }, { status: 403 });
      }
    }
  }

  // An address can be held by a sign-up that never finished: the account was
  // made, the confirmation mail never arrived (or was never opened), and
  // nobody ever signed in. Left alone, that half-made account answers
  // "an account already exists" to every retry for ever, and once its
  // username is released to someone else (release_stale_username) it can't
  // even be finished. A retry frees it instead (see releaseUnfinishedSignup).
  let resendToUnfinished = false;
  if (email && !forSupport) {
    const outcome = await releaseUnfinishedSignup(service, email, sanitized);
    if (outcome === "resend") resendToUnfinished = true;
  }

  if (email) {

    const { data: emailCheck } = await service.rpc("check_email_allowed", {
      p_email: email,
    });
    // A fresh, unfinished sign-up for this address retrying with the same
    // username: let it through, and Supabase sends the confirmation again.
    if (emailCheck && emailCheck.allowed === false && !(resendToUnfinished && emailCheck.reason === "duplicate")) {
      return NextResponse.json({
        allowed: false,
        error: (emailCheck.error as string | undefined) ?? "That email cannot be used.",
      }, { status: 400 });
    }

    // By mail server: catches temp-mail services' newest domains, and
    // addresses whose domain can't receive mail at all.
    const verdict = await checkEmailDomain(service, email);
    if (!verdict.ok) {
      return NextResponse.json({ allowed: false, error: verdict.error }, { status: 400 });
    }
  }

  // The Android app picks a username after sign-up, so it may send none.
  const formatErr = (isMobile || forSupport) && !sanitized ? null : usernameFormatError(sanitized);
  if (formatErr) {
    // Patch 4 (fail-soft): a single bad username no longer burns the whole
    // network for 24h (griefable on schools/shared IPs, and responsible for
    // 89 blocks across 86 IPs). Every offense records an immediately-expired
    // strike row (blocks nothing — is_signup_ip_blocked only honors
    // blocked_until > now()); the real 6h block lands on the 4th+ offense
    // from the same network in 24h.
    if (usernameContainsBlockedWord(sanitized) && ipHash) {
      await service.rpc("record_signup_ip_block", {
        p_ip_hash: ipHash,
        p_hours: 0,
        p_reason: "prohibited username (strike)",
      });
      const { count: recentStrikes } = await service
        .from("signup_ip_blocks")
        .select("ip_hash", { count: "exact", head: true })
        .eq("ip_hash", ipHash)
        .gt("blocked_until", new Date(Date.now() - 24 * 3600_000).toISOString());
      if ((recentStrikes ?? 0) >= 4) {
        await service.rpc("record_signup_ip_block", {
          p_ip_hash: ipHash,
          p_hours: 6,
          p_reason: "prohibited username",
        });
        return NextResponse.json({
          allowed: false,
          blocked: true,
          error: "That username is not allowed. Account creation from your network is blocked for 6 hours.",
        }, { status: 403 });
      }
      return NextResponse.json({ allowed: false, error: formatErr }, { status: 400 });
    }
    return NextResponse.json({ allowed: false, error: formatErr }, { status: 400 });
  }

  const { data: availability } = sanitized
    ? await service.rpc("check_username_available", { p_username: sanitized })
    : { data: null };
  if (availability && availability.available === false) {
    return NextResponse.json({
      allowed: false,
      error: (availability.reason as string | undefined) ?? "That username is not available.",
    }, { status: 400 });
  }

  // VPN/proxy block — signup only blocks a categorically-confirmed TOR exit.
  //
  // FAIL-OPEN and NARROW on purpose (see `vpn-check.ts`). `unavailable` means
  // "no provider could tell us", which is not evidence of a VPN; the free IPQS
  // tier caps fast, so quota exhaustion is an expected daily condition, not an
  // attack. And a *positive* vpn/proxy reputation is itself unreliable: iCloud
  // Private Relay (default-on for iCloud+ in Safari) is flagged by both IPQS and
  // ip-api even though the user never chose a VPN, so blocking on it locked
  // ordinary people out of signup. Account farming is held back by the layered
  // rate limits + Turnstile above instead.
  //
  // It is also time-boxed. Whatever has not answered in 3s contributes no vote,
  // exactly like a provider that is over quota.
  if (process.env.BLOCK_VPN_SIGNUP !== "false" && checkIp !== "unknown") {
    const vpn = await Promise.race([
      checkVpnStrict(checkIp),
      new Promise<{ blocked: false; unavailable: true }>((resolve) =>
        setTimeout(() => resolve({ blocked: false, unavailable: true }), 3000),
      ),
    ]);
    if (vpn.blocked) {
      await logGateEvent(service, "signup_vpn_blocked", ipHash, emailHash);
      return withRestriction({
        allowed: false,
        code: "VPN_BLOCKED",
        error: "Sign up from VPN or proxy connections is not allowed.",
      }, 403, "network_blocked", 6 * 3600);
    }
    if (vpn.unavailable) {
      // Logged, not enforced — see the fail-open note above.
      await logGateEvent(service, "signup_vpn_detection_unavailable", ipHash, emailHash);
    }
  }

  // Every check passed: issue a short-lived, single-use sign-up ticket for this
  // email. The database refuses any new account without one (the
  // require_signup_ticket trigger, migration 0258), so calling Supabase's
  // /auth/v1/signup directly, skipping this route and its captcha, fails.
  if (email) {
    // Carry the network that passed every check onto the ticket. The trigger
    // on auth.users trusts it for the new account, so the first sign-in from
    // the same place doesn't look like a new address.
    const ticket: { email: string; expires_at: string; ip_hash?: string } = {
      email,
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    };
    if (ipHash) ticket.ip_hash = ipHash;
    const { error: ticketError } = await service.from("signup_tickets").upsert(ticket);
    // Fatal now: the database refuses any account without a ticket
    // (migration 0258), so saying "allowed" here would only lead to a
    // confusing failure at the next step.
    if (ticketError) {
      console.error("[signup-check] Could not issue sign-up ticket:", ticketError.message);
      return NextResponse.json(
        { allowed: false, error: "Sign-up is temporarily unavailable. Please try again in a few minutes." },
        { status: 503 },
      );
    }
  }

  return NextResponse.json({ allowed: true });
}

/** How long an unfinished sign-up keeps its username and address to itself (matches release_stale_username). */
const UNFINISHED_SIGNUP_GRACE_MS = 10 * 60_000;

/**
 * Looks at the account already holding `email`, if any. When it is a sign-up
 * that never finished (never confirmed, never signed in, not made by the
 * server, not anonymous, not banned):
 * - "resend": it is under ten minutes old and still holds the username being
 *   asked for, so this is the same person retrying. Supabase's sign-up sends
 *   a fresh confirmation mail for an unconfirmed address.
 * - "released": it was older, its username had already gone to someone else,
 *   or the retry asks for a different username. The half-made account is
 *   deleted (its profile, referral code and account_emails row go with it)
 *   so this sign-up can create the account cleanly.
 * Anything else, including any lookup failure, is "kept" and the normal
 * duplicate-email answer applies.
 */
async function releaseUnfinishedSignup(
  service: NonNullable<ReturnType<typeof getServiceSupabase>>,
  email: string,
  username: string,
): Promise<"kept" | "resend" | "released"> {
  try {
    const { data: acct } = await service
      .from("account_emails")
      .select("user_id")
      .eq("canonical", email)
      .maybeSingle();
    const userId = (acct as { user_id?: string } | null)?.user_id;
    if (!userId) return "kept";

    const { data: found, error } = await service.auth.admin.getUserById(userId);
    const user = found?.user;
    if (error || !user) return "kept";
    if ((user.email ?? "").trim().toLowerCase() !== email) return "kept";
    if (user.email_confirmed_at || user.confirmed_at || user.last_sign_in_at) return "kept";
    if (user.is_anonymous) return "kept";
    if ((user.app_metadata as { created_by?: string } | undefined)?.created_by === "server") return "kept";

    const { data: banned } = await service
      .from("platform_bans").select("user_id").eq("user_id", userId).maybeSingle();
    if (banned) return "kept";

    const { data: profile } = await service
      .from("profiles").select("username").eq("id", userId).maybeSingle();
    const held = ((profile as { username?: string | null } | null)?.username ?? "").toLowerCase();
    const createdAtMs = new Date(user.created_at).getTime();
    if (!Number.isFinite(createdAtMs)) return "kept";
    const ageMs = Date.now() - createdAtMs;
    const stillHoldsName = Boolean(held) && !held.startsWith("pending_");

    // Always honor the 10-minute grace window so another caller supplying a
    // different username cannot delete someone else's unfinished sign-up.
    if (ageMs < UNFINISHED_SIGNUP_GRACE_MS) {
      if (stillHoldsName && (!username || held === username)) {
        return "resend";
      }
      return "kept";
    }

    const { error: deleteError } = await service.auth.admin.deleteUser(userId);
    if (deleteError && !/not found/i.test(deleteError.message)) {
      console.error("[signup-check] Could not release an unfinished sign-up:", deleteError.message);
      return "kept";
    }
    return "released";
  } catch (err) {
    console.error("[signup-check] Unfinished sign-up lookup failed:", err);
    return "kept";
  }
}
