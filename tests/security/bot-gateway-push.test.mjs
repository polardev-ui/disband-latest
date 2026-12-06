import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// supabase-js captures fetch when the service client is made: stub it first.
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
const requests = [];
let botRow = null; // what the bots table holds for the request's token
let gateReply = null; // what POST /rpc/bot_api_gate answers: { status, body }
const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = init.method ?? 'GET';
  requests.push({ method, path: u.pathname, body: init.body ? JSON.parse(String(init.body)) : null });
  if (u.pathname === '/rest/v1/bots' && method === 'GET') return json(200, botRow ? [botRow] : []);
  if (u.pathname === '/rest/v1/rpc/bot_api_gate') return json(gateReply.status, gateReply.body);
  if (u.pathname === '/rest/v1/rpc/platform_rate_limit') return json(200, null);
  return new Response(null, { status: 204 });
};

const { authenticateBot, resetBotSeen } = await import('../../src/lib/bot-auth.ts');
const { authenticateBotForBucket, resetBotGateState } = await import('../../src/lib/bot-gateway-guard.ts');
const { getServiceSupabase } = await import('../../src/lib/supabase/server.ts');
const {
  acquireBotWake,
  botWakeTopic,
  pollBotEvents,
  resetBotWakeState,
  BOT_GATEWAY_POLL_MS,
} = await import('../../src/lib/bot-gateway-push.ts');

const BOT = '22222222-2222-4222-8222-222222222222';
const OTHER = '55555555-5555-4555-8555-555555555555';
let tokenSeq = 0;
const freshToken = () => `secret-token-${++tokenSeq}`;
const botRequest = (token = 'secret-token') => new Request('https://www.disband.dev/api/v1/gateway', { headers: { authorization: `Bot ${token}` } });
const hits = (path, method) => requests.filter((r) => r.path === path && (!method || r.method === method));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const row = (extra = {}) => ({ id: BOT, user_id: 'u', owner_id: 'o', name: 'b', avatar_url: null, scopes: ['messages.read'], revoked_at: null, ...extra });

// ---------------------------------------------------------------- token checks

test('every token check asks the database, so a reset token stops at once', async () => {
  resetBotSeen();
  requests.length = 0;
  botRow = row();
  assert.equal((await authenticateBot(botRequest())).botId, BOT);
  assert.equal((await authenticateBot(botRequest())).botId, BOT);
  assert.equal(hits('/rest/v1/bots', 'GET').length, 2, 'nothing is cached');

  botRow = null; // the token was reset: its hash no longer matches
  assert.equal(await authenticateBot(botRequest()), null);
  botRow = row({ revoked_at: new Date().toISOString() });
  assert.equal(await authenticateBot(botRequest()), null);
  assert.equal(await authenticateBot(new Request('https://x/', { headers: { authorization: 'Bearer nope' } })), null);
});

test('last_seen_at is written once per 30 s, not on every call', async (t) => {
  resetBotSeen();
  requests.length = 0;
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  botRow = row();
  await authenticateBot(botRequest());
  await authenticateBot(botRequest());
  await delay(0);
  assert.equal(hits('/rest/v1/bots', 'PATCH').length, 1);
  t.mock.timers.tick(31_000);
  await authenticateBot(botRequest());
  await delay(0); // the write is fire-and-forget
  assert.equal(hits('/rest/v1/bots', 'PATCH').length, 2);
});

test('the token and the rate limit are checked in one round trip', async () => {
  resetBotGateState();
  requests.length = 0;
  gateReply = { status: 200, body: row({ scopes: ['messages.write'] }) };
  const service = getServiceSupabase();

  const bot = await authenticateBotForBucket(botRequest(freshToken()), service, 'write');
  assert.equal(bot.botId, BOT);
  assert.deepEqual(bot.scopes, ['messages.write']);
  const [call] = hits('/rest/v1/rpc/bot_api_gate');
  assert.equal(call.body.p_bucket, 'write');
  assert.equal(call.body.p_max, 60);
  assert.equal(call.body.p_window_seconds, 60);
  assert.match(call.body.p_token_hash, /^[0-9a-f]{64}$/);
  assert.equal(hits('/rest/v1/bots', 'GET').length, 0, 'no separate token lookup');
  assert.equal(hits('/rest/v1/rpc/platform_rate_limit').length, 0, 'no separate rate-limit call');

  gateReply = { status: 200, body: null };
  const refused = await authenticateBotForBucket(botRequest(freshToken()), service, 'write');
  assert.ok(refused instanceof Response);
  assert.equal(refused.status, 401);

  gateReply = { status: 400, body: { code: 'P0001', message: 'Rate limit exceeded. Try again later.' } };
  const limited = await authenticateBotForBucket(botRequest(freshToken()), service, 'read');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');

  const none = await authenticateBotForBucket(new Request('https://x/'), service, 'read');
  assert.equal(none.status, 401);
});

test('until migration 0303 is applied the two-step check is used', async () => {
  resetBotGateState();
  requests.length = 0;
  gateReply = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.bot_api_gate' } };
  botRow = row();
  const service = getServiceSupabase();

  assert.equal((await authenticateBotForBucket(botRequest(freshToken()), service, 'write')).botId, BOT);
  assert.equal(hits('/rest/v1/bots', 'GET').length, 1);
  assert.equal(hits('/rest/v1/rpc/platform_rate_limit')[0].body.p_key, `bot:write:${BOT}`);

  await authenticateBotForBucket(botRequest(freshToken()), service, 'write');
  assert.equal(hits('/rest/v1/rpc/bot_api_gate').length, 1, 'a missing function is not asked for again at once');
  botRow = null;
  assert.equal((await authenticateBotForBucket(botRequest(freshToken()), service, 'write')).status, 401);
});

// ---------------------------------------------------------------- the poll loop

test('a poll that finds events returns them at once and skips the hold limit', async () => {
  let gateCalls = 0;
  const started = Date.now();
  const result = await pollBotEvents({
    take: async () => ({ events: [{ id: 1 }], error: false }),
    holdGate: async () => { gateCalls += 1; return { limited: false, retryAfterSeconds: 0 }; },
    wake: null,
    timeoutMs: 20_000,
  });
  assert.deepEqual(result, { kind: 'events', events: [{ id: 1 }] });
  assert.equal(gateCalls, 0);
  assert.ok(Date.now() - started < 100);
});

test('only a poll that would wait is rate limited', async () => {
  const result = await pollBotEvents({
    take: async () => ({ events: [], error: false }),
    holdGate: async () => ({ limited: true, retryAfterSeconds: 42 }),
    wake: null,
    timeoutMs: 20_000,
  });
  assert.deepEqual(result, { kind: 'limited', retryAfterSeconds: 42 });
});

test('a failing queue read is reported, as before', async () => {
  const result = await pollBotEvents({
    take: async () => ({ events: null, error: true }),
    holdGate: async () => ({ limited: false, retryAfterSeconds: 0 }),
    wake: null,
    timeoutMs: 1000,
  });
  assert.deepEqual(result, { kind: 'error' });
});

test('without push the loop polls on the old interval and ends at the deadline', async () => {
  let takes = 0;
  const started = Date.now();
  const result = await pollBotEvents({
    take: async () => { takes += 1; return { events: [], error: false }; },
    holdGate: async () => ({ limited: false, retryAfterSeconds: 0 }),
    wake: null,
    timeoutMs: 250,
  });
  assert.deepEqual(result, { kind: 'empty' });
  assert.equal(takes, 2, 'one read at once, one at the deadline');
  assert.ok(Date.now() - started < 450);
  assert.equal(BOT_GATEWAY_POLL_MS, 1500);
});

test('an aborted request stops waiting', async () => {
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 50);
  const result = await pollBotEvents({
    take: async () => ({ events: [], error: false }),
    holdGate: async () => ({ limited: false, retryAfterSeconds: 0 }),
    wake: null,
    timeoutMs: 20_000,
    signal: controller.signal,
  });
  assert.deepEqual(result, { kind: 'empty' });
  assert.ok(Date.now() - started < 400);
});

// ---------------------------------------------------------------- Realtime wake-ups

function fakeService() {
  const channels = [];
  return {
    channels,
    channel(topic, opts) {
      const channel = {
        topic,
        opts,
        handlers: [],
        removed: false,
        on(type, filter, callback) { this.handlers.push({ type, filter, callback }); return this; },
        subscribe(callback) { this.status = callback; return this; },
        broadcast(event) {
          for (const h of this.handlers) if (h.type === 'broadcast' && h.filter.event === event) h.callback({ event, payload: {} });
        },
      };
      channels.push(channel);
      return channel;
    },
    async removeChannel(channel) { channel.removed = true; return 'ok'; },
  };
}

test('a poll joins the bot\'s private topic and wakes on a broadcast', async () => {
  resetBotWakeState();
  const service = fakeService();
  const a = acquireBotWake(service, BOT);
  const b = acquireBotWake(service, BOT);
  assert.equal(service.channels.length, 1, 'concurrent polls share one join');
  const [channel] = service.channels;
  assert.equal(channel.topic, botWakeTopic(BOT));
  assert.equal(channel.topic, `bot-events:${BOT}`);
  assert.equal(channel.opts.config.private, true);

  assert.equal(a.seq(), 0);
  channel.status('SUBSCRIBED');
  assert.equal(a.seq(), 1, 'joining wakes waiters for a catch-up read');
  assert.equal(a.live(), false, 'no wake-up seen yet: keep the old poll interval');

  const started = Date.now();
  const waiting = a.wait(a.seq(), 5000);
  setTimeout(() => channel.broadcast('wake'), 30);
  await waiting;
  assert.ok(Date.now() - started < 500);
  assert.equal(a.live(), true);
  assert.equal(b.seq(), 2);

  // A wake-up that came while nobody waited still counts.
  const before = a.seq();
  channel.broadcast('wake');
  const t0 = Date.now();
  await a.wait(before, 5000);
  assert.ok(Date.now() - t0 < 50);

  a.release();
  b.release();
  b.release(); // twice is harmless
  assert.equal(channel.removed, false, 'the topic lingers for the bot\'s next poll');
  const c = acquireBotWake(service, BOT);
  assert.equal(service.channels.length, 1, 'the next poll reuses it');
  c.release();
  resetBotWakeState();
  assert.equal(channel.removed, true);
});

test('a failed join falls back to polling and backs off', async () => {
  resetBotWakeState();
  const service = fakeService();
  const wake = acquireBotWake(service, BOT);
  service.channels[0].status('CHANNEL_ERROR');
  assert.equal(service.channels[0].removed, true);
  assert.equal(wake.live(), false);
  const t0 = Date.now();
  await wake.wait(wake.seq(), 60);
  assert.ok(Date.now() - t0 >= 50, 'waits out the fallback interval');
  wake.release();
  assert.equal(acquireBotWake(service, OTHER), null, 'Realtime is left alone for a while');
  resetBotWakeState();
});

test('push can be switched off', () => {
  resetBotWakeState();
  process.env.BOT_GATEWAY_PUSH = 'off';
  try {
    assert.equal(acquireBotWake(fakeService(), BOT), null);
  } finally {
    delete process.env.BOT_GATEWAY_PUSH;
  }
});

test('with push an event is delivered as soon as it is queued, not on the next 1.5 s tick', async () => {
  resetBotWakeState();
  const service = fakeService();
  const wake = acquireBotWake(service, BOT);
  service.channels[0].status('SUBSCRIBED');
  let queue = [];
  setTimeout(() => { queue = [{ id: 7 }]; service.channels[0].broadcast('wake'); }, 120);
  const started = Date.now();
  const result = await pollBotEvents({
    take: async () => { const events = queue; queue = []; return { events, error: false }; },
    holdGate: async () => ({ limited: false, retryAfterSeconds: 0 }),
    wake,
    timeoutMs: 20_000,
  });
  const took = Date.now() - started;
  wake.release();
  resetBotWakeState();
  assert.deepEqual(result, { kind: 'events', events: [{ id: 7 }] });
  assert.ok(took < 400, `delivered after ${took} ms`);
});

// ---------------------------------------------------------------- migration 0302

test('0302 broadcasts one empty wake-up per bot per insert, privately', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema realtime;
      create table realtime.sent(payload jsonb, event text, topic text, private boolean);
      create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
        returns void language sql as $$ insert into realtime.sent values (payload, event, topic, private) $$;
      create table public.bots(id uuid primary key);
      create table public.bot_events(
        id bigint generated always as identity primary key,
        bot_id uuid not null references public.bots (id) on delete cascade,
        type text not null, payload jsonb not null default '{}',
        created_at timestamptz not null default now(), delivered_at timestamptz);
      insert into public.bots values ('${BOT}'), ('${OTHER}');
    `);
    await db.exec(await readFile('supabase/migrations/0302_bot_event_push.sql', 'utf8'));

    await db.exec(`insert into public.bot_events (bot_id, type, payload) values
      ('${BOT}', 'messageCreate', '{"channel_id":"c","content":"secret"}'),
      ('${BOT}', 'reactionAdd', '{}'),
      ('${OTHER}', 'messageCreate', '{}')`);
    const sent = (await db.query('select payload, event, topic, private from realtime.sent order by topic')).rows;
    assert.deepEqual(sent, [
      { payload: {}, event: 'wake', topic: `bot-events:${BOT}`, private: true },
      { payload: {}, event: 'wake', topic: `bot-events:${OTHER}`, private: true },
    ]);

    // Queueing must never fail because of Realtime.
    await db.exec('drop function realtime.send(jsonb, text, text, boolean)');
    await db.exec(`insert into public.bot_events (bot_id, type) values ('${BOT}', 'messageCreate')`);
    assert.equal((await db.query('select count(*)::int n from public.bot_events')).rows[0].n, 4);
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------- migration 0303

test('0303 checks the token and counts the limit in one call', async () => {
  const db = new PGlite();
  try {
    const hardening = await readFile('supabase/migrations/0093_security_hardening_2.sql', 'utf8');
    const rateLimitFn = hardening.match(/create or replace function public\.platform_rate_limit\([\s\S]*?\n\$\$;/)[0];
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.platform_rate_limits(key text primary key, window_start timestamptz not null default now(), hits integer not null default 0);
      create table public.bots(id uuid primary key, user_id uuid, owner_id uuid, name text, avatar_url text, scopes text[], token_hash text unique, revoked_at timestamptz);
      insert into public.bots values
        ('${BOT}', '${OTHER}', '${OTHER}', 'Bot', null, array['messages.write'], 'live-hash', null),
        ('${OTHER}', '${BOT}', '${BOT}', 'Gone', null, null, 'revoked-hash', now());
    `);
    await db.exec(rateLimitFn);
    await db.exec(await readFile('supabase/migrations/0303_bot_api_gate.sql', 'utf8'));
    const gate = (hash, max = 2) => db.query(`select public.bot_api_gate($1, 'write', $2, 60) r`, [hash, max]).then((x) => x.rows[0].r);

    assert.deepEqual(await gate('live-hash'), {
      id: BOT, user_id: OTHER, owner_id: OTHER, name: 'Bot', avatar_url: null, scopes: ['messages.write'],
    });
    assert.equal(await gate('no-such-hash'), null);
    assert.equal(await gate('revoked-hash'), null);
    const counted = (await db.query('select key, hits from public.platform_rate_limits')).rows;
    assert.deepEqual(counted, [{ key: `bot:write:${BOT}`, hits: 1 }], 'unknown and revoked tokens count nothing');

    await gate('live-hash');
    await assert.rejects(gate('live-hash'), /Rate limit exceeded/);

    const grants = (await db.query(`select has_function_privilege('anon', 'public.bot_api_gate(text,text,integer,integer)', 'execute') a,
      has_function_privilege('service_role', 'public.bot_api_gate(text,text,integer,integer)', 'execute') s`)).rows[0];
    assert.deepEqual(grants, { a: false, s: true });
  } finally {
    await db.close();
  }
});
