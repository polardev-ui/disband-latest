import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;

const PAGE = 1000;
/** Ids per lookup: they travel in the URL, so a whole page at once is too long. */
const LOOKUP = 100;

const MESSAGE =
  "id, content, attachment_url, attachment_name, attachments, reply_to_id, created_at, edited_at";

/**
 * Everything tied to one account, as JSON text in pieces, so a long history
 * never has to fit in memory. Any failed read throws: a file that quietly
 * misses things is worse than an error, as there may be no second chance.
 *
 * Reads through the service role, so that messages in spaces someone has since
 * left are included. That skips the database's own privacy rules, so every
 * query here must be limited to `userId`. Only what they wrote is included,
 * never other people's messages.
 */
export async function* exportAccount(
  db: SupabaseClient,
  user: { id: string; email?: string },
): AsyncGenerator<string> {
  const uid = user.id;

  async function* pages(table: string, columns: string, column: string, order: string[]): AsyncGenerator<Row[]> {
    for (let from = 0; ; ) {
      let query = db.from(table).select(columns).eq(column, uid);
      for (const key of order) query = query.order(key);
      const { data, error } = await query.range(from, from + PAGE - 1);
      if (error) throw new Error(`${table}: ${error.message}`);
      const rows = (data ?? []) as unknown as Row[];
      if (rows.length === 0) return;
      yield rows;
      from += rows.length;
    }
  }

  async function all(table: string, columns: string, column: string, order: string[]): Promise<Row[]> {
    const rows: Row[] = [];
    for await (const page of pages(table, columns, column, order)) rows.push(...page);
    return rows;
  }

  async function one(table: string, columns = "*", column = "user_id"): Promise<Row | null> {
    const { data, error } = await db.from(table).select(columns).eq(column, uid).maybeSingle();
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as unknown as Row | null;
  }

  /** Looks rows up by id, remembering them between pages. */
  function lookup(table: string, columns: string) {
    const known = new Map<string, Row>();
    return async (ids: unknown[]): Promise<Map<string, Row>> => {
      const missing = [...new Set(ids.filter((id): id is string => typeof id === "string" && !known.has(id)))];
      for (let i = 0; i < missing.length; i += LOOKUP) {
        const { data, error } = await db.from(table).select(columns).in("id", missing.slice(i, i + LOOKUP));
        if (error) throw new Error(`${table}: ${error.message}`);
        for (const row of (data ?? []) as unknown as Row[]) known.set(row.id as string, row);
      }
      return known;
    };
  }

  const people = lookup("profiles", "id, username, display_name");
  const spaces = lookup("servers", "id, name, owner_id");
  const channels = lookup("channels", "id, name, server_id");
  const groups = lookup("group_chats", "id, name");
  const username = (known: Map<string, Row>, id: unknown) => known.get(id as string)?.username ?? null;

  async function* list(key: string, source: AsyncIterable<Row[]>): AsyncGenerator<string> {
    yield `,\n"${key}": [`;
    let first = true;
    for await (const rows of source) {
      if (rows.length === 0) continue;
      yield (first ? "\n" : ",\n") + rows.map((row) => JSON.stringify(row)).join(",\n");
      first = false;
    }
    yield "\n]";
  }

  const field = (key: string, value: unknown) => `,\n"${key}": ${JSON.stringify(value, null, 2)}`;

  yield `{\n"export": ${JSON.stringify({
    generated_at: new Date().toISOString(),
    note: "Messages are the ones you wrote. Pictures and files are listed as links, not included. Secret Chats are left out.",
  }, null, 2)}`;

  const [profile, subscription, streak, wallet, theme, appearance] = await Promise.all([
    one("profiles", "*", "id"),
    one("subscriptions", "plan, status, provider, first_subscribed_at, tenure_months, current_period_end, cancel_at_period_end"),
    one("user_streaks"),
    one("wallets"),
    one("user_themes"),
    one("user_appearance"),
  ]);
  yield field("account", { id: uid, email: user.email ?? null, profile, subscription, streak, wallet, theme, appearance });

  const [badges, shopItems, gifs, saved, reviews, tickets] = await Promise.all([
    all("user_badges", "badge_key, awarded_at", "user_id", ["badge_key"]),
    all("user_shop_items", "item_id, acquired_at", "user_id", ["item_id"]),
    all("favorite_gifs", "url, title, created_at", "user_id", ["created_at", "id"]),
    all("saved_messages", "context, message_id, container_id, note, remind_at, created_at", "user_id", ["created_at", "id"]),
    all("app_reviews", "stars, body, alias, anonymous, created_at, updated_at", "user_id", ["created_at", "id"]),
    all("support_tickets", "subject, status, created_at", "user_id", ["created_at", "id"]),
  ]);
  yield field("badges", badges);
  yield field("shop_items", shopItems);
  yield field("favourite_gifs", gifs);
  yield field("saved_messages", saved);
  yield field("reviews", reviews);
  yield field("support_tickets", tickets);

  const [sent, received] = await Promise.all([
    all("friendships", "requester_id, addressee_id, status, created_at", "requester_id", ["created_at", "id"]),
    all("friendships", "requester_id, addressee_id, status, created_at", "addressee_id", ["created_at", "id"]),
  ]);
  const friendIds = [...sent.map((f) => f.addressee_id), ...received.map((f) => f.requester_id)];
  const friends = await people(friendIds);
  yield field("friends", [...sent, ...received].map((f, i) => ({
    username: username(friends, friendIds[i]),
    display_name: friends.get(friendIds[i] as string)?.display_name ?? null,
    status: f.status,
    sent_by_you: f.requester_id === uid,
    since: f.created_at,
  })));

  const memberships = await all("server_members", "server_id, role, joined_at", "user_id", ["joined_at", "server_id"]);
  const joined = await spaces(memberships.map((m) => m.server_id));
  yield field("spaces", memberships.map((m) => {
    const space = joined.get(m.server_id as string);
    return { id: m.server_id, name: space?.name ?? null, role: m.role, owned_by_you: space?.owner_id === uid, joined_at: m.joined_at };
  }));

  yield* list("notes", pages("notes", `${MESSAGE.replace("attachments, ", "")}, pinned`, "user_id", ["created_at", "id"]));

  yield* list("space_messages", (async function* () {
    for await (const rows of pages("messages", `${MESSAGE}, channel_id`, "author_id", ["created_at", "id"])) {
      const inChannels = await channels(rows.map((m) => m.channel_id));
      const inSpaces = await spaces([...inChannels.values()].map((c) => c.server_id));
      yield rows.map((m) => {
        const channel = inChannels.get(m.channel_id as string);
        return { space: inSpaces.get(channel?.server_id as string)?.name ?? null, channel: channel?.name ?? null, ...m };
      });
    }
  })());

  // Secret Chats are promised to disappear, so nothing from one that is still
  // running, or that this person has already left, is written to a file.
  const threads = new Map<string, Row>();
  for (const side of ["user_a", "user_b"]) {
    for (const t of await all("dm_threads", "id, user_a, user_b, secret_mode", side, ["created_at", "id"])) {
      threads.set(t.id as string, t);
    }
  }
  const clearedAt = new Map(
    (await all("dm_secret_clears", "thread_id, cleared_at", "user_id", ["thread_id"]))
      .map((c) => [c.thread_id as string, c.cleared_at as string]),
  );

  yield* list("direct_messages", (async function* () {
    for await (const rows of pages("dm_messages", `${MESSAGE}, thread_id`, "author_id", ["created_at", "id"])) {
      const kept = rows.filter((m) => {
        const id = m.thread_id as string;
        const cleared = clearedAt.get(id);
        return threads.get(id)?.secret_mode === "off" && !(cleared && Date.parse(m.created_at as string) <= Date.parse(cleared));
      });
      const other = (m: Row) => {
        const t = threads.get(m.thread_id as string);
        return t?.user_a === uid ? t?.user_b : t?.user_a;
      };
      const known = await people(kept.map(other));
      yield kept.map((m) => ({ to: username(known, other(m)), ...m }));
    }
  })());

  yield* list("group_messages", (async function* () {
    for await (const rows of pages("group_messages", `${MESSAGE}, group_id`, "author_id", ["created_at", "id"])) {
      const known = await groups(rows.map((m) => m.group_id));
      yield rows.map((m) => ({ group: known.get(m.group_id as string)?.name ?? null, ...m }));
    }
  })());

  yield* list("reactions", pages("message_reactions", "context_type, message_id, emoji, created_at", "user_id", ["created_at", "id"]));
  yield* list("polls", pages("polls", "id, question, options, closed, created_at", "author_id", ["created_at", "id"]));

  yield "\n}\n";
}
