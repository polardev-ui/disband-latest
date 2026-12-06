import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { Client } from "../../packages/bot/src/client.js";

test("bot token requests reject redirects and have a bounded timeout", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const client = new Client({ token: "test-token", requestTimeout: 5000 });
    await client._rest.get("/api/bot/me");
    assert.equal(captured.init.redirect, "error");
    assert.equal(captured.init.headers.Authorization, "Bot test-token");
    assert.ok(captured.init.signal instanceof AbortSignal);
    assert.equal(captured.url, "https://www.disband.dev/api/bot/me");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a reply reuses the connection its event arrived on", async () => {
  // fetch() drops a connection idle for ~4 s, so in a running bot the poll's
  // connection is often the only warm one. The gateway loop used to poll
  // again at once and take it, and every reply paid for a new TLS handshake.
  const ids = new Map();
  const log = [];
  let polls = 0;
  let held = null;
  const event = (i) => JSON.stringify({
    events: [{ type: "messageCreate", payload: { message: { id: `m${i}`, channel_id: "c", content: "!ping", author: { id: "a" } } } }],
  });
  const server = http.createServer((req, res) => {
    if (!ids.has(req.socket)) ids.set(req.socket, ids.size + 1);
    const entry = { path: req.url.split("?")[0], socket: ids.get(req.socket) };
    log.push(entry);
    if (entry.path === "/api/bot/me") {
      res.setHeader("connection", "close");
      return res.end(JSON.stringify({ bot: { id: "b", user_id: "u", name: "n" } }));
    }
    if (entry.path === "/api/v1/gateway") {
      polls += 1;
      if (polls <= 2) return setTimeout(() => { entry.delivered = true; res.end(event(polls)); }, 30);
      held = res;
      return;
    }
    res.setHeader("connection", "close"); // leave the poll's connection as the only warm one
    res.statusCode = 201;
    res.end(JSON.stringify({ message: { id: "r" } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = new Client({ token: "t", baseUrl: `http://127.0.0.1:${server.address().port}`, allowInsecureLocalhost: true });
  try {
    let replies = 0;
    const done = new Promise((resolve) => client.on("messageCreate", async () => {
      await client.sendMessage("c", "pong");
      if (++replies === 2) resolve();
    }));
    await client.connect();
    await done;
  } finally {
    client.close();
    held?.end(JSON.stringify({ events: [] }));
    server.closeAllConnections();
    server.close();
  }
  // The first reply after connecting may open a connection; after that, each
  // reply should go out on the connection that delivered its event.
  const delivering = log.filter((l) => l.delivered)[1];
  const reply = log.filter((l) => l.path.endsWith("/messages"))[1];
  assert.equal(reply.socket, delivering.socket);
});
