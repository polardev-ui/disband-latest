// Bot round trip benchmark: "!ping" queued -> the bot's "pong" stored.
//
// Runs the gateway's real poll loop (src/lib/bot-gateway-push.ts) and, for
// comparison, the loop it replaced (copied from the old route), against a
// simulated database where every call costs one round trip. Time runs at
// SCALE of real speed; results are reported in real milliseconds.
//
//   nice node --import ./scripts/test-typescript-loader.mjs scripts/bench-bot-gateway.mjs [rtt-ms]
//
// Inputs (measured 2026-12-05, see docs in the gateway report):
//   RTT   one Supabase round trip from the function: ~95 ms (Vercel iad1 ->
//         Supabase us-west-2), measured as 1-DB-call minus 0-DB-call timings.
//   EDGE  bot <-> function one way: ~52 ms (half of a no-DB request's time).
//   TLS   a new TLS connection to www.disband.dev: ~140 ms (measured).
//   WAKE  database commit -> Realtime wake-up at the function: assumed 60 ms.
//   SEND  bot_send_message inside Postgres: ~20 ms (pg_stat_statements mean).
import { acquireBotWake, pollBotEvents, resetBotWakeState } from "../src/lib/bot-gateway-push.ts";

const RTT = Number(process.argv[2] ?? 95);
const EDGE = 52;
const TLS = 140;
const WAKE = 60;
const SEND = 20;
const TRIALS = Number(process.env.TRIALS ?? 40);
const SCALE = Number(process.env.SCALE ?? 0.2);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SCALE));
const now = () => performance.now() / SCALE;

function world() {
  const queue = [];
  const listeners = new Set();
  return {
    queue,
    listeners,
    /** A database call: the work happens half way through the round trip. */
    async call(work = () => null, exec = 0) {
      await sleep(RTT / 2 + exec);
      const result = work();
      await sleep(RTT / 2);
      return result;
    },
    commit(event) {
      queue.push(event);
      // The 0302 trigger's broadcast reaches the gateway WAKE ms later.
      setTimeout(() => { for (const fire of listeners) fire(); }, WAKE * SCALE);
    },
  };
}

// The loop the gateway used before (src/app/api/v1/gateway/route.ts at main).
async function oldGateway(db) {
  await db.call(); // token lookup
  await db.call(); // rate limit
  const deadline = now() + 20_000;
  while (now() < deadline) {
    const events = await db.call(() => db.queue.splice(0));
    if (events.length > 0) return events;
    await sleep(1500);
  }
  return [];
}

// The loop it is now, with a fake Realtime channel fed by db.commit().
async function newGateway(db, service) {
  await db.call(); // token lookup
  const wake = acquireBotWake(service, "bot");
  try {
    const result = await pollBotEvents({
      take: async () => ({ events: await db.call(() => db.queue.splice(0)), error: false }),
      holdGate: () => db.call(() => ({ limited: false, retryAfterSeconds: 0 })),
      wake,
      timeoutMs: 20_000,
      now,
    });
    return result.kind === "events" ? result.events : [];
  } finally {
    wake?.release();
  }
}

function fakeRealtime(db) {
  return {
    channel() {
      const channel = {
        on(_type, _filter, callback) { db.listeners.add(callback); return channel; },
        subscribe(callback) { setTimeout(() => callback("SUBSCRIBED"), RTT * SCALE); return channel; },
      };
      return channel;
    },
    async removeChannel() { db.listeners.clear(); return "ok"; },
  };
}

async function run(label, { gateway, sendTrips, newConnectionPerReply }) {
  resetBotWakeState();
  const db = world();
  const service = fakeRealtime(db);
  const samples = [];
  let stop = false;
  const pending = new Map();

  // The bot: poll, reply to each event, poll again.
  const bot = (async () => {
    while (!stop) {
      const events = await (gateway === "old" ? oldGateway(db) : newGateway(db, service));
      await sleep(EDGE); // the gateway's answer travels to the bot
      for (const event of events) {
        void (async () => {
          if (newConnectionPerReply) await sleep(TLS);
          await sleep(EDGE); // reply travels to the function
          for (let i = 0; i < sendTrips - 1; i++) await db.call();
          await db.call(() => null, SEND); // bot_send_message
          await sleep(EDGE); // 201 back to the bot
          pending.get(event)?.(now());
        })();
      }
    }
  })();

  for (let i = 0; i < TRIALS; i++) {
    await sleep(400 + Math.random() * 3000);
    const t0 = now();
    const done = new Promise((resolve) => pending.set(i, resolve));
    db.commit(i);
    samples.push((await done) - t0);
  }
  stop = true;
  void bot;
  samples.sort((a, b) => a - b);
  const p = (q) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))];
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  console.log(`${label.padEnd(58)} mean ${mean.toFixed(0).padStart(5)}  p50 ${p(0.5).toFixed(0).padStart(5)}  p90 ${p(0.9).toFixed(0).padStart(5)} ms`);
}

console.log(`RTT ${RTT} ms, edge ${EDGE} ms, TLS ${TLS} ms, wake ${WAKE} ms, ${TRIALS} trials each`);
await run("before: 1.5 s polling, 3 trips per reply, new TLS per reply", { gateway: "old", sendTrips: 3, newConnectionPerReply: true });
await run("after:  push wake-up, 2 trips per reply, warm connection", { gateway: "new", sendTrips: 2, newConnectionPerReply: false });
process.exit(0);
