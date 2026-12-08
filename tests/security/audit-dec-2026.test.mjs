import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const ana = "00000000-0000-0000-0000-0000000000a1";
const bo = "00000000-0000-0000-0000-0000000000b2";
const botUser = "00000000-0000-0000-0000-0000000000c3";
const owner = "00000000-0000-0000-0000-0000000000d4";
const space = "10000000-0000-0000-0000-000000000001";
const botId = "20000000-0000-0000-0000-000000000001";

/** One `create or replace function public.<name>(...) ... $tag$;` block, as written in a migration. */
function fn(sql, name) {
  const start = sql.search(new RegExp(`create or replace function public\\.${name}\\(`, "i"));
  assert.ok(start >= 0, `${name} not found`);
  const tag = sql.slice(start).match(/as (\$[a-z_]*\$)/i)[1];
  const open = sql.indexOf(tag, start);
  const close = sql.indexOf(tag, open + tag.length);
  return sql.slice(start, sql.indexOf(";", close) + 1);
}

/** A trigger statement block: from its `drop trigger` to the following `;`. */
function triggers(sql, name) {
  return [...sql.matchAll(new RegExp(`drop trigger if exists ${name} on [^;]+;\\s*create trigger ${name}[^;]+;`, "gi"))]
    .map((m) => m[0]).join("\n");
}

async function base() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
    create table auth.mfa_factors (id serial primary key, user_id uuid, status text);
    create table public.profiles (id uuid primary key, is_bot boolean default false);
    insert into public.profiles values ('${ana}', false), ('${bo}', false), ('${botUser}', true), ('${owner}', false);
    create table public.servers (id uuid primary key, owner_id uuid, name text);
    insert into public.servers values ('${space}', '${owner}', 'Space');
    create table public.server_members (server_id uuid, user_id uuid, role text, top int default 0, primary key (server_id, user_id));
    create table public.group_chats (id uuid primary key default gen_random_uuid(), name text, owner_id uuid);
    create table public.platform_bans (user_id uuid primary key);
    create type public.account_restriction as enum ('join_servers', 'send_messages', 'send_friend_requests', 'create_groups', 'send_reactions');
    create table public.restrictions (user_id uuid, restriction public.account_restriction);
    create function public.has_active_restriction(p_user uuid, p_restriction public.account_restriction) returns boolean
      language sql stable as $$ select exists (select 1 from public.restrictions where user_id = p_user and restriction = p_restriction) $$;
    create function public.server_member_top_role_position(p_server uuid, p_user uuid) returns int
      language sql stable as $$ select coalesce((select top from public.server_members where server_id = p_server and user_id = p_user), -1) $$;
    create function public.bot_actor(p_bot_id uuid, p_server_id uuid, p_scopes text[], p_permission text) returns uuid
      language sql stable as $$ select '${botUser}'::uuid $$;
    create table public.device_tokens (user_id uuid, token text primary key, platform text, updated_at timestamptz default now());
  `);
  return pg;
}

const as = async (pg, uid, role = "authenticated") => {
  await pg.exec(`select set_config('test.uid', '${uid ?? ""}', false), set_config('test.role', '${role ?? ""}', false)`);
};

test("an aal1 session with a verified second factor is stopped; others are not", async () => {
  const pg = await base();
  const sql = await readFile("supabase/migrations/0308_security_critical.sql", "utf8");
  await pg.exec(fn(sql, "mfa_pre_request"));
  await pg.exec(`insert into auth.mfa_factors (user_id, status) values ('${ana}', 'verified'), ('${bo}', 'unverified')`);
  const run = async (claims) => {
    await pg.exec(`select set_config('request.jwt.claims', '${JSON.stringify(claims)}', false)`);
    return pg.query("select public.mfa_pre_request()");
  };
  await assert.rejects(run({ role: "authenticated", sub: ana, aal: "aal1" }), /second step/);
  await run({ role: "authenticated", sub: ana, aal: "aal2" });
  await run({ role: "authenticated", sub: bo, aal: "aal1" }); // Unverified factor: not enrolled yet.
  await run({ role: "authenticated", sub: owner }); // No factor at all.
  await run({ role: "anon" });
  await run({ role: "service_role" });
});

test("bots can't act on the owner, bots, legacy admins or anyone at or above their own role", async () => {
  const pg = await base();
  const sql = await readFile("supabase/migrations/0308_security_critical.sql", "utf8");
  await pg.exec(fn(sql, "bot_can_moderate"));
  await pg.exec(`insert into public.server_members values
    ('${space}', '${botUser}', 'member', 5), ('${space}', '${ana}', 'member', 2),
    ('${space}', '${bo}', 'admin', 0), ('${space}', '${owner}', 'owner', 0)`);
  const mod = (target, scope = "members.kick") =>
    pg.query("select public.bot_can_moderate($1, $2, $3, $4) as u", [botId, space, scope, target]);
  assert.equal((await mod(ana)).rows[0].u, botUser);
  await assert.rejects(mod(owner), /owner/);
  await assert.rejects(mod(botUser), /bot/);
  await assert.rejects(mod(bo), /admin/);
  await pg.exec(`update public.server_members set top = 5 where user_id = '${ana}'`);
  await assert.rejects(mod(ana, "members.ban"), /not below/);
  await assert.rejects(mod(ana, "members.anything"), /Unknown moderation scope/);
});

test("platform bans and join/group restrictions are enforced on direct inserts", async () => {
  const pg = await base();
  const sql = await readFile("supabase/migrations/0310_security_medium_low.sql", "utf8");
  await pg.exec(fn(sql, "guard_member_join_standing"));
  await pg.exec(fn(sql, "guard_owner_create_standing"));
  await pg.exec(triggers(sql, "trg_guard_member_join_standing"));
  await pg.exec(triggers(sql, "trg_guard_owner_create_standing"));

  // Restricted from joining: can't join someone else's space…
  await pg.exec(`insert into public.restrictions values ('${ana}', 'join_servers')`);
  await as(pg, ana);
  await assert.rejects(pg.query(`insert into public.server_members (server_id, user_id, role) values ('${space}', '${ana}', 'owner')`), /can't join/);
  // …but can still make and join their own.
  const own = "10000000-0000-0000-0000-000000000002";
  await pg.exec(`insert into public.servers values ('${own}', '${ana}', 'Mine')`);
  await pg.exec(`insert into public.server_members (server_id, user_id, role) values ('${own}', '${ana}', 'owner')`);

  // The service role is not stopped (staff tools, bots added by the API).
  await as(pg, null, "service_role");
  await pg.exec(`insert into public.server_members (server_id, user_id, role) values ('${space}', '${ana}', 'member')`);

  // Platform-banned: no joining, no spaces, no groups.
  await pg.exec(`insert into public.platform_bans values ('${bo}')`);
  await as(pg, bo);
  await assert.rejects(pg.query(`insert into public.server_members (server_id, user_id, role) values ('${space}', '${bo}', 'member')`), /banned/);
  await assert.rejects(pg.query(`insert into public.servers values (gen_random_uuid(), '${bo}', 'x')`), /banned/);
  await assert.rejects(pg.query(`insert into public.group_chats (name, owner_id) values ('g', '${bo}')`), /banned/);

  // Restricted from groups: groups only.
  await pg.exec(`insert into public.restrictions values ('${owner}', 'create_groups')`);
  await as(pg, owner);
  await assert.rejects(pg.query(`insert into public.group_chats (name, owner_id) values ('g', '${owner}')`), /groups/);
  await pg.exec(`insert into public.servers values (gen_random_uuid(), '${owner}', 'fine')`);
});

test("device tokens must look real, and each person keeps the newest 20", async () => {
  const pg = await base();
  const sql = await readFile("supabase/migrations/0310_security_medium_low.sql", "utf8");
  const constraint = sql.match(/alter table public\.device_tokens add constraint[\s\S]+?\n\);/)[0];
  await pg.exec(constraint);
  await pg.exec(fn(sql, "trim_device_tokens"));
  await pg.exec(triggers(sql, "trg_trim_device_tokens"));

  const hex = (n) => n.toString(16).padStart(64, "0");
  await assert.rejects(pg.query(`insert into public.device_tokens values ('${ana}', '../../3/device/x', 'ios')`), /check constraint/);
  await assert.rejects(pg.query(`insert into public.device_tokens values ('${ana}', 'abc/def?x=1', 'android')`), /check constraint/);
  for (let i = 0; i < 25; i++) {
    await pg.query(`insert into public.device_tokens values ($1, $2, 'ios', now() + make_interval(secs => $3))`, [ana, hex(i), i]);
  }
  await pg.query(`insert into public.device_tokens values ($1, $2, 'android', now() + interval '1 hour')`, [bo, "fcm:" + "A".repeat(138)]);
  const left = (await pg.query(`select token from public.device_tokens where user_id = $1 order by updated_at`, [ana])).rows;
  assert.equal(left.length, 20);
  assert.equal(left[0].token, hex(5), "the five oldest went");
});

test("the message guard works on each message table and stops moves between conversations", async () => {
  const pg = await base();
  const sql = await readFile("supabase/migrations/0313_fix_message_guard_fields.sql", "utf8");
  await pg.exec(`
    create table public.channels (id uuid primary key, server_id uuid);
    insert into public.channels values ('${space}', '${space}'), ('${botId}', '${space}');
    create function public.is_server_timed_out(p_server uuid, p_user uuid) returns boolean language sql as $$ select false $$;
    create function public.channel_user_can_attach(p_channel uuid) returns boolean language sql as $$ select true $$;
    create table public.messages (id serial primary key, channel_id uuid, author_id uuid, content text, attachment_url text, attachments jsonb, created_at timestamptz default now());
    create table public.dm_messages (id serial primary key, thread_id uuid, author_id uuid, content text, attachment_url text, attachments jsonb, created_at timestamptz default now());
    create table public.group_messages (id serial primary key, group_id uuid, author_id uuid, content text, attachment_url text, attachments jsonb, created_at timestamptz default now());
  `);
  await pg.exec(sql);
  for (const t of ["messages", "dm_messages", "group_messages"]) {
    await pg.exec(`create trigger g before insert or update on public.${t} for each row execute function public.guard_message_write()`);
  }
  await as(pg, ana);
  await pg.exec(`insert into public.messages (channel_id, author_id, content) values ('${space}', '${ana}', 'hi')`);
  await pg.exec(`insert into public.dm_messages (thread_id, author_id, content) values ('${space}', '${ana}', 'hi')`);
  await pg.exec(`insert into public.group_messages (group_id, author_id, content) values ('${space}', '${ana}', 'hi')`);
  // Editing works on every table (0309 failed here on messages).
  for (const t of ["messages", "dm_messages", "group_messages"]) {
    await pg.exec(`update public.${t} set content = 'edited'`);
  }
  await assert.rejects(pg.query(`update public.messages set channel_id = '${botId}'`), /another conversation/);
  await assert.rejects(pg.query(`update public.dm_messages set thread_id = '${botId}'`), /another conversation/);
  await assert.rejects(pg.query(`update public.group_messages set group_id = '${botId}'`), /another conversation/);
  await assert.rejects(pg.query(`update public.messages set author_id = '${bo}'`), /change hands/);
  // Restricted from sending: no editing either.
  await pg.exec(`insert into public.restrictions values ('${ana}', 'send_messages')`);
  await assert.rejects(pg.query(`update public.dm_messages set content = 'again'`), /can't send or edit/);
});
