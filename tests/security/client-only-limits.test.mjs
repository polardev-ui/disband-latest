import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { roleChipStyle, roleGradientTextStyle, roleIsGradientAnimated } from "../../src/lib/profileColor.ts";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const me = "00000000-0000-0000-0000-0000000000d1";
const other = "00000000-0000-0000-0000-0000000000d2";

async function db(setup) {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$
      select coalesce(nullif(current_setting('test.role', true), ''), case when auth.uid() is not null then 'authenticated' end) $$;
    ${setup}
  `);
  const as = async (uid, sql, params = [], role = "") => {
    await pg.query("select set_config('test.uid', $1, false), set_config('test.role', $2, false)", [uid ?? "", role]);
    return pg.query(sql, params);
  };
  return { pg, as };
}

test("role gradients only ever put hex colours into CSS", () => {
  const ok = roleGradientTextStyle({ color: "#FF0000", gradient_to: " #0000ff ", gradient_animated: true });
  assert.equal(ok.backgroundImage, "linear-gradient(90deg, #ff0000, #0000ff)");
  assert.equal(ok.backgroundSize, "200% 100%");
  assert.equal(roleIsGradientAnimated({ color: "#ff0000", gradient_to: "#0000ff", gradient_animated: true }), true);

  const beacon = "red, red), url(https://example.com/t.png), linear-gradient(red";
  assert.equal(roleGradientTextStyle({ color: beacon, gradient_to: "#0000ff" }), undefined);
  assert.equal(roleGradientTextStyle({ color: "#ff0000", gradient_to: `#00f), url(https://example.com/x` }), undefined);
  assert.equal(roleIsGradientAnimated({ color: beacon, gradient_to: "#0000ff", gradient_animated: true }), false);

  assert.deepEqual(roleChipStyle({ color: "#ff0000", gradient_to: "#0000ff" }), {
    backgroundImage: "linear-gradient(90deg, #ff000024, #0000ff24)",
    backgroundSize: undefined,
  });
  assert.deepEqual(roleChipStyle({ color: "#ff0000" }), { backgroundColor: "#ff00001c" });
  assert.deepEqual(roleChipStyle({ color: beacon, gradient_to: beacon }), { backgroundColor: "#7a7d851c" });
});

test("no web component builds a gradient from raw role colours", async () => {
  for (const file of ["src/components/modals/UserProfileModal.tsx", "src/components/discord/MemberList.tsx", "src/components/modals/RoleManager.tsx"]) {
    const source = await read(file);
    assert.doesNotMatch(source, /gradient\([^`]*\$\{role\.(color|gradient_to)/, `${file} puts a raw role colour in a gradient`);
  }
  assert.match(await read("src/components/modals/UserProfileModal.tsx"), /roleChipStyle\(role\)/);
});

test("messages over 4,000 characters are refused, however few words they are", async () => {
  const { pg, as } = await db(`
    create table messages (id serial primary key, content text);
    create table dm_messages (id serial primary key, content text);
    create table group_messages (id serial primary key, content text);
    create table servers (id serial primary key, name text, description text);
    create table channels (id serial primary key, name text);
    create table channel_categories (id serial primary key, name text);
    create table group_chats (id serial primary key, name text);
    insert into messages (content) values (repeat('x', 10000000));
  `);
  try {
    await pg.exec(await read("supabase/migrations/0299_message_and_name_lengths.sql"));
    for (const table of ["messages", "dm_messages", "group_messages"]) {
      await assert.rejects(as(me, `insert into ${table} (content) values ($1)`, ["x".repeat(4001)]), new RegExp(`${table}_content_length`));
      await as(me, `insert into ${table} (content) values ($1)`, ["x".repeat(4000)]);
      await as(me, `insert into ${table} (content) values (null)`);
    }
    // The old spam stays until someone cleans it up, but can't grow.
    assert.equal((await as(null, "select count(*)::int n from messages where char_length(content) > 4000")).rows[0].n, 1);
    await assert.rejects(as(me, "update messages set content = content || 'y' where id = 1"), /messages_content_length/);

    for (const [table, constraint] of [["servers", "servers_name_length"], ["channels", "channels_name_length"], ["channel_categories", "channel_categories_name_length"], ["group_chats", "group_chats_name_length"]]) {
      await assert.rejects(as(me, `insert into ${table} (name) values ($1)`, ["n".repeat(101)]), new RegExp(constraint));
      await as(me, `insert into ${table} (name) values ($1)`, ["n".repeat(100)]);
    }
    await assert.rejects(as(me, "insert into servers (name, description) values ('ok', $1)", ["d".repeat(1025)]), /servers_description_length/);
  } finally {
    await pg.close();
  }
});

test("people can only set pictures uploaded to Disband", async () => {
  const { pg, as } = await db(`
    create table profiles (id uuid primary key, username text, is_bot boolean default false, avatar_url text, banner_url text, bio text);
    create table servers (id serial primary key, owner_id uuid, icon_url text, banner_url text, name text);
    insert into profiles (id, username, avatar_url) values
      ('${me}', 'ode', 'https://webhook.site/dfd3a9ee/x.png?avatar=1'),
      ('${other}', 'kept', 'https://cdn.disband.dev/v1/images/avatars/kept.png');
    insert into profiles (id, username, is_bot, avatar_url) values ('00000000-0000-0000-0000-0000000000d3', 'tether', true, 'https://api.example.com/v1/images/tether.png');
    insert into servers (owner_id, icon_url, name) values ('${me}', 'https://cdn.disband.dev/v1/images/icons/a.png', 'Space');
  `);
  try {
    await pg.exec(await read("supabase/migrations/0300_uploaded_pictures_only.sql"));
    // The logging address is cleared; Disband's own bots keep theirs.
    const pics = await as(null, "select username, avatar_url from profiles order by username");
    assert.deepEqual(pics.rows, [
      { username: "kept", avatar_url: "https://cdn.disband.dev/v1/images/avatars/kept.png" },
      { username: "ode", avatar_url: null },
      { username: "tether", avatar_url: "https://api.example.com/v1/images/tether.png" },
    ]);

    for (const url of [
      "https://webhook.site/abc/x.png",
      "https://cdn.disband.dev.evil.example/v1/images/x.png",
      "https://cdn.disband.dev/v1/images/../../x.png?x=1",
      "http://cdn.disband.dev/v1/images/x.png",
      "javascript:alert(1)",
    ]) {
      await assert.rejects(as(me, "update profiles set avatar_url = $1 where id = $2", [url, me]), /Upload the picture/, url);
      await assert.rejects(as(me, "update profiles set banner_url = $1 where id = $2", [url, me]), /Upload the picture/, url);
      await assert.rejects(as(me, "update servers set icon_url = $1", [url]), /Upload the picture/, url);
      await assert.rejects(as(me, "update servers set banner_url = $1", [url]), /Upload the picture/, url);
    }
    await as(me, "update profiles set avatar_url = 'https://cdn.disband.dev/v1/images/avatars/new.webp', banner_url = null where id = $1", [me]);
    await as(me, "update servers set icon_url = 'https://cdn.disband.dev/v1/images/icons/b.gif'");
    // Other edits don't re-check a picture that isn't changing.
    await as(null, "update profiles set avatar_url = 'https://legacy.example/x.png' where id = $1", [other]);
    await as(other, "update profiles set bio = 'hi' where id = $1", [other]);
    await as(other, "update profiles set username = 'kept2' where id = $1", [other]);

    // Sign-up copies the picture from sign-up details the person writes, with
    // no session: an off-Disband one is dropped, not refused.
    const fresh = "00000000-0000-0000-0000-0000000000e1";
    await as(null, "insert into profiles (id, username, avatar_url, banner_url) values ($1, 'new', 'https://webhook.site/abc/x.png', 'https://cdn.disband.dev/v1/images/b/1.png')", [fresh]);
    assert.deepEqual((await as(null, "select avatar_url, banner_url from profiles where id = $1", [fresh])).rows[0],
      { avatar_url: null, banner_url: "https://cdn.disband.dev/v1/images/b/1.png" });
    // The same from the person's own session (ensure_user_profile).
    const own = "00000000-0000-0000-0000-0000000000e2";
    await as(own, "insert into profiles (id, username, avatar_url) values ($1, 'own', 'https://grabify.link/x')", [own]);
    assert.equal((await as(null, "select avatar_url from profiles where id = $1", [own])).rows[0].avatar_url, null);
    // Bots made by the service role keep the picture they were given.
    const bot = "00000000-0000-0000-0000-0000000000e3";
    await as(null, "insert into profiles (id, username, is_bot, avatar_url) values ($1, 'hook', true, 'https://example.com/hook.png')", [bot], "service_role");
    assert.equal((await as(null, "select avatar_url from profiles where id = $1", [bot])).rows[0].avatar_url, "https://example.com/hook.png");
    await as(null, "update servers set icon_url = 'https://example.com/i.png'", [], "service_role");
    // A new space from a person's session must use an upload (create_server).
    await assert.rejects(as(me, "insert into servers (owner_id, icon_url, name) values ($1, 'https://webhook.site/i.png', 'S')", [me]), /Upload the picture/);
  } finally {
    await pg.close();
  }
});

test("account standing is private, and others' plan dates are hidden", async () => {
  const { pg, as } = await db(`
    create table platform_bans (user_id uuid);
    create table account_strikes (user_id uuid, severity int, expires_at timestamptz);
    create table subscriptions (user_id uuid, plan text, status text, first_subscribed_at timestamptz, tenure_months int);
    create table gift_entitlements (user_id uuid, plan text, expires_at timestamptz);
    create function account_standing(p_user uuid) returns text language sql stable security definer as $$ select 'good' $$;
    grant execute on function account_standing(uuid) to anon, authenticated;
    insert into subscriptions values ('${other}', 'aero', 'active', '2025-01-01', 11);
    insert into gift_entitlements values ('${other}', 'lite', now() + interval '40 days');
    insert into subscriptions values ('${me}', 'lite', 'active', '2026-03-01', 2);
  `);
  try {
    await pg.exec(await read("supabase/migrations/0301_private_standing_and_plan_dates.sql"));
    for (const role of ["anon", "authenticated"]) {
      const { rows } = await pg.query("select has_function_privilege($1, 'account_standing(uuid)', 'execute') ok", [role]);
      assert.equal(rows[0].ok, false, role);
    }

    const theirs = (await as(me, "select get_entitlement($1) e", [other])).rows[0].e;
    assert.equal(theirs.plan, "aero");
    assert.ok(theirs.months >= 12);
    assert.equal(theirs.since, null);
    assert.equal(theirs.gift_until, null);

    const mine = (await as(me, "select get_entitlement() e")).rows[0].e;
    assert.equal(mine.plan, "lite");
    assert.ok(mine.since);
    const server = (await as(null, "select get_entitlement($1) e", [other])).rows[0].e;
    assert.ok(server.since && server.gift_until);
  } finally {
    await pg.close();
  }
});
