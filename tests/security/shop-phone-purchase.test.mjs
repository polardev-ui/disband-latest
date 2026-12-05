import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isCheckoutSessionId, shopPurchaseState } from "../../src/lib/shop-purchase.ts";

const shop = (over = {}) => ({
  id: "cs_test_a1B2c3D4e5F6g7H8",
  status: "complete",
  payment_status: "paid",
  metadata: { kind: "shop", user_id: "u1", item_id: "ring-cat-ears" },
  payment_intent: { latest_charge: { refunded: false, disputed: false } },
  ...over,
});

test("a paid shop checkout gives the item", () => {
  assert.equal(shopPurchaseState(shop()), "paid");
  assert.equal(shopPurchaseState(shop({ payment_intent: "pi_123" })), "paid");
});

test("a promotion code that made it free still gives the item", () => {
  assert.equal(shopPurchaseState(shop({ payment_status: "no_payment_required", payment_intent: null })), "paid");
});

test("an unfinished or uncleared checkout gives nothing yet", () => {
  assert.equal(shopPurchaseState(shop({ status: "open", payment_status: "unpaid" })), "processing");
  assert.equal(shopPurchaseState(shop({ status: "expired", payment_status: "unpaid" })), "processing");
  assert.equal(shopPurchaseState(shop({ payment_status: "unpaid" })), "processing");
});

test("an old link to a refunded or disputed payment gives nothing back", () => {
  assert.equal(shopPurchaseState(shop({ payment_intent: { latest_charge: { refunded: true, disputed: false } } })), "refunded");
  assert.equal(shopPurchaseState(shop({ payment_intent: { latest_charge: { refunded: false, disputed: true } } })), "refunded");
});

test("other checkouts (plans, donations, gifts) are never treated as shop purchases", () => {
  assert.equal(shopPurchaseState(shop({ metadata: { kind: "donation", donation_id: "d1" } })), "not-shop");
  assert.equal(shopPurchaseState(shop({ metadata: { kind: "shop", user_id: "u1" } })), "not-shop");
  assert.equal(shopPurchaseState(shop({ metadata: {} })), "not-shop");
});

test("only Stripe checkout session ids reach Stripe", () => {
  assert.ok(isCheckoutSessionId("cs_live_a1B2c3D4e5F6g7H8i9J0"));
  for (const bad of ["", "cs_live_", "pi_123456789012", "cs_live_abc/../x", "cs_test_abc def", 42, null, ["cs_live_a1B2c3D4e5F6g7H8"]]) {
    assert.equal(isCheckoutSessionId(bad), false, String(bad));
  }
});

test("the app's checkout returns to the purchase page, and gifts stay on the web", async () => {
  const route = await readFile(new URL("../../src/app/api/stripe/create-shop-checkout/route.ts", import.meta.url), "utf8");
  assert.match(route, /success_url: `\$\{origin\}\/shop\/purchased\?session_id=\{CHECKOUT_SESSION_ID\}`/);
  assert.match(route, /const recipientId = !fromApp &&/);
  const page = await readFile(new URL("../../src/app/shop/purchased/page.tsx", import.meta.url), "utf8");
  assert.match(page, /shopPurchaseState\(session\)/);
  assert.match(page, /disband:\/\/shop/);
});
