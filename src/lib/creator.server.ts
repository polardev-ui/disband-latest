import "server-only";
import { createHmac, timingSafeEqual, randomBytes, createHash, createCipheriv, createDecipheriv } from "node:crypto";

export const CREATOR_OAUTH_COOKIE = "disband_creator_oauth";

export function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function generateOAuthNonce(): string {
  return randomBytes(16).toString("hex");
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/*
 Creator Program connections. Each platform is a standard OAuth code flow:
 we redirect to the platform, it redirects back with a code, we exchange it
 for a token, read the follower count from the platform's own API, and
 store only the count, the handle and the account id (never the token).

 Credentials (server env): GOOGLE_OAUTH_CLIENT_ID/SECRET (YouTube Data API
 enabled), TIKTOK_CLIENT_KEY/SECRET (Login Kit, user.info.stats approved),
 TWITCH_CLIENT_ID/SECRET. A platform without credentials shows as
 unavailable rather than failing.
*/

export const CREATOR_THRESHOLD = 2500;
export type CreatorPlatform = "youtube" | "tiktok" | "twitch";
export const PLATFORMS: CreatorPlatform[] = ["youtube", "tiktok", "twitch"];

export interface CreatorAccount {
  accountId: string;
  handle: string;
  followers: number;
}

function env(name: string): string {
  return process.env[name] ?? "";
}

export function platformConfigured(p: CreatorPlatform): boolean {
  if (p === "youtube") return !!env("GOOGLE_OAUTH_CLIENT_ID") && !!env("GOOGLE_OAUTH_CLIENT_SECRET");
  if (p === "tiktok") return !!env("TIKTOK_CLIENT_KEY") && !!env("TIKTOK_CLIENT_SECRET");
  return !!env("TWITCH_CLIENT_ID") && !!env("TWITCH_CLIENT_SECRET");
}

function stateSecret(): string {
  return env("CREATOR_STATE_SECRET") || env("SUPABASE_SERVICE_ROLE_KEY");
}

function signToken(purpose: "state" | "cookie", data: Record<string, unknown>): string {
  const secret = stateSecret();
  if (!secret) throw new Error("Creator signing secret is not configured.");
  const payload = JSON.stringify({ ...data, issuedAt: Date.now() });
  const sig = createHmac("sha256", `creator-${purpose}:${secret}`).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

function verifyToken(purpose: "state" | "cookie", token: string): Record<string, unknown> | null {
  try {
    const [body, sig] = token.split(".");
    const secret = stateSecret();
    if (!body || !sig || !secret) return null;
    const payload = Buffer.from(body, "base64url").toString("utf8");
    const expected = createHmac("sha256", `creator-${purpose}:${secret}`).update(payload).digest();
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const parsed = JSON.parse(payload) as Record<string, unknown>;
    const issuedAt = parsed.issuedAt;
    if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt)) return null;
    const age = Date.now() - issuedAt;
    if (age > 10 * 60_000 || age < -30_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

function verifierKey(): Buffer {
  return createHash("sha256").update(`creator-verifier:${stateSecret()}`).digest();
}

/** The PKCE verifier, encrypted, for the desktop app: its browser has no cookie. */
function sealVerifier(verifier: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", verifierKey(), iv);
  const sealed = Buffer.concat([cipher.update(verifier, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
}

function openVerifier(sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", verifierKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * A signed, ten-minute state tying the callback to the user and CSRF nonce.
 * The PKCE verifier rides along only encrypted.
 */
export function signState(userId: string, platform: CreatorPlatform, nonce: string, codeVerifier: string): string {
  return signToken("state", { userId, platform, nonce, ev: sealVerifier(codeVerifier) });
}

/** The verifier from a state, for a callback that arrives without the cookie. */
export function verifierFromState(state: string, platform: CreatorPlatform): string | null {
  const parsed = verifyToken("state", state);
  if (!parsed || parsed.platform !== platform || typeof parsed.ev !== "string") return null;
  return openVerifier(parsed.ev);
}

export function verifyState(
  state: string,
  platform: CreatorPlatform,
): { userId: string; platform: CreatorPlatform; nonce: string } | null {
  const parsed = verifyToken("state", state);
  if (!parsed) return null;
  const { userId, platform: p, nonce } = parsed;
  if (typeof userId !== "string" || !userId || p !== platform || typeof nonce !== "string" || !nonce) {
    return null;
  }
  return { userId, platform, nonce };
}

/** Signed HttpOnly cookie carrying the PKCE verifier and CSRF nonce bound to the initiating session. */
export function signOAuthCookie(data: {
  nonce: string;
  codeVerifier: string;
  userId: string;
  platform: CreatorPlatform;
}): string {
  return signToken("cookie", data);
}

export function verifyOAuthCookie(
  cookieValue: string,
  platform: CreatorPlatform,
): { nonce: string; codeVerifier: string; userId: string; platform: CreatorPlatform } | null {
  const parsed = verifyToken("cookie", cookieValue);
  if (!parsed) return null;
  const { nonce, codeVerifier, userId, platform: p } = parsed;
  if (
    typeof nonce !== "string" || !nonce ||
    typeof codeVerifier !== "string" || !codeVerifier ||
    typeof userId !== "string" || !userId ||
    p !== platform
  ) {
    return null;
  }
  return { nonce, codeVerifier, userId, platform };
}

export function redirectUri(origin: string, p: CreatorPlatform): string {
  return `${origin}/api/creator/callback/${p}`;
}

export function authorizeUrl(p: CreatorPlatform, origin: string, state: string, codeVerifier?: string): string {
  const redirect = redirectUri(origin, p);
  const challenge = codeVerifier ? codeChallenge(codeVerifier) : null;

  if (p === "youtube") {
    const params: Record<string, string> = {
      client_id: env("GOOGLE_OAUTH_CLIENT_ID"), redirect_uri: redirect, response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.readonly", state, prompt: "consent",
    };
    if (challenge) { params.code_challenge = challenge; params.code_challenge_method = "S256"; }
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search = new URLSearchParams(params).toString();
    return u.toString();
  }
  if (p === "tiktok") {
    const params: Record<string, string> = {
      client_key: env("TIKTOK_CLIENT_KEY"), redirect_uri: redirect, response_type: "code",
      scope: "user.info.basic,user.info.profile,user.info.stats", state,
    };
    if (challenge) { params.code_challenge = challenge; params.code_challenge_method = "S256"; }
    const u = new URL("https://www.tiktok.com/v2/auth/authorize/");
    u.search = new URLSearchParams(params).toString();
    return u.toString();
  }
  const params: Record<string, string> = {
    client_id: env("TWITCH_CLIENT_ID"), redirect_uri: redirect, response_type: "code", scope: "", state,
  };
  if (challenge) { params.code_challenge = challenge; params.code_challenge_method = "S256"; }
  const u = new URL("https://id.twitch.tv/oauth2/authorize");
  u.search = new URLSearchParams(params).toString();
  return u.toString();
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Exchange the code and read the account's follower count. */
export async function fetchAccount(p: CreatorPlatform, code: string, origin: string, codeVerifier?: string): Promise<CreatorAccount> {
  const redirect = redirectUri(origin, p);
  if (p === "youtube") {
    const token = await json<{ access_token: string }>(await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: env("GOOGLE_OAUTH_CLIENT_ID"), client_secret: env("GOOGLE_OAUTH_CLIENT_SECRET"), redirect_uri: redirect, grant_type: "authorization_code", ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
    }));
    const data = await json<{ items?: { id: string; snippet?: { title?: string; customUrl?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] }>(
      await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", { headers: { Authorization: `Bearer ${token.access_token}` } }),
    );
    const ch = data.items?.[0];
    if (!ch) throw new Error("That Google account has no YouTube channel.");
    if (ch.statistics?.hiddenSubscriberCount) throw new Error("Your subscriber count is hidden on YouTube. Make it public, then try again.");
    return { accountId: ch.id, handle: ch.snippet?.customUrl ?? ch.snippet?.title ?? "YouTube", followers: Number(ch.statistics?.subscriberCount ?? 0) };
  }
  if (p === "tiktok") {
    const token = await json<{ access_token: string }>(await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_key: env("TIKTOK_CLIENT_KEY"), client_secret: env("TIKTOK_CLIENT_SECRET"), redirect_uri: redirect, grant_type: "authorization_code", ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
    }));
    const data = await json<{ data?: { user?: { open_id: string; username?: string; display_name?: string; follower_count?: number } } }>(
      await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,username,display_name,follower_count", { headers: { Authorization: `Bearer ${token.access_token}` } }),
    );
    const u = data.data?.user;
    if (!u) throw new Error("TikTok didn't return your account.");
    return { accountId: u.open_id, handle: u.username ? `@${u.username}` : u.display_name ?? "TikTok", followers: u.follower_count ?? 0 };
  }
  const token = await json<{ access_token: string }>(await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: env("TWITCH_CLIENT_ID"), client_secret: env("TWITCH_CLIENT_SECRET"), redirect_uri: redirect, grant_type: "authorization_code", ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
  }));
  const headers = { Authorization: `Bearer ${token.access_token}`, "Client-Id": env("TWITCH_CLIENT_ID") };
  const users = await json<{ data: { id: string; login: string }[] }>(await fetch("https://api.twitch.tv/helix/users", { headers }));
  const me = users.data[0];
  if (!me) throw new Error("Twitch didn't return your account.");
  const followers = await json<{ total: number }>(await fetch(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${me.id}&first=1`, { headers }));
  return { accountId: me.id, handle: me.login, followers: followers.total ?? 0 };
}
