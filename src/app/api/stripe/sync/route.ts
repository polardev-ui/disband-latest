import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe, PRICE_IDS } from "@/lib/stripe";
import { GRANTING_STATUSES } from "@/lib/subscription";
import { getRouteUser, getServiceSupabase } from "@/lib/supabase/server";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { extractSubscriptionPeriods } from "@/lib/checkout-grants.server";
import type { SubscriptionPlan } from "@/lib/subscription";

function planForSubscription(sub: Stripe.Subscription): SubscriptionPlan | null {
  for (const item of sub.items?.data ?? []) {
    const priceId = item.price?.id;
    if (!priceId) continue;
    if (
      (PRICE_IDS.aero && priceId === PRICE_IDS.aero) ||
      (PRICE_IDS.aeroYearly && priceId === PRICE_IDS.aeroYearly) ||
      (PRICE_IDS.legacyBasic && priceId === PRICE_IDS.legacyBasic)
    ) {
      return "aero";
    }
    if (
      (PRICE_IDS.lite && priceId === PRICE_IDS.lite) ||
      (PRICE_IDS.liteYearly && priceId === PRICE_IDS.liteYearly)
    ) {
      return "lite";
    }
  }

  const metaPlan = (sub.metadata as Record<string, string> | undefined)?.plan;
  if (metaPlan === "aero" || metaPlan === "basic" || metaPlan === "super") return "aero";
  if (metaPlan === "lite") return "lite";
  return null;
}

function belongsToOtherUser(sub: Stripe.Subscription, userId: string): boolean {
  const metaUserId = (sub.metadata as Record<string, string> | undefined)?.user_id;
  return Boolean(metaUserId && metaUserId !== userId);
}

function rank(sub: Stripe.Subscription): number {
  if (sub.status === "active" || sub.status === "trialing") return 3;
  if (sub.status === "past_due") return 2;
  return 1;
}

export async function POST(req: Request) {
  try {
    const user = await getRouteUser(req);
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const limit = rateLimit(`stripe:sync:${user.id}`, 6, 60_000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

    const admin = getServiceSupabase();
    if (!admin) {
      return NextResponse.json(
        { error: "Space is missing SUPABASE_SERVICE_ROLE_KEY" },
        { status: 500 },
      );
    }

    const stripe = getStripe();

    const byId = new Map<string, Stripe.Subscription>();

    try {
      const search = await stripe.subscriptions.search({
        query: `metadata['user_id']:'${user.id}'`,
        limit: 20,
      });
      for (const sub of search.data) {
        if (!belongsToOtherUser(sub, user.id)) {
          byId.set(sub.id, sub);
        }
      }
    } catch {

    }

    // Matching by email only counts when this account has proved it owns the
    // address; otherwise anyone could claim a stranger's Stripe customer.
    const { data: authUser } = await admin.auth.admin.getUserById(user.id);
    const confirmedEmail = authUser?.user?.email_confirmed_at ? authUser.user.email : null;
    if (confirmedEmail) {
      const customers = await stripe.customers.list({ email: confirmedEmail, limit: 10 });
      for (const customer of customers.data) {
        const subs = await stripe.subscriptions.list({
          customer: customer.id,
          status: "all",
          limit: 20,
        });
        for (const sub of subs.data) {
          if (!belongsToOtherUser(sub, user.id)) {
            byId.set(sub.id, sub);
          }
        }
      }
    }

    const found = Array.from(byId.values());
    if (found.length === 0) {
      return NextResponse.json({ synced: false, reason: "no_stripe_subscription" });
    }

    // Never steal a stripe_subscription_id already bound to a different account.
    const { data: existingBindings } = await admin
      .from("subscriptions")
      .select("user_id, stripe_subscription_id")
      .in(
        "stripe_subscription_id",
        found.map((s) => s.id),
      );
    const boundToOther = new Set(
      ((existingBindings as Array<{ user_id: string; stripe_subscription_id: string | null }> | null) ?? [])
        .filter((row) => row.stripe_subscription_id && row.user_id !== user.id)
        .map((row) => row.stripe_subscription_id as string),
    );

    const best = found
      .filter((s) => !boundToOther.has(s.id) && planForSubscription(s) !== null)
      .sort((a, b) => rank(b) - rank(a) || b.created - a.created)[0];

    if (!best) {
      return NextResponse.json({ synced: false, reason: "no_matching_plan" });
    }

    const plan = planForSubscription(best)!;
    const periods = extractSubscriptionPeriods(best);
    const granting = GRANTING_STATUSES.has(best.status);

    const { error } = await admin.from("subscriptions").upsert(
      {
        user_id: user.id,
        plan: granting ? plan : "free",
        status: best.status,
        provider: "stripe",
        stripe_subscription_id: best.id,
        stripe_customer_id: typeof best.customer === "string" ? best.customer : best.customer?.id,
        current_period_start: periods.periodStart,
        current_period_end: periods.periodEnd,
        cancel_at_period_end: periods.cancelAtPeriodEnd,
        canceled_at: periods.canceledAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    if (error) {
      console.error("Subscription sync upsert failed:", error);
      return NextResponse.json({ error: "Failed to save subscription" }, { status: 500 });
    }

    if (granting && plan === "aero") {
      await admin.rpc("refresh_user_badges", { p_user: user.id });
    }

    return NextResponse.json({
      synced: true,
      plan: granting ? plan : "free",
      status: best.status,
    });
  } catch (err) {
    console.error("Subscription sync error:", err);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
