/**
 * Google Play's external content links program, for the Android app.
 *
 * In the US, Google lets the app send a buyer to the Stripe checkout on
 * disband.dev, on three conditions: the app shows Google's own screen before
 * the browser opens, it gets a fresh "external transaction token" from Google
 * for each link-out, and every purchase made through it (renewals and refunds
 * included) is reported to Google with that token. Google then charges its
 * fee on what was reported.
 *
 * The app sends the token with the checkout request. It rides along in the
 * Stripe metadata, and the Stripe webhook reports the purchase
 * (google-play-reporting.server.ts). iPhone checkouts carry no token and are
 * never reported.
 */

/** Stripe metadata values hold 500 characters, so a long token is split. */
const TOKEN_CHUNK = 450;
const TOKEN_CHUNKS = 5;

/** Google's external transaction token, as the Android app sends it. */
export function isPlayToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 8 &&
    value.length <= TOKEN_CHUNK * TOKEN_CHUNKS &&
    /^[A-Za-z0-9+/=_.:-]+$/.test(value)
  );
}

/** Marks a checkout as reached through Google Play's link, with its token. */
export function playTokenMetadata(token: string): Record<string, string> {
  const meta: Record<string, string> = { play_link: "1" };
  for (let i = 0; i * TOKEN_CHUNK < token.length; i++) {
    meta[`play_token_${i}`] = token.slice(i * TOKEN_CHUNK, (i + 1) * TOKEN_CHUNK);
  }
  return meta;
}

/** The token a checkout was started with, or null if it didn't come through Google Play. */
export function playTokenFrom(meta: Record<string, string> | null | undefined): string | null {
  if (!meta || meta.play_link !== "1") return null;
  let token = "";
  for (let i = 0; i < TOKEN_CHUNKS; i++) {
    const part = meta[`play_token_${i}`];
    if (!part) break;
    token += part;
  }
  return isPlayToken(token) ? token : null;
}

/**
 * What an app checkout request says about Google Play. The Android app sends
 * `platform: "android"` and the token; the iPhone app sends neither.
 */
export function playLinkFromRequest(body: {
  platform?: unknown;
  play_token?: unknown;
}): { metadata: Record<string, string> } | { error: string } | null {
  if (body.platform !== "android") return null;
  if (!isPlayToken(body.play_token)) {
    return { error: "Google Play didn't allow this checkout. Update Disband and try again." };
  }
  return { metadata: playTokenMetadata(body.play_token) };
}

/** Google's rule for transaction ids: 1–63 of a–z, A–Z, 0–9, _ and -. Stripe's ids fit. */
export function isPlayTransactionId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,63}$/.test(id);
}

/** Google's Price: whole millionths of the currency, as a string. */
export function playPrice(cents: number, currency: string): { priceMicros: string; currency: string } {
  return { priceMicros: String(BigInt(Math.max(0, Math.round(cents))) * BigInt(10_000)), currency: currency.toUpperCase() };
}
