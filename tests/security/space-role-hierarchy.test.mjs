import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// A space with an owner, an Administrator role at the top, a Mod role in the
// middle, and a Helper role (Manage Roles only) held by the person trying to
// climb. Positions: @everyone 0, Low 1, Helper 2, Mod 3, Admin 4.
const owner = "00000000-0000-0000-0000-0000000000a1";
const helper = "00000000-0000-0000-0000-0000000000a2";
const modUser = "00000000-0000-0000-0000-0000000000a3";
const server = "00000000-0000-0000-0000-0000000000b1";
const everyone = "00000000-0000-0000-0000-0000000000c0";
const low = "00000000-0000-0000-0000-0000000000c1";
const helperRole = "00000000-0000-0000-0000-0000000000c2";
const modRole = "00000000-0000-0000-0000-0000000000c3";
const adminRole = "00000000-0000-0000-0000-0000000000c4";

async function space() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select case when auth.uid() is null then 'service_role' else 'authenticated' end $$;

    create table servers (id uuid primary key, owner_id uuid);
    create table server_members (server_id uuid, user_id uuid, role text default 'member', role_id uuid, primary key (server_id, user_id));
    create table server_roles (
      id uuid primary key default gen_random_uuid(), server_id uuid references servers(id) on delete cascade,
      name text not null, color text default '#949ba4', permissions jsonb not null default '{}'::jsonb,
      position int not null default 0, is_default boolean not null default false, created_at timestamptz default now(),
      gradient_to text, gradient_animated boolean default false, icon text, self_assignable boolean default false
    );
    create table member_roles (server_id uuid, user_id uuid, role_id uuid references server_roles(id) on delete cascade, primary key (server_id, user_id, role_id));

    create function is_server_owner(p uuid) returns boolean language sql stable as $$ select exists (select 1 from servers where id = p and owner_id = auth.uid()) $$;
    create function is_server_admin(p uuid) returns boolean language sql stable as $$ select exists (select 1 from server_members where server_id = p and user_id = auth.uid() and role in ('owner', 'admin')) $$;
    create function member_has_server_permission(p_server uuid, p_user uuid, p_perm text) returns boolean language sql stable as $$
      select p_user = auth.uid() and (
        exists (select 1 from servers where id = p_server and owner_id = p_user)
        or exists (
          select 1 from member_roles mr join server_roles r on r.id = mr.role_id
           where mr.server_id = p_server and mr.user_id = p_user
             and (coalesce((r.permissions ->> p_perm)::boolean, false) or coalesce((r.permissions ->> 'administrator')::boolean, false))
        )
      ) $$;
    create function server_member_top_role_position(p_server_id uuid, p_user_id uuid) returns integer language sql stable as $$
      select case
        when exists (select 1 from servers where id = p_server_id and owner_id = p_user_id) then 2147483647
        else coalesce((select max(r.position)::int from member_roles mr join server_roles r on r.id = mr.role_id
                        where mr.server_id = p_server_id and mr.user_id = p_user_id), 0)
      end $$;

    -- What the climber used last: take any self-assignable role.
    create function set_self_member_roles(p_server_id uuid, p_role_ids uuid[]) returns void language plpgsql security definer as $$
    declare v_role uuid;
    begin
      foreach v_role in array p_role_ids loop
        if not exists (select 1 from server_roles where id = v_role and server_id = p_server_id and self_assignable and not is_default) then
          raise exception 'That role is not available for self-assignment.';
        end if;
        insert into member_roles values (p_server_id, auth.uid(), v_role) on conflict do nothing;
      end loop;
    end $$;

    insert into servers values ('${server}', '${owner}');
    insert into server_roles (id, server_id, name, permissions, position, is_default) values
      ('${everyone}', '${server}', '@everyone', '{"send_messages": true}', 0, true),
      ('${low}', '${server}', 'Low', '{}', 1, false),
      ('${helperRole}', '${server}', 'Helper', '{"manage_roles": true, "kick": true}', 2, false),
      ('${modRole}', '${server}', 'Mod', '{"ban": true, "kick": true, "manage_messages": true}', 3, false),
      ('${adminRole}', '${server}', 'Admin', '{"administrator": true}', 4, false);
    insert into server_members (server_id, user_id, role) values ('${server}', '${owner}', 'owner'), ('${server}', '${helper}', 'member'), ('${server}', '${modUser}', 'member');
    insert into member_roles values ('${server}', '${helper}', '${helperRole}'), ('${server}', '${modUser}', '${modRole}');
  `);
  await db.exec(await readFile("supabase/migrations/0298_space_role_hierarchy.sql", "utf8"));
  await db.exec(`
    create trigger server_members_role_guard before insert or update on server_members
      for each row execute function guard_server_member_role();
  `);
  const as = async (uid, sql, params = []) => {
    await db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
    return db.query(sql, params);
  };
  return { db, as };
}

test("Manage Roles can no longer be turned into Administrator", async () => {
  const { db, as } = await space();
  try {
    // The reported chain: make the Administrator role self-assignable, take it.
    await assert.rejects(as(helper, "update server_roles set self_assignable = true where id = $1", [adminRole]), /below your highest role/);
    await assert.rejects(as(helper, "select set_self_member_roles($1, array[$2]::uuid[])", [server, adminRole]), /not available/);

    // Giving your own role more power, or editing roles above you.
    await assert.rejects(as(helper, `update server_roles set permissions = permissions || '{"ban": true}' where id = $1`, [helperRole]), /below your highest role/);
    await assert.rejects(as(helper, `update server_roles set permissions = '{}' where id = $1`, [modRole]), /below your highest role/);
    await assert.rejects(as(helper, "update server_roles set name = 'pwned' where id = $1", [adminRole]), /below your highest role/);

    // Deleting roles above you, or @everyone.
    await assert.rejects(as(helper, "delete from server_roles where id = $1", [modRole]), /below your highest role/);
    await assert.rejects(as(helper, "delete from server_roles where id = $1", [everyone]), /can't be deleted/);

    // Moving your own role (or one above you) to the top, or a lower one past you.
    await assert.rejects(as(helper, "select move_role($1, 99)", [helperRole]), /below your highest role/);
    await assert.rejects(as(helper, "select move_role($1, 99)", [modRole]), /below your highest role/);
    await assert.rejects(as(helper, "select move_role($1, 99)", [low]), /stay below your highest role/);

    // Making another role @everyone, or moving it to another space.
    await assert.rejects(as(helper, "update server_roles set is_default = true where id = $1", [low]), /@everyone/);

    const top = await as(null, "select name from server_roles where server_id = $1 order by position desc limit 1", [server]);
    assert.equal(top.rows[0].name, "Admin");
    const admin = await as(null, "select self_assignable, name from server_roles where id = $1", [adminRole]);
    assert.deepEqual(admin.rows[0], { self_assignable: false, name: "Admin" });
  } finally {
    await db.close();
  }
});

test("Manage Roles still works below your own role, with permissions you have", async () => {
  const { db, as } = await space();
  try {
    await as(helper, `update server_roles set name = 'Lower', color = '#ff0000', permissions = permissions || '{"kick": true}' where id = $1`, [low]);
    await assert.rejects(as(helper, `update server_roles set permissions = permissions || '{"ban": true}' where id = $1`, [low]), /permission you don't have \(ban\)/);
    // @everyone is below everyone, so it stays editable (within your permissions).
    await as(helper, `update server_roles set permissions = permissions || '{"kick": true}' where id = $1`, [everyone]);

    // A new role lands under the creator's highest role, not on top.
    await as(helper, `insert into server_roles (server_id, name, position, permissions) values ($1, 'Fresh', 5, '{"kick": true}')`, [server]);
    const fresh = await as(null, "select position from server_roles where name = 'Fresh'");
    assert.ok(fresh.rows[0].position < 2);
    await assert.rejects(as(helper, `insert into server_roles (server_id, name, permissions) values ($1, 'Banhammer', '{"ban": true}')`, [server]), /\(ban\)/);
    await assert.rejects(as(helper, `insert into server_roles (server_id, name, is_default) values ($1, 'Second everyone', true)`, [server]), /only one @everyone/);

    await as(helper, "select move_role($1, 1)", [low]);
    await as(helper, "delete from server_roles where name = 'Fresh'");
  } finally {
    await db.close();
  }
});

test("the owner and the service role are not limited", async () => {
  const { db, as } = await space();
  try {
    await as(owner, `update server_roles set permissions = permissions || '{"ban": true}', self_assignable = true where id = $1`, [helperRole]);
    await as(owner, "select move_role($1, 99)", [low]);
    await as(owner, `insert into server_roles (server_id, name, position) values ($1, 'Owner made', 50)`, [server]);
    assert.equal((await as(null, "select position from server_roles where name = 'Owner made'")).rows[0].position, 50);
    await as(null, "update server_roles set name = 'Bot renamed' where id = $1", [adminRole]);
    await as(owner, "delete from server_roles where id = $1", [modRole]);
    // Deleting the space takes its roles (and @everyone) with it.
    await as(owner, "delete from servers where id = $1", [server]);
    assert.equal((await as(null, "select count(*)::int n from server_roles")).rows[0].n, 0);
  } finally {
    await db.close();
  }
});

test("role_id on the membership follows the same hierarchy", async () => {
  const { db, as } = await space();
  try {
    // Manage Roles + Manage Space was enough to point your own role_id at Admin.
    await as(null, `update server_roles set permissions = permissions || '{"manage_server": true}' where id = $1`, [helperRole]);
    await assert.rejects(as(helper, "update server_members set role_id = $1 where server_id = $2 and user_id = $3", [adminRole, server, helper]), /equal to or higher/);
    await assert.rejects(as(helper, "update server_members set role_id = $1 where server_id = $2 and user_id = $3", [low, server, modUser]), /members below your highest role/);
    // A role below you, on a member below you, or one you already hold, is fine.
    await as(helper, "update server_members set role_id = $1 where server_id = $2 and user_id = $3", [helperRole, server, helper]);
    await as(owner, "update server_members set role_id = $1 where server_id = $2 and user_id = $3", [adminRole, server, modUser]);
  } finally {
    await db.close();
  }
});

test("role colours, names and icons are checked by the database", async () => {
  const { db, as } = await space();
  try {
    for (const color of ["red", "#fff", "#ff0000; background: url(https://example.com/x)", "red, red), url(https://example.com/t.png), linear-gradient(red"]) {
      await assert.rejects(as(owner, "update server_roles set color = $1 where id = $2", [color, low]), /server_roles_color_format/, color);
      await assert.rejects(as(owner, "update server_roles set gradient_to = $1 where id = $2", [color, low]), /server_roles_gradient_to_format/, color);
    }
    await as(owner, "update server_roles set color = '#ABCDEF', gradient_to = '#123456' where id = $1", [low]);
    await assert.rejects(as(owner, "update server_roles set name = $1 where id = $2", ["x".repeat(101), low]), /server_roles_name_length/);
    await assert.rejects(as(owner, "update server_roles set name = '   ' where id = $1", [low]), /server_roles_name_length/);
    await assert.rejects(as(owner, "update server_roles set icon = 'https://webhook.site/x.png' where id = $1", [low]), /server_roles_icon_format/);
    await assert.rejects(as(owner, "update server_roles set icon = 'javascript:alert(1)' where id = $1", [low]), /server_roles_icon_format/);
    await as(owner, "update server_roles set icon = 'https://cdn.disband.dev/v1/images/roles/abc.png' where id = $1", [low]);
    await as(owner, "update server_roles set icon = '⭐' where id = $1", [low]);
    await assert.rejects(as(owner, `update server_roles set permissions = '{"ban": "yes"}' where id = $1`, [low]), /server_roles_permissions_shape/);
    await assert.rejects(as(owner, `update server_roles set permissions = '[]' where id = $1`, [low]), /server_roles_permissions_shape/);
  } finally {
    await db.close();
  }
});
