import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type Stripe from "stripe";
import { Logo } from "@/components/ui/Logo";
import { rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request-ip";
import { isCheckoutSessionId, purchaseKind, purchaseState } from "@/lib/shop-purchase";
import { grantShopPurchase } from "@/lib/shop-purchase.server";
import { grantCatalystPurchase, grantPlanCheckout, grantStreakRestore } from "@/lib/checkout-grants.server";
import { getStripe } from "@/lib/stripe";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your purchase", robots: { index: false, follow: false } };

/**
 * The phone apps open these; they bring Disband back to the front. `shop`
 * lands on the shop, `purchased` wherever the buyer was (the plan or the
 * space's Catalysts update by themselves).
 */
const SHOP_LINK = "disband://shop";
const APP_LINK = "disband://purchased";

type Outcome =
  | { kind: "bought"; itemId: string; name: string; summary: string | null; avatarUrl: string | null; displayName: string }
  | { kind: "plan"; plan: "aero" | "lite" }
  | { kind: "catalyst"; serverId: string; quantity: number; spaceName: string; iconUrl: string | null }
  | { kind: "streak"; streak: number }
  | { kind: "processing" | "refunded" | "cancelled" | "invalid" | "busy" | "error" | "streak-late" };

/** Where "Back to Disband" and the web link go for each outcome. */
function links(outcome: Outcome): { app: string; web: string } {
  switch (outcome.kind) {
    case "bought":
      return {
        app: `${SHOP_LINK}?item=${encodeURIComponent(outcome.itemId)}`,
        web: `/app?shop=${encodeURIComponent(outcome.itemId)}`,
      };
    case "plan":
      return { app: `${APP_LINK}?plan=${outcome.plan}`, web: "/app" };
    case "catalyst":
      return {
        app: `${APP_LINK}?space=${encodeURIComponent(outcome.serverId)}`,
        web: `/app?catalysts=${encodeURIComponent(outcome.serverId)}`,
      };
    case "streak":
    case "streak-late":
      return { app: `${APP_LINK}?streak=1`, web: "/app?settings=streak" };
    default:
      return { app: APP_LINK, web: "/app" };
  }
}

/**
 * Where Stripe sends someone who paid in the iPhone or Android app: for a
 * shop item, Aero or Lite, or Catalysts for a space. The session id in the
 * address is checked with Stripe here on the server, what was bought goes to
 * the account that started the checkout (as the webhook would do it,
 * whichever is first) and the page shows it, with a button back into the
 * app. Nobody needs to be signed in on this browser: the session itself says
 * whose purchase it is.
 */
export default async function PurchasedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const outcome = await resolve(params.session_id, params.cancelled === "1");
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-secondary px-6 py-12">
      <div className="flex w-full max-w-[440px] flex-col items-center text-center">
        {outcome.kind === "bought" ? (
          <Bought {...outcome} />
        ) : outcome.kind === "plan" ? (
          <PlanOn {...outcome} />
        ) : outcome.kind === "catalyst" ? (
          <CatalystsAdded {...outcome} />
        ) : outcome.kind === "streak" ? (
          <StreakRestored {...outcome} />
        ) : (
          <Message kind={outcome.kind} />
        )}
        <a
          href={links(outcome).app}
          className="mt-8 flex h-12 w-full items-center justify-center rounded-xl bg-brand text-[16px] font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          Back to Disband
        </a>
        <Link
          href={links(outcome).web}
          className="mt-4 text-[13px] font-medium text-text-muted transition-colors hover:text-text-normal"
        >
          Open Disband on the web instead
        </Link>
      </div>
    </div>
  );
}

async function resolve(sessionId: unknown, cancelled: boolean): Promise<Outcome> {
  if (cancelled) return { kind: "cancelled" };
  if (!isCheckoutSessionId(sessionId)) return { kind: "invalid" };

  // Every visit asks Stripe, so keep a guesser from making it do that all day.
  const ip = getClientIp({ headers: await headers() } as Request);
  if (!rateLimit(`shop:purchased:${ip}`, 20, 60_000).allowed) return { kind: "busy" };

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
  } catch (err) {
    const missing = (err as { statusCode?: number })?.statusCode === 404;
    if (!missing) console.error("Shop purchase page: couldn't read the session", err);
    return { kind: missing ? "invalid" : "error" };
  }

  const kind = purchaseKind(session);
  const state = purchaseState(session);
  if (!kind || state === "not-ours") return { kind: "invalid" };
  if (state !== "paid") return { kind: state };

  const supabase = getServiceSupabase();
  if (!supabase) return { kind: "error" };

  if (kind === "plan") {
    try {
      const plan = await grantPlanCheckout(session, { keepOther: true });
      return plan === "aero" || plan === "lite" ? { kind: "plan", plan } : { kind: "invalid" };
    } catch (err) {
      console.error("Purchase page: couldn't turn the plan on", err);
      return { kind: "error" };
    }
  }

  if (kind === "catalyst") {
    try {
      const granted = await grantCatalystPurchase(supabase, session);
      if (!granted) return { kind: "invalid" };
      const { data: server } = await supabase.from("servers").select("name, icon_url").eq("id", granted.serverId).maybeSingle();
      return {
        kind: "catalyst",
        serverId: granted.serverId,
        quantity: granted.quantity,
        spaceName: server?.name ?? "your space",
        iconUrl: server?.icon_url ?? null,
      };
    } catch (err) {
      console.error("Purchase page: couldn't add the Catalysts", err);
      return { kind: "error" };
    }
  }

  if (kind === "streak") {
    try {
      const result = await grantStreakRestore(supabase, session);
      if (!result) return { kind: "invalid" };
      if (result.status === "unapplied") return { kind: "streak-late" };
      const { data: row } = await supabase
        .from("user_streaks")
        .select("current_streak")
        .eq("user_id", session.metadata?.user_id ?? "")
        .maybeSingle();
      return { kind: "streak", streak: result.streak ?? row?.current_streak ?? 0 };
    } catch (err) {
      console.error("Purchase page: couldn't restore the streak", err);
      return { kind: "error" };
    }
  }

  try {
    const { ownerId, itemId } = await grantShopPurchase(supabase, session);
    const [{ data: item }, { data: owner }] = await Promise.all([
      supabase.from("shop_items").select("name, description").eq("id", itemId).maybeSingle(),
      supabase.from("profiles").select("display_name, username, avatar_url").eq("id", ownerId).maybeSingle(),
    ]);
    return {
      kind: "bought",
      itemId,
      name: item?.name ?? "Your item",
      // What it does on hover means nothing to someone about to go back to a phone.
      summary: item?.description?.split(" Hover")[0] ?? null,
      avatarUrl: owner?.avatar_url ?? null,
      displayName: owner?.display_name || owner?.username || "You",
    };
  } catch (err) {
    console.error("Shop purchase page: couldn't give the item", err);
    return { kind: "error" };
  }
}

function Bought({ itemId, name, summary, avatarUrl, displayName }: Extract<Outcome, { kind: "bought" }>) {
  return (
    <>
      {/* The photo, with the decoration centred on it at twice its size, as the apps draw it. */}
      <div className="relative mb-6 flex h-[220px] w-[220px] items-center justify-center">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatarUrl} alt="" className="h-[110px] w-[110px] rounded-full object-cover" />
        ) : (
          <div className="flex h-[110px] w-[110px] items-center justify-center rounded-full bg-brand text-[40px] font-semibold text-white">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/decorations/${encodeURIComponent(itemId)}.png`} alt="" className="pointer-events-none absolute inset-0 h-full w-full" />
      </div>
      <p className="text-[13px] font-semibold uppercase tracking-wide text-brand">Payment complete</p>
      <h1 className="mt-2 text-[26px] font-semibold text-text-normal">{name} is yours</h1>
      {summary && <p className="mt-2 text-[15px] leading-relaxed text-text-muted">{summary}</p>}
      <p className="mt-4 text-[15px] leading-relaxed text-text-normal">
        It&apos;s on {displayName === "You" ? "your" : `${displayName}'s`} account now. Go back to Disband and put it on from the Shop.
      </p>
    </>
  );
}

const PLAN_NAMES = { aero: "Aero", lite: "Lite" } as const;

function PlanOn({ plan }: Extract<Outcome, { kind: "plan" }>) {
  const name = PLAN_NAMES[plan];
  return (
    <>
      <Logo adaptive size={56} className="h-14 w-14" priority />
      <p className="mt-6 text-[13px] font-semibold uppercase tracking-wide text-brand">Payment complete</p>
      <h1 className="mt-2 text-[26px] font-semibold text-text-normal">{name} is on</h1>
      <p className="mt-4 text-[15px] leading-relaxed text-text-normal">
        Your account has {name} now, on every device. Go back to Disband and it&apos;s ready.
      </p>
      <p className="mt-3 text-[13px] leading-relaxed text-text-muted">
        Stripe has emailed your receipt. To change or cancel {name}, sign in at disband.dev and open Settings.
      </p>
    </>
  );
}

function CatalystsAdded({ quantity, spaceName, iconUrl }: Extract<Outcome, { kind: "catalyst" }>) {
  const noun = quantity === 1 ? "Catalyst" : "Catalysts";
  return (
    <>
      {iconUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={iconUrl} alt="" className="h-20 w-20 rounded-[24px] object-cover" />
      ) : (
        <div className="flex h-20 w-20 items-center justify-center rounded-[24px] bg-brand text-[32px] font-semibold text-white">
          {spaceName.slice(0, 1).toUpperCase()}
        </div>
      )}
      <p className="mt-6 text-[13px] font-semibold uppercase tracking-wide text-brand">Payment complete</p>
      <h1 className="mt-2 text-[26px] font-semibold text-text-normal">
        {quantity} {noun} added
      </h1>
      <p className="mt-4 text-[15px] leading-relaxed text-text-normal">
        {quantity === 1 ? "It's" : "They're"} boosting {spaceName} now. Go back to Disband to see its new level.
      </p>
    </>
  );
}

function StreakRestored({ streak }: Extract<Outcome, { kind: "streak" }>) {
  return (
    <>
      <Logo adaptive size={56} className="h-14 w-14" priority />
      <p className="mt-6 text-[13px] font-semibold uppercase tracking-wide text-brand">Payment complete</p>
      <h1 className="mt-2 text-[26px] font-semibold text-text-normal">Your streak is back</h1>
      <p className="mt-4 text-[15px] leading-relaxed text-text-normal">
        {streak > 0 ? `It's ${streak} days in a row again. ` : ""}Open Disband every day to keep it going.
      </p>
    </>
  );
}

const MESSAGES: Record<Exclude<Outcome["kind"], "bought" | "plan" | "catalyst" | "streak">, { title: string; body: string }> = {
  processing: {
    title: "Your payment is on its way",
    body: "Stripe hasn't confirmed it yet. What you bought will be on your account as soon as it has.",
  },
  refunded: { title: "This purchase was refunded", body: "The payment was returned, so it isn't on your account." },
  cancelled: { title: "No charge made", body: "You left the checkout before paying. Nothing was taken from your card." },
  invalid: {
    title: "We couldn't find that purchase",
    body: "This link doesn't match a purchase. If you were charged, what you bought is still on its way to your account.",
  },
  "streak-late": {
    title: "That streak had already moved on",
    body: "A newer break replaced the one you paid to restore, so nothing changed and your payment has been refunded.",
  },
  busy: { title: "One moment", body: "Too many tries from here just now. Wait a minute, then reload this page." },
  error: {
    title: "Something went wrong",
    body: "We couldn't check your purchase just now. If you paid, it will still reach your account. Reload to try again.",
  },
};

function Message({ kind }: { kind: Exclude<Outcome["kind"], "bought" | "plan" | "catalyst" | "streak"> }) {
  const { title, body } = MESSAGES[kind];
  return (
    <>
      <Logo adaptive size={44} className="h-11 w-11" priority />
      <h1 className="mt-5 text-[24px] font-semibold text-text-normal">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-text-muted">{body}</p>
    </>
  );
}
