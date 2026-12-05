import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type Stripe from "stripe";
import { Logo } from "@/components/ui/Logo";
import { rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request-ip";
import { isCheckoutSessionId, shopPurchaseState } from "@/lib/shop-purchase";
import { grantShopPurchase } from "@/lib/shop-purchase.server";
import { getStripe } from "@/lib/stripe";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your purchase", robots: { index: false, follow: false } };

/** The phone apps open this; it brings Disband back to the front, on the shop. */
const APP_LINK = "disband://shop";

type Outcome =
  | { kind: "bought"; itemId: string; name: string; summary: string | null; avatarUrl: string | null; displayName: string }
  | { kind: "processing" | "refunded" | "cancelled" | "invalid" | "busy" | "error" };

/**
 * Where Stripe sends someone who bought from the shop in the iPhone or Android
 * app. The session id in the address is checked with Stripe here on the
 * server, the item goes to the account that started the checkout (as the
 * webhook would do it, whichever is first) and the page shows it, with a
 * button back into the app. Nobody needs to be signed in on this browser:
 * the session itself says whose purchase it is.
 */
export default async function PurchasedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const outcome = await resolve(params.session_id, params.cancelled === "1");
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-secondary px-6 py-12">
      <div className="flex w-full max-w-[440px] flex-col items-center text-center">
        {outcome.kind === "bought" ? <Bought {...outcome} /> : <Message kind={outcome.kind} />}
        <a
          href={outcome.kind === "bought" ? `${APP_LINK}?item=${encodeURIComponent(outcome.itemId)}` : APP_LINK}
          className="mt-8 flex h-12 w-full items-center justify-center rounded-xl bg-brand text-[16px] font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          Back to Disband
        </a>
        <Link
          href={outcome.kind === "bought" ? `/app?shop=${encodeURIComponent(outcome.itemId)}` : "/app"}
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

  const state = shopPurchaseState(session);
  if (state === "not-shop") return { kind: "invalid" };
  if (state !== "paid") return { kind: state };

  const supabase = getServiceSupabase();
  if (!supabase) return { kind: "error" };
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

const MESSAGES: Record<Exclude<Outcome["kind"], "bought">, { title: string; body: string }> = {
  processing: {
    title: "Your payment is on its way",
    body: "Stripe hasn't confirmed it yet. Your item will be on your account as soon as it has, and you'll find it in the Shop.",
  },
  refunded: { title: "This purchase was refunded", body: "The payment was returned, so the item isn't on your account." },
  cancelled: { title: "No charge made", body: "You left the checkout before paying. Nothing was taken from your card." },
  invalid: {
    title: "We couldn't find that purchase",
    body: "This link doesn't match a purchase. If you were charged, your item is still on its way to your account.",
  },
  busy: { title: "One moment", body: "Too many tries from here just now. Wait a minute, then reload this page." },
  error: {
    title: "Something went wrong",
    body: "We couldn't check your purchase just now. If you paid, your item will still reach your account. Reload to try again.",
  },
};

function Message({ kind }: { kind: Exclude<Outcome["kind"], "bought"> }) {
  const { title, body } = MESSAGES[kind];
  return (
    <>
      <Logo adaptive size={44} className="h-11 w-11" priority />
      <h1 className="mt-5 text-[24px] font-semibold text-text-normal">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-text-muted">{body}</p>
    </>
  );
}
