import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Gives a bought shop item to its owner: the buyer, or the friend it was a
 * gift for. Used by the Stripe webhook and by the page Stripe sends phone
 * buyers back to (/shop/purchased), whichever gets there first. Ownership is
 * one row per person per item, so the second is a no-op. A gift tells its
 * recipient once, from whichever call actually gave it.
 *
 * Call only for a session `shopPurchaseState` says is paid.
 */
export async function grantShopPurchase(
  supabase: SupabaseClient,
  session: Stripe.Checkout.Session,
): Promise<{ ownerId: string; itemId: string; granted: boolean }> {
  const buyerId = session.metadata?.user_id;
  const itemId = session.metadata?.item_id;
  if (!buyerId || !itemId) throw new Error("Shop session without a buyer or item");
  const recipientId = session.metadata?.recipient_id || null;
  const ownerId = recipientId ?? buyerId;

  // The session id is kept for the audit trail and for reconciling a refund.
  const { data: granted, error } = await supabase
    .from("user_shop_items")
    .upsert(
      { user_id: ownerId, item_id: itemId, stripe_session_id: session.id },
      { onConflict: "user_id,item_id", ignoreDuplicates: true },
    )
    .select("item_id");
  if (error) throw new Error(error.message);

  if (recipientId && granted?.length) {
    const [{ data: buyer }, { data: item }] = await Promise.all([
      supabase.from("profiles").select("display_name, username").eq("id", buyerId).maybeSingle(),
      supabase.from("shop_items").select("name, category").eq("id", itemId).maybeSingle(),
    ]);
    const from = buyer?.display_name || buyer?.username || "Someone";
    await supabase.from("notifications").insert({
      user_id: recipientId,
      type: "gift",
      title: "You got a gift",
      body: `${from} gifted you ${item?.name ?? "something"} from the Shop. Wear it from the Shop.`,
      link: `shop:${item?.category ?? "ring"}`,
    });
  }
  return { ownerId, itemId, granted: !!granted?.length };
}
