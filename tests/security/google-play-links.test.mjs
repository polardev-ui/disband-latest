import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  isPlayToken,
  isPlayTransactionId,
  playLinkFromRequest,
  playPrice,
  playTokenFrom,
  playTokenMetadata,
} from "../../src/lib/google-play-links.ts";

const longToken = "AbC123+/=_.:-".repeat(120).slice(0, 1500);

test("a Google Play token survives being split across Stripe metadata", () => {
  const meta = playTokenMetadata(longToken);
  assert.equal(meta.play_link, "1");
  for (const [key, value] of Object.entries(meta)) {
    assert.ok(key.length <= 40, `${key} is too long for a Stripe metadata key`);
    assert.ok(value.length <= 500, `${key} is too long for a Stripe metadata value`);
  }
  assert.equal(playTokenFrom(meta), longToken);
  assert.equal(playTokenFrom(playTokenMetadata("short-token-1")), "short-token-1");
});

test("only checkouts marked as coming through Google Play give a token back", () => {
  assert.equal(playTokenFrom(null), null);
  assert.equal(playTokenFrom({ kind: "shop", user_id: "u1" }), null);
  assert.equal(playTokenFrom({ play_token_0: "abcdefgh12" }), null);
  assert.equal(playTokenFrom({ play_link: "1" }), null);
});

test("tokens must look like tokens", () => {
  assert.equal(isPlayToken("abcdefgh12"), true);
  assert.equal(isPlayToken(longToken), true);
  assert.equal(isPlayToken("short"), false);
  assert.equal(isPlayToken("has spaces in it"), false);
  assert.equal(isPlayToken("<script>alert(1)</script>"), false);
  assert.equal(isPlayToken("a".repeat(2251)), false);
  assert.equal(isPlayToken(12345678), false);
  assert.equal(isPlayToken(undefined), false);
});

test("an Android checkout needs Google's token; the iPhone sends none", () => {
  assert.equal(playLinkFromRequest({}), null);
  assert.equal(playLinkFromRequest({ platform: "ios", play_token: "abcdefgh12" }), null);
  const missing = playLinkFromRequest({ platform: "android" });
  assert.ok(missing && "error" in missing);
  const bad = playLinkFromRequest({ platform: "android", play_token: "no way" });
  assert.ok(bad && "error" in bad);
  const good = playLinkFromRequest({ platform: "android", play_token: "abcdefgh12" });
  assert.ok(good && "metadata" in good);
  assert.deepEqual(good.metadata, { play_link: "1", play_token_0: "abcdefgh12" });
});

test("transaction ids follow Google's rule, and Stripe's ids fit it", () => {
  for (const id of ["pi_3QxYz0AbCdEf1234567890", "sub_1QxYz0AbCdEf12345678", "in_1QxYz0AbCdEf12345678"]) {
    assert.equal(isPlayTransactionId(id), true, id);
  }
  assert.equal(isPlayTransactionId("cs_live_" + "a".repeat(60)), false);
  assert.equal(isPlayTransactionId(""), false);
  assert.equal(isPlayTransactionId("has space"), false);
  assert.equal(isPlayTransactionId(null), false);
});

test("prices go to Google in millionths, as strings", () => {
  assert.deepEqual(playPrice(899, "usd"), { priceMicros: "8990000", currency: "USD" });
  assert.deepEqual(playPrice(8999, "usd"), { priceMicros: "89990000", currency: "USD" });
  assert.deepEqual(playPrice(0, "usd"), { priceMicros: "0", currency: "USD" });
  assert.deepEqual(playPrice(-5, "usd"), { priceMicros: "0", currency: "USD" });
});

test("the app checkouts carry the token and the webhook reports to Google", async () => {
  for (const route of ["create-checkout", "create-catalyst-checkout", "create-shop-checkout"]) {
    const source = await readFile(new URL(`../../src/app/api/stripe/${route}/route.ts`, import.meta.url), "utf8");
    assert.match(source, /playLinkFromRequest\(body\)/, `${route} reads the Play token`);
    assert.match(source, /\.\.\.play\?\.metadata/, `${route} keeps the token on the session`);
    assert.match(source, /status: 400/, `${route} refuses a missing token`);
  }
  const plan = await readFile(new URL("../../src/app/api/stripe/create-checkout/route.ts", import.meta.url), "utf8");
  assert.match(plan, /subscription_data:[\s\S]*play_link: "1"/, "renewals keep the mark");
  for (const route of ["create-catalyst-checkout", "create-shop-checkout"]) {
    const source = await readFile(new URL(`../../src/app/api/stripe/${route}/route.ts`, import.meta.url), "utf8");
    // Every payment carries who bought what, so a refund or dispute can take
    // it back; Google Play purchases also keep the play_link mark.
    assert.match(source, /payment_intent_data: \{\s*metadata: \{\s*kind: "\w+",\s*user_id: user\.id,[\s\S]*?\.\.\.\(play \? \{ play_link: "1" \} : \{\}\)/, `${route} marks the payment for refunds`);
  }

  const webhook = await readFile(new URL("../../src/app/api/stripe/webhook/route.ts", import.meta.url), "utf8");
  assert.equal(
    webhook.match(/await reportToGoogle\(\(\) => reportCheckoutToGoogle\(session\)\)/g)?.length,
    3,
    "shop, Catalysts and plans are reported",
  );
  assert.match(webhook, /await reportToGoogle\(\(\) => reportRenewalToGoogle\(invoice, sub\)\)/);
  assert.match(webhook, /await reportToGoogle\(\(\) => reportRefundToGoogle\(charge\)\)/);
  // A reporting bug can't stop a purchase: only a retryable failure gets through.
  assert.match(webhook, /if \(err instanceof PlayReportRetry\) throw err;/);
});
