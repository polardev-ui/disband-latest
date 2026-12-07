import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const me = "00000000-0000-0000-0000-0000000000e1";
const other = "00000000-0000-0000-0000-0000000000e2";

/** A database with just what 0306 needs, and a clock the test moves. */
async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${me}'), ('${other}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.badges (key text primary key, name text, description text, category text, accent text, sort int, automatic boolean);
    create table public.user_badges (
      user_id uuid, badge_key text references public.badges(key), awarded_at timestamptz default now(),
      visible boolean default true, metadata jsonb not null default '{}', primary key (user_id, badge_key));
    create table public.profiles (id uuid primary key, display_name text, username text, is_bot boolean default false);
    insert into public.profiles values ('${me}', 'Ana', 'ana', false), ('${other}', 'Bo', 'bo', false);
    create table public.notifications (id serial primary key, user_id uuid, type text, title text, body text, link text, read boolean default false, created_at timestamptz default now());
    create function public.award_badge(p_user uuid, p_key text, p_meta jsonb default '{}'::jsonb)
    returns void language sql as $$
      insert into public.user_badges (user_id, badge_key, metadata) values (p_user, p_key, coalesce(p_meta, '{}'::jsonb))
      on conflict (user_id, badge_key) do update set metadata = excluded.metadata;
    $$;
  `);
  await pg.exec(await readFile("supabase/migrations/0306_streak_badge.sql", "utf8"));
  // Move the clock: UTC "today" comes from a setting.
  await pg.exec(`
    create or replace function public.streak_utc_today() returns date language sql stable as $$
      select coalesce(nullif(current_setting('test.today', true), '')::date, (now() at time zone 'utc')::date) $$;
  `);
  let today = "2026-12-01";
  const day = (d) => { today = d; };
  const touch = async (uid = me, localDay = null) => {
    await pg.query("select set_config('test.uid', $1, false), set_config('test.today', $2, false)", [uid, today]);
    const { rows } = await pg.query("select public.touch_streak($1::date, null) as s", [localDay ?? today]);
    return rows[0].s;
  };
  const badge = async (uid = me) =>
    (await pg.query("select metadata from user_badges where user_id = $1 and badge_key = 'streak'", [uid])).rows[0]?.metadata ?? null;
  return { pg, day, touch, badge };
}

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test("a streak counts each day once and grows on consecutive days", async () => {
  const { day, touch } = await db();
  day("2026-12-01");
  assert.equal((await touch()).current, 1);
  assert.equal((await touch()).current, 1, "a second open the same day changes nothing");
  day("2026-12-02");
  const s = await touch();
  assert.equal(s.current, 2);
  assert.equal(s.best, 2);
  assert.equal(s.restore, null);
});

test("the badge levels up at 7, 30, 60, 90, 100, 180 and 365 days and follows the best run", async () => {
  const { day, touch, badge } = await db();
  let d = "2026-01-01";
  const seen = [];
  for (let i = 1; i <= 365; i++) {
    day(d);
    await touch();
    const m = await badge();
    if (m && seen.at(-1)?.level !== m.level) seen.push({ at: i, ...m });
    d = addDays(d, 1);
  }
  assert.deepEqual(seen.map((s) => [s.at, s.level, s.days]), [
    [7, 1, 7], [30, 2, 30], [60, 3, 60], [90, 4, 90], [100, 5, 100], [180, 6, 180], [365, 7, 365],
  ]);
  // Breaking the run keeps the level reached.
  day(addDays(d, 5));
  const s = await touch();
  assert.equal(s.current, 1);
  assert.equal(s.best, 365);
  assert.equal((await badge()).level, 7);
});

test("a missed day breaks the run, and a restore within three days joins it back up", async () => {
  const { pg, day, touch } = await db();
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]) { day(d); await touch(); }
  // Missed the 6th and 7th; back on the 8th.
  day("2026-12-08");
  const broken = await touch();
  assert.equal(broken.current, 1);
  assert.equal(broken.restore.streak, 5);
  assert.equal(broken.restore.missed, 2);
  assert.equal(broken.restore.until, "2026-12-09");
  assert.equal(broken.restore.restored_to, 5 + 2 + 1);

  // The checkout route sees the same offer.
  const offer = (await pg.query("select public.streak_offer($1, $2::date) as s", [me, "2026-12-08"])).rows[0].s;
  assert.equal(offer.restore.broken_last_day, "2026-12-05");

  const restore = async (session, brokenLastDay = "2026-12-05") =>
    (await pg.query("select public.restore_streak($1, $2, $3::date, 99) as r", [me, session, brokenLastDay])).rows[0].r;
  assert.equal((await restore("cs_test_a")).status, "applied");
  assert.equal((await restore("cs_test_a")).status, "already", "the webhook and the purchase page both report it");

  const after = await touch();
  assert.equal(after.current, 8);
  assert.equal(after.restore, null);
  day("2026-12-09");
  assert.equal((await touch()).current, 9);

  const rows = (await pg.query("select status, restored_from, restored_to, amount_cents from streak_restores")).rows;
  assert.deepEqual(rows, [{ status: "applied", restored_from: 5, restored_to: 8, amount_cents: 99 }]);
});

test("no restore once three days have passed since the missed day, or for a different break", async () => {
  const { pg, day, touch } = await db();
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) { day(d); await touch(); }
  // Last day the 3rd, missed the 4th; the 7th is the last day it can be restored.
  day("2026-12-07");
  assert.equal((await touch()).restore.until, "2026-12-07");
  day("2026-12-08");
  assert.equal((await touch()).restore, null, "the offer has gone on the 8th");

  // Paid for a break that a newer one has replaced: nothing changes, kept to refund.
  day("2026-12-10");
  await touch();
  const r = (await pg.query("select public.restore_streak($1, 'cs_test_old', '2026-12-03', 99) as r", [me])).rows[0].r;
  assert.equal(r.status, "unapplied");
  const again = (await pg.query("select public.restore_streak($1, 'cs_test_old', '2026-12-03', 99) as r", [me])).rows[0].r;
  assert.deepEqual(again, { status: "already", recorded: "unapplied" }, "a retry still knows to refund it");
  assert.equal((await touch()).current, 1);
});

test("a one-day run isn't offered a restore", async () => {
  const { day, touch } = await db();
  day("2026-12-01"); await touch();
  day("2026-12-03");
  assert.equal((await touch()).restore, null);
});

test("the app's local date counts only within a day of UTC", async () => {
  const { day, touch } = await db();
  // California, 3pm on the 1st (UTC already the 1st) and 6pm on the 2nd (UTC the 3rd).
  day("2026-12-01"); await touch(me, "2026-12-01");
  day("2026-12-03");
  assert.equal((await touch(me, "2026-12-02")).current, 2, "the local day keeps the run going");
  // A date far off is ignored and UTC's is used.
  day("2026-12-04");
  const s = await touch(me, "2027-06-01");
  assert.equal(s.current, 1, "UTC's 4th, after the local 2nd, is a missed day");
  assert.equal(s.today, "2026-12-04");
});

test("people can't write their own streak or restore it for free", async () => {
  const { pg, touch } = await db();
  await touch();
  await pg.query("select set_config('test.uid', $1, false)", [me]);
  await pg.exec("set role authenticated");
  await assert.rejects(pg.query("update public.user_streaks set current_streak = 999"), /permission denied/);
  await assert.rejects(pg.query("insert into public.streak_restores (user_id, stripe_session_id, status) values ($1, 'x', 'applied')", [me]), /permission denied/);
  await assert.rejects(pg.query("select public.restore_streak($1, 'cs_free', '2026-12-01', 0)", [me]), /permission denied/);
  await assert.rejects(pg.query("select public.streak_offer($1, null)", [me]), /permission denied/);
  await pg.exec("reset role");
});
