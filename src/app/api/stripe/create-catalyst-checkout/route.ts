import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createCheckoutSession, getCatalystPriceId, getStripe } from "@/lib/stripe";
import { getRouteUser } from "@/lib/supabase/server";
import { checkoutOrigin } from "@/lib/checkout-origin";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { formatCents } from "@/lib/catalysts";
import { playLinkFromRequest } from "@/lib/google-play-links";

export async function GET() {
  try {
    const price = await getStripe().prices.retrieve(getCatalystPriceId());
    return NextResponse.json({
      unitAmount: price.unit_amount ?? 0,
      currency: price.currency,
      type: price.type,
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 500 });
  }
}
export async function POST(req: Request) {
  try {
    const user = await getRouteUser(req);
    if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const body = (await req.json()) as {
      server_id?: unknown;
      quantity?: unknown;
      from?: unknown;
      platform?: unknown;
      play_token?: unknown;
    };
    const { server_id, quantity, from } = body;
    const fromApp = from === "app";
    // The Android app links out through Google Play, with a token the
    // purchase is reported to Google with (google-play-links.ts).
    const play = fromApp ? playLinkFromRequest(body) : null;
    if (play && "error" in play) return NextResponse.json({ error: play.error }, { status: 400 });
    if (typeof server_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(server_id)) {
      return NextResponse.json({ error: "Pick a space." }, { status: 400 });
    }
    const qty = typeof quantity === "number" ? Math.floor(quantity) : NaN;
    if (!Number.isFinite(qty) || qty < 1 || qty > 99) {
      return NextResponse.json({ error: "Quantity must be 1–99." }, { status: 400 });
    }

    const limit = rateLimit(`checkout:catalysts:${user.id}`, 10, 60_000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);
    const origin = checkoutOrigin(req);

    let priceId: string;
    try {
      priceId = getCatalystPriceId();
    } catch {
      return NextResponse.json(
        { error: "Catalyst billing is not configured correctly. Please contact support." },
        { status: 500 },
      );
    }
    const price = await getStripe().prices.retrieve(priceId);
    if (price.type !== "one_time") {
      console.error(
        `Catalyst price ${priceId} is "${price.type}" — switch it to one-time in the Stripe product catalogue.`,
      );
      return NextResponse.json(
        { error: "Catalyst billing is not configured correctly. Please contact support." },
        { status: 500 },
      );
    }
    const unitAmount = price.unit_amount ?? 0;

    const order = {
      mode: "payment",
      customer_email: user.email,
      allow_promotion_codes: true,
      line_items: [{ price: priceId, quantity: qty }],
      metadata: {
        kind: "catalyst",
        user_id: user.id,
        server_id,
        quantity: String(qty),
        ...play?.metadata,
      },
      // The payment carries who bought what, so a refund or dispute can take
      // it back. Google Play purchases also keep the play_link mark.
      payment_intent_data: {
        metadata: {
          kind: "catalyst",
          user_id: user.id,
          server_id,
          quantity: String(qty),
          ...(play ? { play_link: "1" } : {}),
        } as Record<string, string>,
      },
    } satisfies Stripe.Checkout.SessionCreateParams;

    // The phone apps open a page Stripe hosts in the browser, which comes
    // back to /shop/purchased to add the Catalysts and reopen the app.
    if (fromApp) {
      const session = await createCheckoutSession({
        ...order,
        success_url: `${origin}/shop/purchased?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/shop/purchased?cancelled=1`,
      });
      return NextResponse.json({ url: session.url, total: formatCents(unitAmount * qty) });
    }

    const session = await createCheckoutSession({
      ...order,
      ui_mode: "elements",
      return_url: `${origin}/app?catalysts=${server_id}`,
    });

    return NextResponse.json({
      clientSecret: session.client_secret,
      total: formatCents(unitAmount * qty),
      unitAmount,
      currency: price.currency,
    });
  } catch (err) {
    console.error("Stripe catalyst checkout error:", err);
    const message = err instanceof Error ? err.message : "";
    if (/STRIPE_SECRET_KEY/.test(message)) {
      return NextResponse.json(
        { error: "Billing is not configured on this space yet." },
        { status: 500 },
      );
    }
    return NextResponse.json({ error: "Failed to start checkout" }, { status: 500 });
  }
}
