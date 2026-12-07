import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStripe } from "@/lib/stripe";
import { getServiceSupabase } from "@/lib/supabase/server";
import { isGranting, normalizePlan, type SubscriptionPlan } from "@/lib/subscription";

/*
 What a finished Stripe checkout gives, written once here for the two places
 that hear about it: the webhook, and the page Stripe sends phone buyers back
 to (/shop/purchased). Whichever arrives first records it; every write is
 keyed so the second changes nothing.
*/

function toISOStringSafe(timestamp: number | null | undefined): string | null {
  if (!timestamp || typeof timestamp !== "number") return null;
  const date = new Date(timestamp * 1000);
  return isNaN(date.getTime()) ? null : date.toISOString();
}

export function extractSubscriptionPeriods(sub: Stripe.Subscription) {
  const item = sub.items?.data?.[0];

  const startTimestamp = item?.current_period_start ?? (sub as unknown as { current_period_start?: number }).current_period_start;
  const endTimestamp = item?.current_period_end ?? (sub as unknown as { current_period_end?: number }).current_period_end;

  const canceledAtTimestamp = sub.canceled_at ?? (sub as unknown as { canceled_at?: number }).canceled_at;

  return {
    periodStart: toISOStringSafe(startTimestamp) ?? new Date().toISOString(),
    periodEnd: toISOStringSafe(endTimestamp) ?? new Date().toISOString(),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    canceledAt: toISOStringSafe(canceledAtTimestamp),
  };
}

export async function upsertSubscription(
  userId: string,
  plan: SubscriptionPlan,
  status: string,
  subscriptionId: string,
  customerId: string,
  periodStartISO: string,
  periodEndISO: string,
  cancelAtPeriodEnd: boolean,
  canceledAtISO: string | null,
) {
  const supabase = getServiceSupabase();
  if (!supabase) throw new Error("Database unavailable");
  const { error: upsertError } = await supabase.from("subscriptions").upsert(
    {
      user_id: userId,
      plan,
      status,
      provider: "stripe",
      stripe_subscription_id: subscriptionId,
      stripe_customer_id: customerId,
      current_period_start: periodStartISO,
      current_period_end: periodEndISO,
      cancel_at_period_end: cancelAtPeriodEnd,
      canceled_at: canceledAtISO,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );

  if (upsertError) throw new Error(upsertError.message);

  const { error: updateError } = await supabase
    .from("subscriptions")
    .update({ first_subscribed_at: periodStartISO })
    .eq("user_id", userId)
    .is("first_subscribed_at", null);
  if (updateError) throw new Error(updateError.message);
}

/**
 * Catalysts for a space: one row per unit, numbered within the order.
 * `session_seq` is what makes each unit distinct (without it a quantity > 1
 * order collides with itself on the session-id unique index; migration 0083),
 * and upserting on that key makes a repeat exactly-once.
 */
export async function grantCatalystPurchase(
  supabase: SupabaseClient,
  session: Stripe.Checkout.Session,
): Promise<{ serverId: string; quantity: number } | null> {
  const buyerId = session.metadata?.user_id;
  const serverId = session.metadata?.server_id;
  if (!buyerId || !serverId) return null;
  const quantity = Math.max(1, Math.min(99, parseInt(session.metadata?.quantity ?? "1", 10) || 1));
  const rows = Array.from({ length: quantity }, (_, i) => ({
    server_id: serverId,
    user_id: buyerId,
    source: "purchase",
    stripe_session_id: session.id,
    session_seq: i,
  }));
  const { error } = await supabase
    .from("server_catalysts")
    .upsert(rows, { onConflict: "stripe_session_id,session_seq", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  return { serverId, quantity };
}

/**
 * An Aero or Lite subscription checkout: mirrors the subscription onto the
 * account. With `keepOther` (the purchase page, which anyone can reopen any
 * time) a different plan that is running now, from Stripe or the App Store,
 * is left as it is, so an old link can't put back a subscription that ended.
 */
export async function grantPlanCheckout(
  session: Stripe.Checkout.Session,
  { keepOther = false }: { keepOther?: boolean } = {},
): Promise<SubscriptionPlan | null> {
  const userId = session.metadata?.user_id;
  const plan = session.metadata?.plan ? normalizePlan(session.metadata.plan) : undefined;
  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (!userId || (plan !== "aero" && plan !== "lite") || !subId) return null;

  if (keepOther) {
    const sb = getServiceSupabase();
    if (!sb) throw new Error("Database unavailable");
    const { data: current } = await sb
      .from("subscriptions")
      .select("status, stripe_subscription_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (current && isGranting(current.status) && current.stripe_subscription_id !== subId) return plan;
  }

  const sub = await getStripe().subscriptions.retrieve(subId);
  const periods = extractSubscriptionPeriods(sub);
  await upsertSubscription(
    userId,
    plan,
    sub.status,
    subId,
    customerId ?? (typeof sub.customer === "string" ? sub.customer : sub.customer.id),
    periods.periodStart,
    periods.periodEnd,
    periods.cancelAtPeriodEnd,
    periods.canceledAt,
  );
  if (plan === "aero") {
    const sb = getServiceSupabase();
    if (sb) await sb.rpc("refresh_user_badges", { p_user: userId });
  }
  return plan;
}

/**
 * A paid streak restore. Keyed on the checkout, so the webhook and the
 * purchase page can both call it. `unapplied` means the break it was bought
 * for was replaced by a newer one before the payment arrived: nothing
 * changes and the payment is refunded (once: Stripe's idempotency key, and a
 * refunded charge can't be refunded again).
 */
export async function grantStreakRestore(
  supabase: SupabaseClient,
  session: Stripe.Checkout.Session,
): Promise<{ status: "applied" | "unapplied"; streak?: number } | null> {
  const userId = session.metadata?.user_id;
  const brokenLastDay = session.metadata?.broken_last_day;
  if (!userId || !brokenLastDay) return null;
  const { data, error } = await supabase.rpc("restore_streak", {
    p_user: userId,
    p_session: session.id,
    p_broken_last_day: brokenLastDay,
    p_amount_cents: session.amount_total ?? 0,
  });
  if (error) throw new Error(error.message);
  const result = data as { status: "applied" | "already" | "unapplied"; streak?: number; recorded?: string };
  const status = result.status === "already" ? (result.recorded === "unapplied" ? "unapplied" : "applied") : result.status;
  if (status === "unapplied") await refundStreakRestore(session);
  return { status, streak: result.streak };
}

async function refundStreakRestore(session: Stripe.Checkout.Session) {
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!intent) return; // A promotion code made it free: nothing to give back.
  try {
    await getStripe().refunds.create(
      { payment_intent: intent, metadata: { kind: "streak", reason: "break_replaced" } },
      { idempotencyKey: `streak-refund-${session.id}` },
    );
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "charge_already_refunded") return;
    throw err;
  }
}
