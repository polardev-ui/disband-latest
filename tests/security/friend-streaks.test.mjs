import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const ana = "00000000-0000-0000-0000-0000000000a1";
const bo = "00000000-0000-0000-0000-0000000000b2";
const bot = "00000000-0000-0000-0000-0000000000c3";

/** DMs, notifications and the two streak migrations. */
async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${ana}'), ('${bo}'), ('${bot}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.profiles (id uuid primary key, display_name text, username text, is_bot boolean default false);
    insert into public.profiles values ('${ana}', 'Ana', 'ana', false), ('${bo}', '', 'bo', false), ('${bot}', 'Robo', 'robo', true);
    create table public.notifications (id serial primary key, user_id uuid, type text, title text, body text, link text, read boolean default false, created_at timestamptz default now());
    create table public.badges (key text primary key, name text, description text, category text, accent text, sort int, automatic boolean);
    create table public.user_badges (user_id uuid, badge_key text, awarded_at timestamptz default now(), visible boolean default true, metadata jsonb not null default '{}', primary key (user_id, badge_key));
    create function public.award_badge(p_user uuid, p_key text, p_meta jsonb default '{}'::jsonb) returns void language sql as $$
      insert into public.user_badges (user_id, badge_key, metadata) values (p_user, p_key, p_meta)
      on conflict (user_id, badge_key) do update set metadata = excluded.metadata; $$;
    create table public.dm_threads (
      id uuid primary key default gen_random_uuid(), user_a uuid not null, user_b uuid not null,
      created_at timestamptz default now(), last_message_at timestamptz, last_message_preview text,
      requested_by uuid, accepted_at timestamptz, request_ignored_at timestamptz);
    create table public.dm_messages (
      id uuid primary key default gen_random_uuid(), thread_id uuid not null, author_id uuid not null,
      content text not null default '', created_at timestamptz not null default now());
  `);
  await pg.exec(await readFile("supabase/migrations/0306_streak_badge.sql", "utf8"));
  await pg.exec(await readFile("supabase/migrations/0307_friend_streaks.sql", "utf8"));
  // The trigger itself is from 0042; 0307 only replaces its function.
  await pg.exec(`create trigger dm_thread_last_message_insert after insert on public.dm_messages
    for each row execute function public.set_dm_thread_last_message();`);

  const thread = async (a, b, extra = "") =>
    (await pg.query(`insert into dm_threads (user_a, user_b${extra ? ", requested_by" : ""}) values ($1, $2${extra ? ", $1" : ""}) returning id`, [a, b])).rows[0].id;
  const send = (threadId, author, at) =>
    pg.query("insert into dm_messages (thread_id, author_id, content, created_at) values ($1, $2, 'hi', $3::timestamptz)", [threadId, author, at]);
  const streak = async (id) =>
    (await pg.query("select streak_count, streak_best, streak_day::text from dm_threads where id = $1", [id])).rows[0];
  const notes = async (uid) =>
    (await pg.query("select title, link from notifications where user_id = $1 order by id", [uid])).rows;
  return { pg, thread, send, streak, notes };
}

const day = (n) => `2026-12-${String(n).padStart(2, "0")}`;

test("a day counts once both people have sent, and the run grows day by day", async () => {
  const { thread, send, streak } = await db();
  const t = await thread(ana, bo);
  await send(t, ana, `${day(1)}T10:00:00Z`);
  assert.equal((await streak(t)).streak_count, 0, "one side alone isn't a day");
  await send(t, bo, `${day(1)}T11:00:00Z`);
  assert.deepEqual(await streak(t), { streak_count: 1, streak_best: 1, streak_day: day(1) });
  await send(t, ana, `${day(1)}T12:00:00Z`);
  assert.equal((await streak(t)).streak_count, 1, "more messages the same day don't add");
  await send(t, bo, `${day(2)}T09:00:00Z`);
  await send(t, ana, `${day(2)}T09:05:00Z`);
  assert.equal((await streak(t)).streak_count, 2);
});

test("a day without both of you starts it again", async () => {
  const { thread, send, streak } = await db();
  const t = await thread(ana, bo);
  for (const d of [1, 2, 3]) { await send(t, ana, `${day(d)}T10:00:00Z`); await send(t, bo, `${day(d)}T10:01:00Z`); }
  assert.equal((await streak(t)).streak_count, 3);
  await send(t, ana, `${day(4)}T10:00:00Z`); // Bo didn't reply on the 4th.
  await send(t, ana, `${day(5)}T10:00:00Z`);
  await send(t, bo, `${day(5)}T10:00:00Z`);
  assert.deepEqual(await streak(t), { streak_count: 1, streak_best: 3, streak_day: day(5) });
});

test("each side's day is their own time zone", async () => {
  const { pg, thread, send, streak } = await db();
  // Bo is in California (-8h): 23:00 and 02:00 UTC are 3pm and 6pm on consecutive days there.
  await pg.exec(`insert into user_streaks (user_id, tz_offset_min) values ('${bo}', -480), ('${ana}', -480)`);
  const t = await thread(ana, bo);
  await send(t, ana, `${day(1)}T23:00:00Z`);
  await send(t, bo, `${day(1)}T23:30:00Z`);
  await send(t, ana, `${day(3)}T02:00:00Z`);
  await send(t, bo, `${day(3)}T02:10:00Z`);
  assert.deepEqual(await streak(t), { streak_count: 2, streak_best: 2, streak_day: day(2) });
});

test("milestones tell both people, by name", async () => {
  const { thread, send, notes } = await db();
  const t = await thread(ana, bo);
  for (let d = 1; d <= 7; d++) { await send(t, ana, `${day(d)}T10:00:00Z`); await send(t, bo, `${day(d)}T10:01:00Z`); }
  assert.deepEqual(await notes(ana), [
    { title: "3-day streak with bo", link: `streak:dm:${t}:3` },
    { title: "7-day streak with bo", link: `streak:dm:${t}:7` },
  ]);
  assert.deepEqual((await notes(bo)).map((n) => n.title), ["3-day streak with Ana", "7-day streak with Ana"]);
});

test("no streaks with bots or before a message request is answered", async () => {
  const { pg, thread, send, streak } = await db();
  const withBot = await thread(ana, bot);
  await send(withBot, ana, `${day(1)}T10:00:00Z`);
  await send(withBot, bot, `${day(1)}T10:00:01Z`);
  assert.equal((await streak(withBot)).streak_count, 0);

  const request = await thread(ana, bo, "request");
  await send(request, ana, `${day(1)}T10:00:00Z`);
  await send(request, bo, `${day(1)}T10:00:01Z`);
  assert.equal((await streak(request)).streak_count, 0);
  await pg.query("update dm_threads set accepted_at = now() where id = $1", [request]);
  await send(request, ana, `${day(2)}T10:00:00Z`);
  await send(request, bo, `${day(2)}T10:00:01Z`);
  assert.equal((await streak(request)).streak_count, 1);
});

test("people can't write a streak themselves", async () => {
  const { pg, thread } = await db();
  const t = await thread(ana, bo);
  await pg.exec("grant select, insert, update on public.dm_threads to authenticated");
  await pg.exec("set role authenticated");
  await assert.rejects(pg.query("update public.dm_threads set streak_count = 400 where id = $1", [t]), /counted by Disband/);
  const { rows } = await pg.query("insert into public.dm_threads (user_a, user_b, streak_count, streak_best) values ($1, $2, 99, 99) returning streak_count, streak_best", [bo, ana]);
  assert.deepEqual(rows[0], { streak_count: 0, streak_best: 0 });
  await pg.exec("reset role");
});

test("personal milestones write a notification too", async () => {
  const { pg } = await db();
  await pg.exec(`create or replace function public.streak_utc_today() returns date language sql stable as $$
    select current_setting('test.today')::date $$;`);
  for (let d = 1; d <= 7; d++) {
    await pg.query("select set_config('test.uid', $1, false), set_config('test.today', $2, false)", [ana, day(d)]);
    await pg.query("select public.touch_streak($1::date, 60)", [day(d)]);
  }
  const { rows } = await pg.query("select title, body, link from notifications where user_id = $1", [ana]);
  assert.deepEqual(rows, [{ title: "7 days in a row", body: "You've been on Disband 7 days in a row. Your streak badge is now level 1.", link: "streak:me:7" }]);
  assert.equal((await pg.query("select tz_offset_min from user_streaks where user_id = $1", [ana])).rows[0].tz_offset_min, 60);
});
