import { NextResponse } from "next/server";
import { getStripe, PRICE_IDS } from "@/lib/stripe";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sendPaymentFailedEmail } from "@/lib/billing-email";
import type Stripe from "stripe";
import { normalizePlan, type SubscriptionPlan } from "@/lib/subscription";
import { grantShopPurchase } from "@/lib/shop-purchase.server";
import {
  extractSubscriptionPeriods,
  grantCatalystPurchase,
  grantPlanCheckout,
  grantStreakRestore,
  upsertSubscription,
} from "@/lib/checkout-grants.server";
import { purchaseState, shopPurchaseState } from "@/lib/shop-purchase";
import {
  PlayReportRetry,
  reportCheckoutToGoogle,
  reportRefundToGoogle,
  reportRenewalToGoogle,
} from "@/lib/google-play-reporting.server";

/**
 * Reports a purchase made through the Android app's Google Play link (it
 * skips everything else), always after what was bought has been given. Only
 * a failure worth retrying makes Stripe send the event again; a bug here
 * must never stop a purchase, renewal or refund from going through.
 */
async function reportToGoogle(report: () => Promise<unknown>) {
  try {
    await report();
  } catch (err) {
    if (err instanceof PlayReportRetry) throw err;
    console.error("Google Play report failed", err);
  }
}

async function accrueTenure(userId: string, invoiceId: string) {
  const supabase = getServiceSupabase();
  if (!supabase) throw new Error("Database unavailable");
  const { error } = await supabase.rpc("accrue_tenure_invoice", { p_user: userId, p_invoice_id: invoiceId });
  if (error) throw new Error(error.message);
}

async function cancelSubscription(subscriptionId: string) {
  const supabase = getServiceSupabase();
  if (!supabase) throw new Error("Database unavailable");
  const { error: updateError } = await supabase
    .from("subscriptions")
    .update({
      plan: "free",
      status: "canceled",
      cancel_at_period_end: false,
      updated_at: new Date().toISOString(),
    })
    .eq("stripe_subscription_id", subscriptionId);
  if (updateError) throw new Error(updateError.message);
}

function getMetadata(sub: Stripe.Subscription): Record<string, string> {
  return sub.metadata ?? {};
}

function resolveSubscriptionPlan(sub: Stripe.Subscription): SubscriptionPlan | undefined {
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
  const metaPlan = getMetadata(sub).plan;
  return metaPlan ? normalizePlan(metaPlan) : undefined;
}

/** Stripe moved `subscription` under `parent` in recent API versions. */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const ref = invoice.parent?.subscription_details?.subscription
    ?? (invoice as unknown as { subscription?: string | Stripe.Subscription | null }).subscription;
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json({ error: "No signature" }, { status: 400 });
  }

  const body = await req.text();

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch (err) {
    console.error(
      "Stripe webhook signature verification failed. Check that " +
        "STRIPE_WEBHOOK_SECRET matches this endpoint's signing secret.",
      err instanceof Error ? err.message : err,
    );
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;

        if (session.metadata?.kind === "donation") {
          const donationId = session.metadata.donation_id;
          const supabase = getServiceSupabase();
          if (donationId && supabase && session.payment_status === "paid") {
            // Only a pending row moves to paid, so a redelivered event is a no-op.
            const { error } = await supabase
              .from("donations")
              .update({
                status: "paid",
                paid_at: new Date().toISOString(),
                stripe_session_id: session.id,
                ...(typeof session.amount_total === "number" ? { amount_cents: session.amount_total } : {}),
              })
              .eq("id", donationId)
              .eq("status", "pending");
            if (error) throw new Error(error.message);
          }
          break;
        }

        if (session.metadata?.kind === "gift") {          const giftId = session.metadata.gift_id;
          const supabase = getServiceSupabase();
          if (giftId && supabase && session.payment_status === "paid") {
            const { error } = await supabase
              .from("gifts")
              .update({ status: "unclaimed" })
              .eq("id", giftId)
              .eq("status", "pending");
            if (error) throw new Error(error.message);
          }
          break;
        }

        if (session.metadata?.kind === "shop") {
          const supabase = getServiceSupabase();
          // "paid" also covers a promotion code that made it free, which used
          // to give nothing because there was no payment to see.
          if (supabase && shopPurchaseState(session) === "paid") {
            await grantShopPurchase(supabase, session);
            await reportToGoogle(() => reportCheckoutToGoogle(session));
          }
          break;
        }

        if (session.metadata?.kind === "promotion") {
          const supabase = getServiceSupabase();
          const { server_id: serverId, user_id: buyerId, days, cents } = session.metadata;
          if (supabase && serverId && session.payment_status === "paid") {
            // Idempotent on the session id, so a retried event can't add days twice.
            const { error } = await supabase.rpc("record_server_promotion", {
              p_server: serverId, p_buyer: buyerId ?? null,
              p_days: parseInt(days ?? "0", 10), p_amount: parseInt(cents ?? "0", 10), p_session: session.id,
            });
            if (error) throw new Error(error.message);
          }
          break;
        }

        if (session.metadata?.kind === "streak") {
          const supabase = getServiceSupabase();
          if (supabase && purchaseState(session) === "paid") {
            await grantStreakRestore(supabase, session);
          }
          break;
        }

        if (session.metadata?.kind === "catalyst") {
          const supabase = getServiceSupabase();
          if (supabase && session.payment_status === "paid") {
            await grantCatalystPurchase(supabase, session);
            await reportToGoogle(() => reportCheckoutToGoogle(session));
          }
          break;
        }

        const plan = await grantPlanCheckout(session);
        if (plan && session.payment_status === "paid") {
          await reportToGoogle(() => reportCheckoutToGoogle(session));
        }
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = invoiceSubscriptionId(invoice);
        if (!subId) break;

        const service = getServiceSupabase();
        if (!service) throw new Error("Database unavailable");

        const sub = await getStripe().subscriptions.retrieve(subId);
        const meta = getMetadata(sub);
        const customerId = typeof invoice.customer === "string"
          ? invoice.customer
          : invoice.customer?.id ?? (sub.customer as string);
        let userId: string | undefined = meta.user_id;

        if (!userId) {
          // Older subscriptions predate metadata; fall back to the mirrored
          // row the checkout and subscription webhooks maintain.
          const { data: mirrored } = await service
            .from("subscriptions")
            .select("user_id")
            .or(`stripe_subscription_id.eq.${subId},stripe_customer_id.eq.${customerId}`)
            .maybeSingle();
          userId = (mirrored as { user_id?: string } | null)?.user_id;
        }

        if (!userId) {
          console.error("Stripe payment failed for an unknown subscription", subId);
          break;
        }

        const { data: authUser, error: authError } = await service.auth.admin.getUserById(userId);
        if (authError) throw new Error(authError.message);
        const email = authUser?.user?.email;
        if (!email) {
          console.error("Stripe payment failed for a member without an email", userId);
          break;
        }

        const sent = await sendPaymentFailedEmail(service, {
          invoiceId: invoice.id,
          userId,
          email,
          amountDue: invoice.amount_due,
          currency: invoice.currency,
          hostedInvoiceUrl: invoice.hosted_invoice_url,
          subscriptionStatus: sub.status,
        });
        if (sent === "duplicate") {
          console.log("Payment-failure email already sent", invoice.id);
        }
        break;
      }

      case "invoice.paid": {
        const invoice = event.data.object as Stripe.Invoice;
        const invSubId = invoiceSubscriptionId(invoice);
        if (invSubId) {
          const sub = await getStripe().subscriptions.retrieve(invSubId);
          const meta = getMetadata(sub);
          const userId = meta.user_id;
          const plan = resolveSubscriptionPlan(sub);
          if (userId && (plan === "aero" || plan === "lite")) {
            const periods = extractSubscriptionPeriods(sub);
            await upsertSubscription(
              userId,
              plan,
              sub.status,
              sub.id,
              sub.customer as string,
              periods.periodStart,
              periods.periodEnd,
              periods.cancelAtPeriodEnd,
              periods.canceledAt,
            );
            await accrueTenure(userId, invoice.id);
            if (plan === "aero") {
              const sb = getServiceSupabase();
              if (sb) await sb.rpc("refresh_user_badges", { p_user: userId });
            }
          }
          // A renewal of a plan first bought through the Android app's Google Play link.
          await reportToGoogle(() => reportRenewalToGoogle(invoice, sub));
        }
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const refundMeta = charge.metadata ?? {};
        // A refund invalidates a gift nobody has claimed yet. A claimed gift
        // keeps its entitlement — clawing back months after the fact is a
        // judgement call for a human, not something to guess at here.
        // A fully refunded donation comes off the wall and out of the total.
        if (refundMeta.kind === "donation" && refundMeta.donation_id && charge.refunded) {
          const supabase = getServiceSupabase();
          if (supabase) {
            const { error } = await supabase
              .from("donations")
              .update({ status: "refunded" })
              .eq("id", refundMeta.donation_id);
            if (error) throw new Error(error.message);
          }
        }
        if (refundMeta.kind === "gift" && refundMeta.gift_id) {
          const supabase = getServiceSupabase();
          if (supabase) {
            const { error } = await supabase
              .from("gifts")
              .update({ status: "refunded" })
              .eq("id", refundMeta.gift_id)
              .in("status", ["pending", "unclaimed"]);
            if (error) throw new Error(error.message);
          }
        }
        if (charge.refunded && refundMeta.kind !== "donation" && refundMeta.kind !== "gift") {
          const paymentIntentId =
            typeof charge.payment_intent === "string"
              ? charge.payment_intent
              : charge.payment_intent?.id ?? null;
          const supabase = getServiceSupabase();
          if (supabase && paymentIntentId) {
            let session: Stripe.Checkout.Session | null = null;
            try {
              const sessions = await getStripe().checkout.sessions.list({
                payment_intent: paymentIntentId,
                limit: 1,
              });
              session = sessions.data[0] ?? null;
            } catch (err) {
              console.error("Failed to look up checkout session for refunded charge", charge.id, err);
            }

            const effectiveMeta = { ...(session?.metadata ?? {}), ...refundMeta };
            const kind = session?.metadata?.kind ?? refundMeta.kind;

            if (kind === "shop") {
              if (session?.id) {
                const { error } = await supabase
                  .from("user_shop_items")
                  .delete()
                  .eq("stripe_session_id", session.id);
                if (error) throw new Error(error.message);
              } else {
                const ownerId = effectiveMeta.recipient_id || effectiveMeta.user_id;
                const itemId = effectiveMeta.item_id;
                if (ownerId && itemId) {
                  const { error } = await supabase
                    .from("user_shop_items")
                    .delete()
                    .eq("user_id", ownerId)
                    .eq("item_id", itemId);
                  if (error) throw new Error(error.message);
                }
              }
            } else if (kind === "catalyst") {
              if (session?.id) {
                const { error } = await supabase
                  .from("server_catalysts")
                  .delete()
                  .eq("stripe_session_id", session.id)
                  .eq("source", "purchase");
                if (error) throw new Error(error.message);
              }
            } else if (kind === "promotion") {
              if (session?.id) {
                const { error } = await supabase
                  .from("server_promotions")
                  .delete()
                  .eq("stripe_session_id", session.id);
                if (error) throw new Error(error.message);
              }
            }
          }
        }
        await reportToGoogle(() => reportRefundToGoogle(charge));
        break;
      }

      case "customer.subscription.updated": {
        const updatedSub = event.data.object as Stripe.Subscription;
        const meta = getMetadata(updatedSub);
        const userId2 = meta.user_id;
        const plan2 = resolveSubscriptionPlan(updatedSub);

        if (updatedSub.status === "canceled" || updatedSub.status === "unpaid" || updatedSub.status === "incomplete_expired") {
          await cancelSubscription(updatedSub.id);
        } else if (userId2 && (plan2 === "aero" || plan2 === "lite")) {
          const periods = extractSubscriptionPeriods(updatedSub);
          await upsertSubscription(
            userId2,
            plan2,
            updatedSub.status,
            updatedSub.id,
            updatedSub.customer as string,
            periods.periodStart,
            periods.periodEnd,
            periods.cancelAtPeriodEnd,
            periods.canceledAt,
          );
          if (plan2 === "aero" && userId2) {
            const sb = getServiceSupabase();
            if (sb) await sb.rpc("refresh_user_badges", { p_user: userId2 });
          }
        }
        break;
      }

      case "customer.subscription.deleted": {
        const deletedSub = event.data.object as Stripe.Subscription;
        await cancelSubscription(deletedSub.id);
        break;
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("Webhook handler error:", err);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
