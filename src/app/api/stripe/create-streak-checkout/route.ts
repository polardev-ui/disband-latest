import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createCheckoutSession } from "@/lib/stripe";
import { getRouteUser, getServiceSupabase } from "@/lib/supabase/server";
import { checkoutOrigin } from "@/lib/checkout-origin";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { isDayString, STREAK_RESTORE_CENTS, type StreakState } from "@/lib/streak";

/**
 * Restore your broken streak for $0.99, within 3 days of the missed day.
 *
 * The web and desktop app pay in the embedded checkout (the streak panel
 * waits for the webhook). The iPhone app, in the US App Store only, sends
 * `from: "app"` and opens the page Stripe hosts, which comes back through
 * /shop/purchased. The checkout names the break it is for, so a payment can
 * only ever restore that one (restore_streak, migration 0306).
 */
export async function POST(req: Request) {
  try {
    const user = await getRouteUser(req);
    if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as { day?: unknown; from?: unknown };
    const fromApp = body.from === "app";
    const day = isDayString(body.day) ? body.day : null;

    const limit = rateLimit(`checkout:streak:${user.id}`, 10, 60_000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

    const supabase = getServiceSupabase();
    if (!supabase) return NextResponse.json({ error: "Restores are unavailable right now." }, { status: 500 });

    const { data, error } = await supabase.rpc("streak_offer", { p_user: user.id, p_day: day });
    if (error) throw new Error(error.message);
    const offer = (data as StreakState | null)?.restore;
    if (!offer) {
      return NextResponse.json({ error: "There's no broken streak to restore." }, { status: 409 });
    }

    const origin = checkoutOrigin(req);
    const purchase = {
      mode: "payment",
      customer_email: user.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: STREAK_RESTORE_CENTS,
            product_data: {
              name: `Disband — restore your ${offer.streak}-day streak`,
              description: `Your streak comes back as ${offer.restored_to} days, counting the ${offer.missed === 1 ? "day" : `${offer.missed} days`} you missed.`,
            },
          },
        },
      ],
      metadata: {
        kind: "streak",
        user_id: user.id,
        broken_last_day: offer.broken_last_day,
        streak: String(offer.streak),
      },
      // The offer is for now: a checkout left open can't be paid days later.
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    } satisfies Stripe.Checkout.SessionCreateParams;

    if (fromApp) {
      const session = await createCheckoutSession({
        ...purchase,
        success_url: `${origin}/shop/purchased?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/shop/purchased?cancelled=1`,
      });
      if (!session.url) return NextResponse.json({ error: "Failed to start checkout" }, { status: 500 });
      return NextResponse.json({ url: session.url });
    }

    const session = await createCheckoutSession({
      ...purchase,
      ui_mode: "elements",
      return_url: `${origin}/app?settings=streak`,
    });
    return NextResponse.json({
      clientSecret: session.client_secret,
      unitAmount: STREAK_RESTORE_CENTS,
      currency: "usd",
      offer,
    });
  } catch (err) {
    console.error("Stripe streak checkout error:", err);
    const message = err instanceof Error ? err.message : "";
    if (/STRIPE_SECRET_KEY/.test(message)) {
      return NextResponse.json({ error: "Billing is not configured yet." }, { status: 500 });
    }
    return NextResponse.json({ error: "Failed to start checkout" }, { status: 500 });
  }
}
