import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isCheckoutSessionId, purchaseKind, purchaseState, shopPurchaseState } from "../../src/lib/shop-purchase.ts";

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
  assert.match(page, /purchaseState\(session\)/);
  assert.match(page, /disband:\/\/shop/);
});

const plan = (over = {}) => ({
  id: "cs_test_p1B2c3D4e5F6g7H8",
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  subscription: "sub_123",
  payment_intent: null,
  metadata: { user_id: "u1", plan: "aero" },
  ...over,
});

const catalyst = (over = {}) => ({
  id: "cs_test_c1B2c3D4e5F6g7H8",
  mode: "payment",
  status: "complete",
  payment_status: "paid",
  metadata: { kind: "catalyst", user_id: "u1", server_id: "s1", quantity: "3" },
  payment_intent: { latest_charge: { refunded: false, disputed: false } },
  ...over,
});

test("Aero, Lite and Catalyst checkouts are recognised from our own metadata", () => {
  assert.equal(purchaseKind(shop()), "shop");
  assert.equal(purchaseKind(plan()), "plan");
  assert.equal(purchaseKind(plan({ metadata: { user_id: "u1", plan: "lite" } })), "plan");
  assert.equal(purchaseKind(catalyst()), "catalyst");
  // A plan name that isn't ours, a one-off payment dressed as a plan, or
  // missing ids are nobody's purchase.
  assert.equal(purchaseKind(plan({ metadata: { user_id: "u1", plan: "free" } })), null);
  assert.equal(purchaseKind(plan({ mode: "payment" })), null);
  assert.equal(purchaseKind(plan({ metadata: { plan: "aero" } })), null);
  assert.equal(purchaseKind(catalyst({ metadata: { kind: "catalyst", user_id: "u1" } })), null);
  assert.equal(purchaseKind(shop({ metadata: { kind: "donation", donation_id: "d1" } })), null);
  assert.equal(purchaseKind(plan({ metadata: { kind: "promotion", user_id: "u1", plan: "aero" } })), null);
});

test("a plan turns on once its first payment is in, or a code made it free", () => {
  assert.equal(purchaseState(plan()), "paid");
  assert.equal(purchaseState(plan({ payment_status: "no_payment_required" })), "paid");
  assert.equal(purchaseState(plan({ payment_status: "unpaid" })), "processing");
  assert.equal(purchaseState(plan({ status: "open", payment_status: "unpaid" })), "processing");
});

test("Catalysts follow the same rules as shop items, refunds included", () => {
  assert.equal(purchaseState(catalyst()), "paid");
  assert.equal(purchaseState(catalyst({ payment_status: "unpaid" })), "processing");
  assert.equal(purchaseState(catalyst({ payment_intent: { latest_charge: { refunded: true, disputed: false } } })), "refunded");
  assert.equal(purchaseState(shop({ metadata: {} })), "not-ours");
});

test("plans and Catalysts bought in the app come back to the purchase page", async () => {
  for (const name of ["create-checkout", "create-catalyst-checkout"]) {
    const route = await readFile(new URL(`../../src/app/api/stripe/${name}/route.ts`, import.meta.url), "utf8");
    assert.match(route, /const fromApp = from === "app"/, name);
    assert.match(route, /success_url: `\$\{origin\}\/shop\/purchased\?session_id=\{CHECKOUT_SESSION_ID\}`/, name);
    assert.match(route, /return NextResponse\.json\(\{ url: session\.url/, name);
  }
  const planRoute = await readFile(new URL("../../src/app/api/stripe/create-checkout/route.ts", import.meta.url), "utf8");
  // A second subscription from the app would bill twice.
  assert.match(planRoute, /if \(fromApp && service\)/);
  const page = await readFile(new URL("../../src/app/shop/purchased/page.tsx", import.meta.url), "utf8");
  // An old link must not put back a plan that has since ended.
  assert.match(page, /grantPlanCheckout\(session, \{ keepOther: true \}\)/);
  assert.match(page, /grantCatalystPurchase\(supabase, session\)/);
});
