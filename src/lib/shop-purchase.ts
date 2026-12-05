import type Stripe from "stripe";

/** What a shop checkout session has come to, as far as giving the item goes. */
export type ShopPurchaseState = "paid" | "processing" | "refunded" | "not-shop";

/**
 * A shop checkout counts as bought once it's complete and either paid or
 * fully covered by a promotion code (`no_payment_required`, which carries no
 * charge to wait for). A bank payment that hasn't cleared is still
 * processing: the webhook gives the item when Stripe says it has. A refunded
 * or disputed charge gives nothing, so reopening an old link can't hand back
 * an item that was taken away with the money.
 */
export function shopPurchaseState(session: Stripe.Checkout.Session): ShopPurchaseState {
  if (session.metadata?.kind !== "shop" || !session.metadata.user_id || !session.metadata.item_id) return "not-shop";
  if (session.status !== "complete") return "processing";
  if (session.payment_status === "no_payment_required") return "paid";
  if (session.payment_status !== "paid") return "processing";
  const intent = session.payment_intent;
  const charge = intent && typeof intent === "object" ? intent.latest_charge : null;
  if (charge && typeof charge === "object" && (charge.refunded || charge.disputed)) return "refunded";
  return "paid";
}

/** Stripe's checkout session ids: `cs_test_…` or `cs_live_…`. */
export function isCheckoutSessionId(value: unknown): value is string {
  return typeof value === "string" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(value);
}
