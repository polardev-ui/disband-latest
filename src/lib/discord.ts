import { PUBLIC_ENV } from "@/lib/public-env";

const API = "https://discord.com/api/v10";

export const DISCORD_OAUTH_COOKIE = "disband_discord_oauth";

export function discordCallbackUrl(): string {
  return `${PUBLIC_ENV.webAppUrl}/api/discord/callback`;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

export function getDiscordClientId(): string {
  return requireEnv("DISCORD_CLIENT_ID");
}

/**
 * Check whether a guild ID is permitted for Discord linking.
 * Uses DISCORD_ALLOWED_GUILD_IDS (comma-separated) when set, falling back to
 * DISCORD_GUILD_ID / NEXT_PUBLIC_DISCORD_GUILD_ID. If none are configured,
 * allows any syntactically valid guild ID.
 */
export function isAllowedDiscordGuild(guildId: string): boolean {
  const explicit = (process.env.DISCORD_ALLOWED_GUILD_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = explicit.length > 0
    ? explicit
    : [process.env.DISCORD_GUILD_ID?.trim(), process.env.NEXT_PUBLIC_DISCORD_GUILD_ID?.trim()].filter(
        (v): v is string => !!v,
      );
  if (allowlist.length === 0) return true;
  return allowlist.includes(guildId);
}

async function hmacKey(purpose: "state" | "cookie" = "state"): Promise<CryptoKey> {
  const secret = process.env.DISCORD_STATE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Space signing key is not configured");
  const prefix = purpose === "cookie" ? "discord-oauth-cookie" : "discord-oauth";
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${prefix}:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signPayload(
  payload: { userId: string; guild: string; nonce: string },
  purpose: "state" | "cookie",
): Promise<string> {
  const key = await hmacKey(purpose);
  const body = JSON.stringify({ ...payload, issuedAt: Date.now() });
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const bytes = new Uint8Array(sig);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return `${Buffer.from(body).toString("base64url")}.${hex}`;
}

async function verifyPayload(
  token: string,
  purpose: "state" | "cookie",
): Promise<{ userId: string; guild: string; nonce: string; issuedAt: number } | null> {
  try {
    const [b64, hex] = token.split(".");
    if (!b64 || !hex) return null;
    const body = Buffer.from(b64, "base64url").toString("utf8");
    const key = await hmacKey(purpose);
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const bytes = new Uint8Array(sig);
    let expected = "";
    for (const b of bytes) expected += b.toString(16).padStart(2, "0");
    if (expected.length !== hex.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ hex.charCodeAt(i);
    if (diff !== 0) return null;
    const payload = JSON.parse(body) as { userId?: unknown; guild?: unknown; nonce?: unknown; issuedAt?: unknown };
    if (typeof payload.userId !== "string" || typeof payload.guild !== "string" || typeof payload.nonce !== "string" ||
        typeof payload.issuedAt !== "number" || !Number.isFinite(payload.issuedAt)) {
      return null;
    }
    const age = Date.now() - payload.issuedAt;
    if (age > 10 * 60_000 || age < -30_000) return null;
    return { userId: payload.userId, guild: payload.guild, nonce: payload.nonce, issuedAt: payload.issuedAt };
  } catch {
    return null;
  }
}

export async function signOAuthState(payload: { userId: string; guild: string; nonce: string }): Promise<string> {
  return signPayload(payload, "state");
}

export async function verifyOAuthState(state: string): Promise<{ userId: string; guild: string; nonce: string; issuedAt: number } | null> {
  return verifyPayload(state, "state");
}

export async function signOAuthCookie(payload: { userId: string; guild: string; nonce: string }): Promise<string> {
  return signPayload(payload, "cookie");
}

export async function verifyOAuthCookie(cookieValue: string): Promise<{ userId: string; guild: string; nonce: string; issuedAt: number } | null> {
  return verifyPayload(cookieValue, "cookie");
}

export function buildAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: getDiscordClientId(),
    redirect_uri: discordCallbackUrl(),
    response_type: "code",
    scope: "identify",
    state,
    prompt: "consent",
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

export async function exchangeCode(code: string): Promise<string> {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: getDiscordClientId(),
      client_secret: requireEnv("DISCORD_CLIENT_SECRET"),
      grant_type: "authorization_code",
      code,
      redirect_uri: discordCallbackUrl(),
    }),
  });
  if (!res.ok) throw new Error("Discord code exchange failed");
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Discord did not return an access token");
  return data.access_token;
}

export async function fetchDiscordUser(accessToken: string): Promise<{ id: string; username: string }> {
  const res = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error("Could not read your Discord profile");
  const data = (await res.json()) as { id?: string; username?: string };
  if (!data.id || !data.username) throw new Error("Discord profile was incomplete");
  return { id: data.id, username: data.username };
}

function botHeaders(): Record<string, string> {
  return {
    Authorization: `Bot ${requireEnv("DISCORD_BOT_TOKEN")}`,
    "Content-Type": "application/json",
  };
}

interface DiscordRole {
  id: string;
  name: string;
  permissions?: string;
  managed?: boolean;
}

function isSafeCosmeticRole(role: DiscordRole, guildId: string): boolean {
  if (role.managed || role.id === guildId) return false;
  try {
    return BigInt(role.permissions ?? "0") === 0n;
  } catch {
    return false;
  }
}

export async function ensureGuildRole(
  guildId: string,
  roleName: string,
  options?: { existingRoleId?: string | null },
): Promise<{ id: string; name: string }> {
  const verifiedRoleId = process.env.DISCORD_VERIFIED_ROLE_ID?.trim();
  if (verifiedRoleId && /^\d{5,25}$/.test(verifiedRoleId)) {
    return { id: verifiedRoleId, name: "Verified" };
  }

  const list = await fetch(`${API}/guilds/${guildId}/roles`, { headers: botHeaders() });
  if (!list.ok) {
    if (list.status === 403 || list.status === 401) {
      throw new Error("The bot cannot see that space — check its token and permissions");
    }
    throw new Error("Could not read the space's roles");
  }
  const roles = (await list.json()) as DiscordRole[];

  // Never match arbitrary existing roles by display name — only reuse a
  // previously tracked zero-permission cosmetic role belonging to this link.
  if (options?.existingRoleId) {
    const tracked = roles.find((r) => r.id === options.existingRoleId);
    if (tracked && isSafeCosmeticRole(tracked, guildId)) {
      return { id: tracked.id, name: tracked.name };
    }
  }

  const created = await fetch(`${API}/guilds/${guildId}/roles`, {
    method: "POST",
    headers: botHeaders(),
    body: JSON.stringify({
      name: roleName.slice(0, 100),
      permissions: "0",
      mentionable: false,
    }),
  });
  if (!created.ok) {
    if (created.status === 403) {
      throw new Error("The bot needs the Manage Roles permission in that space");
    }
    throw new Error("Could not create the role — the bot's own role may sit too low");
  }
  const role = (await created.json()) as { id: string; name: string };
  return { id: role.id, name: role.name };
}

export async function assignGuildRole(guildId: string, discordUserId: string, roleId: string): Promise<void> {
  const res = await fetch(`${API}/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`, {
    method: "PUT",
    headers: botHeaders(),
  });
  if (!res.ok) {
    if (res.status === 404) throw new Error("You are not in that Discord space — join it first");
    if (res.status === 403) {
      throw new Error("The bot cannot assign the role — its own role must sit above it");
    }
    throw new Error("Could not assign the role");
  }
}
