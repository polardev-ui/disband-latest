import "server-only";
import { createSign } from "node:crypto";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { isPlayTransactionId, playPrice, playTokenFrom } from "@/lib/google-play-links";

/**
 * Reports purchases made through the Android app's Google Play link to
 * Google (Play Developer API, externalTransactions), as the external content
 * links program requires. See google-play-links.ts for the whole flow.
 *
 * Ids: a one-off purchase is its payment intent (pi_…); a subscription's
 * first payment is the subscription (sub_…) and each later payment its
 * invoice (in_…), all tied to the subscription. Google rejects an id it has
 * seen, so a redelivered webhook can't report anything twice.
 *
 * Needs GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: the JSON key of a Google Cloud
 * service account that has been invited in Play Console with access to
 * financial data. Without it, nothing is reported and the error log says so.
 */

const PACKAGE_NAME = process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.wsgpolar.disband";
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE_NAME}/externalTransactions`;
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const LINK_DETAILS = { linkType: "LINK_TO_DIGITAL_CONTENT_OFFER" } as const;

export type PlayReport = "reported" | "already" | "skipped" | "not-configured" | "rejected";

/** Thrown for a failure worth retrying, so the webhook answers 500 and Stripe sends it again. */
export class PlayReportRetry extends Error {}

type ServiceAccount = { client_email: string; private_key: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    // The JSON itself, or base64 of it (easier to paste into a dashboard).
    const parsed = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
    return typeof parsed.client_email === "string" && typeof parsed.private_key === "string" ? parsed : null;
  } catch {
    return null;
  }
}

let cachedAccess: { token: string; expires: number } | null = null;

/** An OAuth access token for the service account (a signed JWT exchanged with Google). */
async function accessToken(account: ServiceAccount): Promise<string> {
  if (cachedAccess && cachedAccess.expires > Date.now() + 60_000) return cachedAccess.token;
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email,
    scope: SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  let res: Response;
  try {
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${signature}`,
      }),
    });
  } catch (err) {
    throw new PlayReportRetry(`Couldn't reach Google to sign in: ${err instanceof Error ? err.message : err}`);
  }
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  // A bad key stays bad until someone fixes it, but retrying gives them the
  // days Stripe keeps trying to do that without losing the report.
  if (!res.ok || !json.access_token) throw new PlayReportRetry(`Google sign-in failed (${res.status})`);
  cachedAccess = { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return cachedAccess.token;
}

async function send(url: string, body: object, what: string): Promise<PlayReport> {
  const account = serviceAccount();
  if (!account) {
    console.error(
      `Google Play: couldn't report ${what}. Set GOOGLE_PLAY_SERVICE_ACCOUNT_JSON so purchases made ` +
        "through the Android app's Google Play link are reported, as the external content links program requires.",
    );
    return "not-configured";
  }
  const token = await accessToken(account);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new PlayReportRetry(`Couldn't reach Google to report ${what}: ${err instanceof Error ? err.message : err}`);
  }
  if (res.ok) return "reported";
  const detail = (await res.text().catch(() => "")).slice(0, 500);
  if (res.status === 409 || /ALREADY_EXISTS|already exists/i.test(detail)) return "already";
  if (res.status === 401 || res.status === 403) cachedAccess = null;
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
    throw new PlayReportRetry(`Google Play refused ${what} for now (${res.status}): ${detail}`);
  }
  // Anything else won't get better by sending it again.
  console.error(`Google Play rejected ${what} (${res.status}): ${detail}`);
  return "rejected";
}

function createUrl(transactionId: string): string {
  return `${API}?externalTransactionId=${encodeURIComponent(transactionId)}`;
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

function rfc3339(seconds: number | null | undefined): string {
  return new Date((seconds ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
}

/**
 * A checkout that was started through Google Play's link and is now paid: a
 * shop item, Catalysts, or the first payment of Aero or Lite.
 */
export async function reportCheckoutToGoogle(session: Stripe.Checkout.Session): Promise<PlayReport> {
  const token = playTokenFrom(session.metadata);
  if (!token) return "skipped";
  const total = session.amount_total ?? 0;
  if (total <= 0) return "skipped"; // nothing paid, nothing owed (a 100% promotion code)

  const tax = session.total_details?.amount_tax ?? 0;
  const currency = session.currency ?? "usd";
  const common = {
    originalPreTaxAmount: playPrice(total - tax, currency),
    originalTaxAmount: playPrice(tax, currency),
    transactionTime: rfc3339(session.created),
    userTaxAddress: { regionCode: session.customer_details?.address?.country ?? "US" },
    externalContentLinkDetails: LINK_DETAILS,
  };

  if (session.mode === "subscription") {
    const subscriptionId = idOf(session.subscription);
    if (!isPlayTransactionId(subscriptionId)) return "skipped";
    return send(
      createUrl(subscriptionId),
      {
        ...common,
        recurringTransaction: {
          externalTransactionToken: token,
          initialExternalTransactionId: subscriptionId,
          externalSubscription: { subscriptionType: "RECURRING" },
        },
      },
      `subscription ${subscriptionId}`,
    );
  }

  const paymentId = idOf(session.payment_intent);
  if (!isPlayTransactionId(paymentId)) return "skipped";
  return send(
    createUrl(paymentId),
    { ...common, oneTimeTransaction: { externalTransactionToken: token } },
    `payment ${paymentId}`,
  );
}

/** A later payment of a subscription first bought through Google Play's link. */
export async function reportRenewalToGoogle(invoice: Stripe.Invoice, subscription: Stripe.Subscription): Promise<PlayReport> {
  if (subscription.metadata?.play_link !== "1") return "skipped";
  // The first payment was reported with the checkout.
  if (invoice.billing_reason === "subscription_create") return "skipped";
  if (invoice.amount_paid <= 0 || !isPlayTransactionId(invoice.id) || !isPlayTransactionId(subscription.id)) return "skipped";

  const tax = (invoice.total_taxes ?? []).reduce((sum, t) => sum + (t.amount ?? 0), 0);
  return send(
    createUrl(invoice.id),
    {
      originalPreTaxAmount: playPrice(invoice.amount_paid - tax, invoice.currency),
      originalTaxAmount: playPrice(tax, invoice.currency),
      transactionTime: rfc3339(invoice.status_transitions?.paid_at ?? invoice.created),
      userTaxAddress: { regionCode: invoice.customer_address?.country ?? "US" },
      externalContentLinkDetails: LINK_DETAILS,
      recurringTransaction: {
        initialExternalTransactionId: subscription.id,
        externalSubscription: { subscriptionType: "RECURRING" },
      },
    },
    `renewal ${invoice.id}`,
  );
}

/** Which reported transaction a charge paid for, if it came through Google Play's link. */
async function transactionForCharge(charge: Stripe.Charge): Promise<string | null> {
  const paymentId = idOf(charge.payment_intent);
  if (!paymentId) return null;
  // One-off purchases carry the mark on the payment itself.
  if (charge.metadata?.play_link === "1") return isPlayTransactionId(paymentId) ? paymentId : null;

  // A subscription payment: find its invoice, then the subscription's mark.
  const stripe = getStripe();
  const payments = await stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentId },
    expand: ["data.invoice"],
    limit: 1,
  });
  const invoice = payments.data[0]?.invoice;
  if (!invoice || typeof invoice === "string" || invoice.deleted) return null;
  const ref = invoice.parent?.subscription_details?.subscription;
  const subscriptionId = idOf(ref);
  if (!subscriptionId) return null;
  const subscription = typeof ref === "object" && ref ? ref : await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata?.play_link !== "1") return null;
  const id = invoice.billing_reason === "subscription_create" ? subscriptionId : invoice.id;
  return isPlayTransactionId(id) ? id : null;
}

/**
 * A refund of something bought through Google Play's link, reported when
 * Stripe says a charge was refunded (once per refund). A single refund of the
 * whole charge is a full refund; otherwise the newest refund is reported on
 * its own, under its Stripe id, which Google won't take twice.
 */
export async function reportRefundToGoogle(charge: Stripe.Charge): Promise<PlayReport> {
  if (!(charge.amount_refunded > 0)) return "skipped";
  const transactionId = await transactionForCharge(charge);
  if (!transactionId) return "skipped";
  const url = `${API}/${encodeURIComponent(transactionId)}:refund`;

  // Newest first.
  const refunds = (await getStripe().refunds.list({ charge: charge.id, limit: 100 })).data.filter(
    (r) => r.status === "succeeded" || r.status === "pending",
  );
  const newest = refunds[0];
  if (!newest) return "skipped";
  if (charge.refunded && refunds.length === 1) {
    return send(url, { refundTime: rfc3339(newest.created), fullRefund: {} }, `refund of ${transactionId}`);
  }
  // Disband collects no sales tax, so all of a refund is pre-tax.
  return send(
    url,
    {
      refundTime: rfc3339(newest.created),
      partialRefund: { refundId: newest.id, refundPreTaxAmount: playPrice(newest.amount, newest.currency) },
    },
    `refund ${newest.id} of ${transactionId}`,
  );
}
