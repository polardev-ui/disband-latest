import type Stripe from "stripe";

/** What a phone buyer paid for: a shop item, Catalysts for a space, Aero or Lite, or a streak restore. */
export type PurchaseKind = "shop" | "catalyst" | "plan" | "streak";

/** What a checkout has come to, as far as giving what was bought goes. */
export type PurchaseState = "paid" | "processing" | "refunded" | "not-ours";

/** The older, shop-only name for [PurchaseState]. */
export type ShopPurchaseState = "paid" | "processing" | "refunded" | "not-shop";

/**
 * Which of our checkouts this is, from the metadata our own server set when it
 * created the session. Anything else (donations, gifts, promotions) is not a
 * phone purchase and gets nothing from the purchase page.
 */
export function purchaseKind(session: Stripe.Checkout.Session): PurchaseKind | null {
  const meta = session.metadata ?? {};
  if (meta.kind === "shop") return meta.user_id && meta.item_id ? "shop" : null;
  if (meta.kind === "catalyst") return meta.user_id && meta.server_id ? "catalyst" : null;
  if (meta.kind === "streak") return meta.user_id && meta.broken_last_day ? "streak" : null;
  if (!meta.kind && session.mode === "subscription" && meta.user_id && (meta.plan === "aero" || meta.plan === "lite")) {
    return "plan";
  }
  return null;
}

/**
 * A checkout counts as bought once it's complete and either paid or fully
 * covered by a promotion code (`no_payment_required`, which carries no charge
 * to wait for). A bank payment that hasn't cleared is still processing: the
 * webhook gives it when Stripe says it has. A refunded or disputed one-off
 * charge gives nothing, so reopening an old link can't hand back something
 * that was taken away with the money.
 */
export function purchaseState(session: Stripe.Checkout.Session): PurchaseState {
  if (!purchaseKind(session)) return "not-ours";
  if (session.status !== "complete") return "processing";
  if (session.payment_status === "no_payment_required") return "paid";
  if (session.payment_status !== "paid") return "processing";
  const intent = session.payment_intent;
  const charge = intent && typeof intent === "object" ? intent.latest_charge : null;
  if (charge && typeof charge === "object" && (charge.refunded || charge.disputed)) return "refunded";
  return "paid";
}

/** [purchaseState] for shop items only; anything else is "not-shop". */
export function shopPurchaseState(session: Stripe.Checkout.Session): ShopPurchaseState {
  if (purchaseKind(session) !== "shop") return "not-shop";
  const state = purchaseState(session);
  return state === "not-ours" ? "not-shop" : state;
}

/** Stripe's checkout session ids: `cs_test_…` or `cs_live_…`. */
export function isCheckoutSessionId(value: unknown): value is string {
  return typeof value === "string" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(value);
}
