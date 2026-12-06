import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createCheckoutSession, getPriceId, type PaidPlan } from "@/lib/stripe";
import { getRouteUser, getServiceSupabase } from "@/lib/supabase/server";
import { checkoutOrigin } from "@/lib/checkout-origin";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import {
  isGranting,
  normalizePlan,
  PLANS,
  YEARLY_PRICE_CENTS,
  type BillingInterval,
} from "@/lib/subscription";
import { playLinkFromRequest } from "@/lib/google-play-links";

/** Plan prices in cents, for the phone apps' Stripe plan picker. */
export async function GET() {
  const monthly = (id: "aero" | "lite") => PLANS.find((p) => p.id === id)?.monthlyPrice ?? 0;
  return NextResponse.json({
    currency: "usd",
    aero: { month: monthly("aero"), year: YEARLY_PRICE_CENTS.aero },
    lite: { month: monthly("lite"), year: YEARLY_PRICE_CENTS.lite },
  });
}

/**
 * Start an Aero or Lite subscription.
 *
 * The website gets an embedded checkout (`clientSecret`). The phone apps send
 * `from: "app"` and get the address of a page Stripe hosts (`url`), which they
 * open in the browser; Stripe then sends the buyer to /shop/purchased, which
 * checks the payment, turns the plan on and opens the app again.
 */
export async function POST(req: Request) {
  try {
    const user = await getRouteUser(req);
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    // Anonymous throwaway accounts cannot buy Aero or Lite.
    const service = getServiceSupabase();
    const { data: buyer } = service
      ? await service.from("profiles").select("account_type").eq("id", user.id).maybeSingle()
      : { data: null };
    if (buyer?.account_type === "anonymous") {
      return NextResponse.json(
        { error: "Anonymous accounts can't subscribe." },
        { status: 403 },
      );
    }

    const body = (await req.json()) as {
      plan: string;
      interval?: string;
      from?: unknown;
      platform?: unknown;
      play_token?: unknown;
    };
    const { plan: requested, interval: requestedInterval, from } = body;
    const fromApp = from === "app";
    // The Android app links out through Google Play, with a token the
    // purchase is reported to Google with (google-play-links.ts).
    const play = fromApp ? playLinkFromRequest(body) : null;
    if (play && "error" in play) return NextResponse.json({ error: play.error }, { status: 400 });
    const plan = normalizePlan(requested);
    if (plan !== "aero" && plan !== "lite") {
      return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
    }
    const interval: BillingInterval = requestedInterval === "year" ? "year" : "month";

    const limit = rateLimit(`checkout:stripe/create-checkout:${user.id}`, 10, 60_000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

    // The phone apps can't change a plan that is already running: a second
    // subscription would bill twice, and an App Store one can only be changed
    // by Apple. Those changes go through the website or the App Store.
    if (fromApp && service) {
      const { data: current } = await service
        .from("subscriptions")
        .select("plan, status, provider")
        .eq("user_id", user.id)
        .maybeSingle();
      if (current && isGranting(current.status) && normalizePlan(current.plan) !== "free") {
        return NextResponse.json(
          {
            error:
              current.provider === "apple"
                ? "You already subscribe through the App Store. Manage it in your Apple ID settings."
                : "You already have a plan. Change it at disband.dev/settings.",
          },
          { status: 409 },
        );
      }
    }
    const origin = checkoutOrigin(req);
    const priceId = getPriceId(plan as PaidPlan, interval);

    if (!priceId || !priceId.startsWith("price_")) {
      console.error(
        `Invalid price id for plan "${plan}": expected a "price_..." value from ` +
          `STRIPE_${plan.toUpperCase()}_PRICE_ID`,
      );
      return NextResponse.json(
        { error: "Billing is not configured correctly. Please contact support." },
        { status: 500 },
      );
    }

    const subscription = {
      customer_email: user.email,
      mode: "subscription",
      allow_promotion_codes: true,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { user_id: user.id, plan, ...play?.metadata },
      client_reference_id: user.id,
      subscription_data: {
        // Renewals are reported to Google too, so the subscription keeps the mark.
        metadata: { user_id: user.id, plan, ...(play ? { play_link: "1" } : {}) },
      },
    } satisfies Stripe.Checkout.SessionCreateParams;

    if (fromApp) {
      const session = await createCheckoutSession({
        ...subscription,
        success_url: `${origin}/shop/purchased?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/shop/purchased?cancelled=1`,
      });
      return NextResponse.json({ url: session.url });
    }

    const session = await createCheckoutSession({
      ...subscription,
      ui_mode: "elements",
      return_url: `${origin}/app`,
    });

    return NextResponse.json({ clientSecret: session.client_secret });
  } catch (err) {
    console.error("Stripe checkout error:", err);
    const message = err instanceof Error ? err.message : "";

    if (/STRIPE_SECRET_KEY/.test(message)) {
      return NextResponse.json(
        { error: "Billing is not configured on this space yet." },
        { status: 500 },
      );
    }
    return NextResponse.json({ error: "Failed to create checkout" }, { status: 500 });
  }
}
