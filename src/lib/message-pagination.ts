import type { SupabaseClient } from "@supabase/supabase-js";
import type { MessageContext, MessageReaction } from "@/lib/messages";

export const MESSAGE_PAGE_SIZE = 25;

/**
 * Keeps a live conversation's rows within the history cap as messages arrive.
 *
 * This used to cut back to one page (25 rows) on every send. Short messages
 * sent in a row then pushed everyone else's off the top until the screen
 * showed only your own lines under "Load earlier messages", and the history
 * reappeared when someone else's message reloaded it. The cap is the same
 * one scrollback uses, far more than a screen holds.
 */
export function trimToLatestWindow<T>(messages: T[]): { messages: T[]; trimmed: boolean } {
  if (messages.length <= MAX_HISTORY_ROWS) {
    return { messages, trimmed: false };
  }
  return { messages: messages.slice(-MAX_HISTORY_ROWS), trimmed: true };
}

/**
 * Cap for scrollback history. Realtime inserts trim to the latest window,
 * but paging up (`loadMore*`) prepends indefinitely — an afternoon of
 * scrolling back can accumulate thousands of full message rows (each with
 * an author profile, reactions, embeds) in state. Past this cap the oldest
 * rows are dropped; `hasMore` stays true so scrolling back up refetches
 * them. 200 rows is far beyond any viewport while keeping refetch rare.
 */
export const MAX_HISTORY_ROWS = 200;

export function capHistoryRows<T>(rows: T[]): { rows: T[]; trimmed: boolean } {
  if (rows.length <= MAX_HISTORY_ROWS) return { rows, trimmed: false };
  return { rows: rows.slice(rows.length - MAX_HISTORY_ROWS), trimmed: true };
}

export async function loadReactionsForMessages(
  supabase: SupabaseClient,
  context: MessageContext,
  messageIds: string[],
): Promise<MessageReaction[]> {
  if (!messageIds.length) return [];
  const { data } = await supabase
    .from("message_reactions")
    .select("*")
    .eq("context_type", context)
    .in("message_id", messageIds);
  return (data ?? []) as MessageReaction[];
}

export function mergeReactions(
  prev: MessageReaction[],
  context: MessageContext,
  incoming: MessageReaction[],
  messageIds: string[],
): MessageReaction[] {
  const idSet = new Set(messageIds);
  return [...prev.filter((r) => r.context_type !== context || !idSet.has(r.message_id)), ...incoming];
}

export function replaceReactionsForContext(
  prev: MessageReaction[],
  context: MessageContext,
  incoming: MessageReaction[],
): MessageReaction[] {
  return [...prev.filter((r) => r.context_type !== context), ...incoming];
}

export function paginateDescendingRows<T>(rows: T[] | null): { rows: T[]; hasMore: boolean } {
  const list = rows ?? [];
  const hasMore = list.length > MESSAGE_PAGE_SIZE;
  const page = hasMore ? list.slice(0, MESSAGE_PAGE_SIZE) : list;
  return { rows: [...page].reverse(), hasMore };
}
