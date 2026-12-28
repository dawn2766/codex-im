import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { createDotEvents } from "../plugins/codex-im/src/dot-events.mjs";
import { ApiError } from "../plugins/codex-im/src/net.mjs";
import {
  officialUrl,
  resolveCallback,
  signingKey,
} from "../plugins/codex-im/src/dot-callback.mjs";

// Only synthetic data. Every webhook and DNS lookup is intercepted.
const secret = () => "whsec_" + randomBytes(32).toString("base64");
const params = (channel = null) => ({
  name: "message.created",
  arguments: channel ? { channel } : {},
  cursor: null,
  delivery: {
    mode: "webhook",
    url: "https://api.openai.com/lab/" + randomUUID(),
    secret: secret(),
  },
});
const message = (channel = "weixin") => ({
  message_id: randomUUID(),
  text: "测试-" + randomUUID(),
  channel,
});
const rpc = (app, method, params) =>
  app.rpc({ jsonrpc: "2.0", id: 42, method, params });
const sub = (app, p) => rpc(app, "events/subscribe", p);
const call = (app, name, args = {}) =>
  rpc(app, "tools/call", { name, arguments: args });
const waitFor = async (check) => {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail("expected condition before deadline");
};
const accept = ({ data }) => ({
  status: 202,
  body: JSON.stringify({ challenge: data.challenge }),
});
function routes() {
  const refs = { qq: "route-" + randomUUID(), weixin: "route-" + randomUUID() };
  return {
    issue(channel) {
      return refs[channel];
    },
    resolve({ channel, route }) {
      if (route === undefined) return channel ?? "qq";
      for (const c of ["qq", "weixin"]) if (route === refs[c]) return c;
      throw Error("Unrecognized route " + route);
    },
  };
}
async function setup(t, mock = accept, options = {}) {
  const history = [],
    logs = [],
    calls = [],
    auth = [];
  let snapshot = null;
  const start = async (override = {}) => {
    const app = await createDotEvents(
      {
        owner: "test",
        load: async () => snapshot,
        save: async (value) => {
          snapshot = value;
        },
        authorize: (check) => {
          auth.push(check);
          return true;
        },
        execute: async (name, args, ctx) => {
          calls.push({ name, args, ctx });
          return { ok: true };
        },
        log: (...args) => logs.push(args),
        ...options,
        ...override,
      },
      async (entry) => {
        const item = { ...entry, data: JSON.parse(entry.body) };
        history.push(item);
        return mock(item, history.length);
      },
    );
    t.after(() => app.close());
    return app;
  };
  return {
    app: await start(),
    logs,
    history,
    calls,
    auth,
    start,
    snapshot: () => snapshot,
  };
}

test("fresh events dispatch on the next turn, while retries wait for backoff", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const { app, history, snapshot } = await setup(t, (item, n) =>
    n === 2 ? { status: 503 } : accept(item),
  );
  await sub(app, params());
  await app.publish(message());
  assert.equal(snapshot().queue[0].attempts, 0);
  await new Promise(setImmediate);
  assert.equal(history.length, 2);
  assert.equal(snapshot().queue[0].attempts, 1);
  const delay = snapshot().queue[0].due - Date.now();
  t.mock.timers.tick(delay - 1);
  await new Promise(setImmediate);
  assert.equal(history.length, 2);
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  assert.equal(history.length, 3);
  assert.equal(history[2].body, history[1].body);
  assert.equal(app.status().pending, 0);
});

test("local progress separates callback acceptance, waiting and replies by channel without exposing text", async (t) => {
  const { app } = await setup(t, (entry) =>
    entry.data.data?.channel === "qq" ? { status: 403 } : accept(entry),
  );
  await sub(app, params());
  const msg = message();
  app.warm();
  await app.publish(msg);
  assert.equal(app.activity("weixin"), "sending");
  await app.publish(message("qq"));
  await waitFor(() => !app.status().pending);
  assert.equal(app.activity("qq"), "failed");
  assert.equal(app.activity("weixin"), "waiting");
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 125000);
  assert.equal(app.activity("weixin"), "slow");
  clock.mock.mockImplementation(() => now + 16 * 60000);
  assert.equal(app.activity("weixin"), undefined);
  clock.mock.restore();
  await call(app, "reply", { message_id: msg.message_id, text: "done" });
  assert.equal(app.activity("weixin"), undefined);
});

test("Dot event advertises an optional local route and accepts only one notification selector", async (t) => {
  const deliveryRoutes = routes();
  const { app, history, calls, auth, logs, snapshot } = await setup(t, accept, {
    deliveryRoutes,
  });
  const schema = (await rpc(app, "events/list")).result.events[0].payloadSchema;
  assert.equal(schema.properties.delivery_route.type, "string");
  assert.ok(!schema.required.includes("delivery_route"));
  const notify = (await rpc(app, "tools/list")).result.tools.find(
    (t) => t.name === "notify",
  );
  assert.deepEqual(notify.inputSchema.required, ["text"]);
  assert.ok(notify.inputSchema.properties.route && !notify.inputSchema.oneOf);
  assert.match(notify.description, /delivery_route/);
  await sub(app, params());
  const m = message();
  await assert.rejects(
    app.publish({ ...m, delivery_route: "forged" }),
    /DOT_INVALID_MESSAGE/,
  );
  await app.publish(m, "local-context");
  await waitFor(() => !app.status().pending);
  const route = history[1].data.data.delivery_route;
  assert.equal(route, deliveryRoutes.issue("weixin"));
  assert.deepEqual(history[1].data.data, { ...m, delivery_route: route });
  const text = "reminder";
  const out = await call(app, "notify", { route, text });
  const dm = await call(app, "notify", { channel: "weixin", text });
  const fallback = await call(app, "notify", { text });
  const viaQQ = await call(app, "notify", {
    route: deliveryRoutes.issue("qq"),
    text,
  });
  for (const res of [out, dm, fallback, viaQQ])
    assert.equal(res.result.isError, false);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      { channel: "weixin", text },
      { channel: "qq", text },
    ],
  );
  assert.deepEqual(
    calls.map((c) => c.ctx.channel),
    ["weixin", "qq"],
  );
  assert.deepEqual(
    auth.filter((a) => a.action === "notify").map((a) => a.channel),
    ["weixin", "weixin", "qq", "qq"],
  );
  assert.ok(
    !JSON.stringify([
      out,
      dm,
      fallback,
      viaQQ,
      calls,
      auth,
      logs,
      snapshot(),
    ]).includes(route),
  );
});

test("invalid or revoked route cannot fall through to a default, or pass routing data to the sender", async (t) => {
  const deliveryRoutes = routes();
  const { app, calls, auth, logs, snapshot } = await setup(t, accept, {
    deliveryRoutes,
  });
  const route = deliveryRoutes.issue("qq");
  for (const fields of [
    { channel: "both" },
    { channel: "" },
    { route, channel: "qq" },
    { route: null },
    { route: "" },
    { route: " qq" },
    { route: "x".repeat(257) },
    { route: "a\nb" },
    { route: "👋" },
    { route, other: 1 },
  ])
    assert.equal(
      (await call(app, "notify", { text: "hello", ...fields })).error.code,
      -32602,
    );
  const stale = "stale-" + randomUUID();
  const failed = await call(app, "notify", { text: "test", route: stale });
  assert.equal(failed.result.isError, true);
  assert.ok(!JSON.stringify([failed, logs]).includes(stale));
  for (const invalid of [null, undefined, "both", "weixin"]) {
    deliveryRoutes.resolve = () => invalid;
    const response = await call(app, "notify", { channel: "qq", text: "test" });
    assert.equal(response.result.isError, true);
  }
  assert.equal(auth.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(snapshot(), null);
});

test("route references survive restart and legacy queued messages retain their original payload", async (t) => {
  const deliveryRoutes = routes();
  const { app, start, history, snapshot, calls } = await setup(t);
  const old = message("qq");
  const current = message("weixin");
  const p = params();
  await sub(app, p);
  assert.deepEqual(
    (await rpc(app, "tools/list")).result.tools.find((t) => t.name === "notify")
      .inputSchema.required,
    ["channel", "text"],
  );
  assert.equal(
    (await call(app, "notify", { text: "no channel" })).error.code,
    -32602,
  );
  assert.equal(
    (await call(app, "notify", { route: "x", text: "no channel" })).error.code,
    -32602,
  );
  await app.publish(old);
  await app.close();
  const upgraded = await start({ deliveryRoutes });
  await upgraded.publish(current);
  const route = snapshot().queue.at(-1).event.data.delivery_route;
  assert.equal(route, deliveryRoutes.issue("weixin"));
  await upgraded.close();
  const restored = await start({ deliveryRoutes });
  await waitFor(() => !restored.status().pending);
  assert.deepEqual(history[1].data.data, old);
  assert.deepEqual(history[2].data.data, { ...current, delivery_route: route });
  assert.equal((await restored.publish(current)).duplicate, true);
  await rpc(restored, "events/unsubscribe", p);
  assert.equal(restored.status().subscribed, false);
  assert.equal(
    (await call(restored, "notify", { route, text: "scheduled" })).result
      .isError,
    false,
  );
  assert.equal(calls[0].ctx.channel, "weixin");
  await restored.close();
  const again = await start({ deliveryRoutes });
  await call(again, "notify", { channel: "weixin", text: "scheduled" });
  assert.equal(calls.length, 1);
});

test("a valid route never bypasses the local permission check", async (t) => {
  const deliveryRoutes = routes();
  const { app, calls } = await setup(t, accept, {
    deliveryRoutes,
    authorize: ({ channel }) => channel !== "weixin",
  });
  assert.equal(
    (
      await call(app, "notify", {
        route: deliveryRoutes.issue("weixin"),
        text: "test",
      })
    ).result.isError,
    true,
  );
  assert.equal(calls.length, 0);
});

test("Dot exposes a fixed platform hint without provider data or automatic retries", async (t) => {
  let attempts = 0;
  const { app } = await setup(t, accept, {
    execute: async () => {
      attempts++;
      const error = new ApiError("QQ", 400, 40034035);
      error.message = "PRIVATE_PROVIDER_DATA";
      throw error;
    },
  });
  const args = { channel: "qq", text: "ready" };
  const response = await call(app, "notify", args);
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /允许主动发消息/);
  assert.doesNotMatch(JSON.stringify(response), /PRIVATE_PROVIDER_DATA/);
  assert.ok((await call(app, "notify", args)).result.isError);
  assert.equal(attempts, 1);
});

test(
  "a slow IM send leaves the other listener free to publish and suppresses duplicate replies",
  { timeout: 5000 },
  async (t) => {
    const sending = Promise.withResolvers();
    const accepted = Promise.withResolvers();
    const writes = [];
    const { app, snapshot } = await setup(
      t,
      async (item) => {
        if (item.data.data?.channel === "weixin") await accepted.promise;
        return accept(item);
      },
      {
        execute: async (name, args, ctx) => {
          writes.push(ctx.channel);
          if (ctx.channel === "weixin") await sending.promise;
        },
      },
    );
    t.after(() => {
      sending.resolve();
      accepted.resolve();
    });
    await sub(app, params());
    const first = message();
    await app.publish(first, "private context");
    await waitFor(() => snapshot().queue[0]?.attempts === 1);
    const args = { message_id: first.message_id, text: "ack" };
    const slow = call(app, "reply", args);
    await waitFor(() => writes.length === 1);
    assert.equal(snapshot().queue[0].write, "reserved");
    assert.equal((await call(app, "reply", args)).result.isError, true);
    const second = message("qq");
    await app.publish(second, "qq reply id");
    accepted.resolve();
    await waitFor(() => !app.status().pending);
    assert.equal(snapshot().history[0].write, "reserved");
    assert.equal(
      (await call(app, "reply", { message_id: second.message_id, text: "ok" }))
        .result.isError,
      false,
    );
    sending.resolve();
    assert.equal((await slow).result.isError, false);
    assert.deepEqual(writes, ["weixin", "qq"]);
    assert.deepEqual(
      snapshot().history.map((h) => h.write),
      ["sent", "sent"],
    );
  },
);

test(
  "late provider success cannot restore revoked state or modify a closed snapshot",
  { timeout: 5000 },
  async (t) => {
    for (const operation of ["revoke", "close"]) {
      const sending = Promise.withResolvers();
      let signal;
      const { app, snapshot } = await setup(t, accept, {
        execute: async (name, args, ctx) => {
          signal = ctx.signal;
          await sending.promise;
        },
      });
      t.after(() => sending.resolve());
      const args = { channel: "qq", text: "notification" };
      const inProgress = call(app, "notify", args);
      await waitFor(() => !!signal);
      assert.equal((await call(app, "notify", args)).result.isError, true);
      await app[operation]();
      assert.ok(signal.aborted);
      const stopped = snapshot();
      assert.equal(stopped.notices.length, operation === "revoke" ? 0 : 1);
      sending.resolve();
      assert.equal((await inProgress).result.isError, true);
      assert.equal(snapshot(), stopped);
    }
  },
);

test(
  "verification does not block IM ingress, shares a challenge and cannot undo cancellation",
  { timeout: 5000 },
  async (t) => {
    const hold = Promise.withResolvers();
    const { app, history, snapshot } = await setup(t, async (item, n) => {
      if (n === 2) await hold.promise;
      return accept(item);
    });
    t.after(() => hold.resolve());
    const p = params();
    await sub(app, p);
    p.delivery.secret = secret();
    const refresh = sub(app, p);
    await waitFor(() => history.length === 2);
    const duplicate = sub(app, p);
    await app.publish(message("qq"));
    await waitFor(() => !app.status().pending);
    assert.equal(history.length, 3);
    assert.equal(history[2].data.name, "message.created");
    assert.deepEqual((await rpc(app, "events/unsubscribe", p)).result, {});
    assert.ok(history[1].signal.aborted);
    hold.resolve();
    assert.ok((await refresh).error);
    assert.ok((await duplicate).error);
    assert.equal(snapshot().sub, null);
    assert.deepEqual(app.status(), { subscribed: false });
  },
);

test("DNS uses system lookup with all IPv4, rejects private/mixed, narrowly opt-in fallback", async () => {
  const url = "https://example.chatgpt.com/lab?nonce=private";
  const signal = new AbortController().signal;
  let count = 0;
  const system =
    (...ips) =>
    async (host, opts) => {
      assert.equal(host, "example.chatgpt.com");
      assert.deepEqual(opts, { all: true, family: 4 });
      return ips.map((address) => ({ address, family: 4 }));
    };
  const doh = async (host) => {
    count++;
    assert.equal(host, "example.chatgpt.com");
    return ["1.1.1.1"];
  };
  for (const raw of [
    "https://openai.com.evil.example/path",
    "https://fooopenai.com/path",
    "http://chatgpt.com/p",
    "https://openai.com@chatgpt.com/path",
    "https://openai.com:8443/",
    "https://[::1]/",
    "https://api.openai.com/#f",
  ])
    assert.throws(() => officialUrl(raw));
  assert.equal(
    (await resolveCallback(url, signal, true, system("8.8.8.8"), doh)).ip,
    "8.8.8.8",
  );
  for (const addr of [
    "127.0.0.1",
    "172.16.0.1",
    "10.0.0.1",
    "198.18.1.1",
    "192.168.1.1",
    "169.254.169.254",
    "192.0.2.1",
    "::1",
    "100.64.0.1",
    "224.0.0.1",
    "255.255.255.255",
  ])
    await assert.rejects(
      resolveCallback(url, signal, true, system("8.8.8.8", addr), doh),
    );
  await assert.rejects(
    resolveCallback(url, signal, false, system("198.18.1.2"), doh),
  );
  await assert.rejects(
    resolveCallback(url, signal, true, system("127.0.0.1"), doh),
  );
  await assert.rejects(
    resolveCallback(
      url,
      signal,
      true,
      async () => {
        throw Error("offline");
      },
      doh,
    ),
  );
  assert.equal(count, 0);
  assert.equal(
    (
      await resolveCallback(
        url,
        signal,
        true,
        system("198.18.1.1", "198.19.0.1"),
        doh,
      )
    ).ip,
    "1.1.1.1",
  );
  assert.equal(count, 1);
  await assert.rejects(
    resolveCallback(url, signal, true, system("198.18.1.1"), async () => [
      "10.0.0.1",
    ]),
  );
  for (const n of [23, 65])
    assert.throws(() =>
      signingKey("whsec_" + randomBytes(n).toString("base64")),
    );
  for (const n of [24, 32, 64])
    assert.equal(
      signingKey("whsec_" + randomBytes(n).toString("base64")).length,
      n,
    );
});

test("Streamable HTTP initialize, discovery, notice, no side effects without request ID", async (t) => {
  const { app, history } = await setup(t);
  const server = createServer(app.handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const url = "http://127.0.0.1:" + server.address().port + "/mcp";
  const post = (method, params, id) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
  const init = await (
    await post("initialize", { protocolVersion: "2025-03-26" }, 1)
  ).json();
  assert.deepEqual(init.result.capabilities, { tools: {}, events: {} });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.equal((await post("notifications/initialized")).status, 202);
  assert.equal((await post("events/subscribe", params())).status, 202);
  assert.equal(history.length, 0);
  assert.deepEqual(
    (await (await post("tools/list", {}, 2)).json()).result.tools.map(
      (tool) => tool.name,
    ),
    ["status", "reply", "notify"],
  );
  assert.equal(
    (await (await post("events/list", {}, 3)).json()).result.events[0].name,
    "message.created",
  );
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url, { method: "POST", body: "abc" })).status, 415);
  assert.equal((await post("ping", { a: "x".repeat(65536) }, 1)).status, 413);
});

test("validation, failed challenge, no leakage or activation", async (t) => {
  for (const mock of [
    () => ({ status: 200, body: '{"challenge":"wrong"}' }),
    (e) => ({ ...accept(e), status: 302 }),
    () => {
      throw Error("simulated_network_failure");
    },
  ]) {
    const { app, history, logs } = await setup(t, mock);
    const p = params();
    for (const bad of [
      { arguments: { channel: "wechat" } },
      { ttlMs: -1 },
      { name: "wrong" },
      { delivery: { ...p.delivery, secret: "short" } },
      { delivery: { ...p.delivery, url: "https://example.org/test" } },
    ])
      assert.equal((await sub(app, { ...p, ...bad })).error.code, -32602);
    assert.equal(history.length, 0);
    const res = await sub(app, p);
    assert.equal(res.error.code, -32015);
    assert.equal(res.error.data.reason, "challenge_failed");
    assert.deepEqual(app.status(), { subscribed: false });
    await assert.rejects(app.publish(message()), /DOT_NO_SUBSCRIPTION/);
    assert.ok(
      !JSON.stringify([res, logs]).includes("simulated_network_failure"),
    );
  }
});

test("idempotent subscription, key rotation, signed matching delivery, redacted status and tools", async (t) => {
  const { app, logs, history, calls, auth, snapshot } = await setup(t);
  const p = params("weixin");
  const first = await sub(app, p);
  assert.equal((await sub(app, p)).result.id, first.result.id);
  assert.equal(history.length, 1);
  assert.equal((await sub(app, params())).error.code, -32000);
  const old = p.delivery.secret;
  p.delivery.secret = secret();
  assert.equal((await sub(app, p)).result.id, first.result.id);
  assert.equal(history.length, 2);
  assert.equal(app.status().channel, "weixin");
  await assert.rejects(app.publish(message("qq")), /DOT_CHANNEL_MISMATCH/);
  await assert.rejects(
    app.publish({ ...message(), text: "中".repeat(2001) }),
    /DOT_INVALID_MESSAGE/,
  );
  const m = message();
  const a = await app.publish(m);
  assert.equal((await app.publish(m)).duplicate, true);
  await assert.rejects(
    app.publish({ ...m, text: "changed" }),
    /DOT_ID_CONFLICT/,
  );
  await waitFor(() => app.status().pending === 0);
  assert.equal((await app.publish(m)).eventId, a.eventId);
  assert.equal(history.length, 3);
  const { data, body, headers } = history[2];
  assert.deepEqual(data.data, m);
  assert.equal(data.name, "message.created");
  assert.equal(data.cursor, null);
  assert.equal(headers["webhook-id"], data.eventId);
  assert.equal(headers["X-MCP-Subscription-Id"], first.result.id);
  const sign = (key) =>
    "v1," +
    createHmac("sha256", signingKey(key))
      .update(data.eventId + "." + headers["webhook-timestamp"] + "." + body)
      .digest("base64");
  assert.equal(
    headers["webhook-signature"],
    [p.delivery.secret, old].map(sign).join(" "),
  );
  const args = { message_id: m.message_id, text: "ack" };
  assert.ok(
    (await call(app, "reply", { ...args, message_id: "unknown" })).result
      .isError,
  );
  await Promise.all([call(app, "reply", args), call(app, "reply", args)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ctx.channel, "weixin");
  assert.ok(
    calls[0].ctx.idempotencyKey &&
      !calls[0].ctx.idempotencyKey.includes(m.message_id),
  );
  assert.deepEqual(
    auth.filter((r) => r.action === "deliver").map((r) => r.channel),
    ["weixin"],
  );
  assert.equal(
    (await call(app, "reply", { ...args, channel: "qq" })).error.code,
    -32602,
  );
  const notify = { channel: "qq", text: "simulated" };
  await call(app, "notify", notify);
  await call(app, "notify", notify);
  await call(app, "status");
  assert.deepEqual(
    calls.map((c) => c.name),
    ["reply", "notify", "status"],
  );
  for (const value of [
    m.message_id,
    m.text,
    p.delivery.url,
    p.delivery.secret,
    old,
    history[0].data.challenge,
  ])
    assert.ok(!JSON.stringify([logs, app.status()]).includes(value));
  assert.ok(!JSON.stringify(snapshot()).includes(m.text));
  delete p.delivery.secret;
  await rpc(app, "events/unsubscribe", params());
  assert.ok(app.status().subscribed);
  for (let i = 0; i < 2; i++)
    assert.deepEqual((await rpc(app, "events/unsubscribe", p)).result, {});
  assert.equal(app.status().subscribed, false);
  await assert.rejects(app.publish(m), /DOT_NO_SUBSCRIPTION/);
});

test("restart resumes durable queue, retry preserves ID and body, refreshed signatures, dedupe retained", async (t) => {
  const { app, start, history, calls, snapshot } = await setup(t, (item, n) =>
    n === 2 ? { status: 503 } : accept(item),
  );
  const p = params();
  await sub(app, p);
  const m = message("qq");
  await app.publish(m);
  await waitFor(() => history.length === 2);
  await app.close();
  assert.equal(snapshot().queue.length, 1);
  const second = await start();
  await waitFor(() => second.status().pending === 0);
  assert.equal(history.length, 3);
  assert.equal(history[1].body, history[2].body);
  assert.notEqual(
    history[1].headers["webhook-signature"],
    history[2].headers["webhook-signature"],
  );
  const args = { message_id: m.message_id, text: "ack" };
  await call(second, "reply", args);
  await second.close();
  const third = await start();
  assert.equal((await third.publish(m)).duplicate, true);
  await call(third, "reply", args);
  assert.equal(calls.length, 1);
  await third.revoke();
  assert.equal(snapshot().sub, null);
  assert.equal(snapshot().history.length, 0);
  await third.close();
  assert.equal((await start()).status().subscribed, false);
});

test("authorization denies subscribe, queued work, notification and status independently", async (t) => {
  const deny = new Set(["subscribe", "notify", "status", "deliver"]);
  const { app, calls, history } = await setup(t, accept, {
    authorize: ({ action }) => !deny.has(action),
  });
  assert.ok((await sub(app, params())).error);
  assert.equal(history.length, 0);
  deny.delete("subscribe");
  assert.ok((await sub(app, params())).result);
  const m = message();
  await app.publish(m);
  await waitFor(() => app.status().pending === 0);
  await assert.rejects(app.publish(m), /DOT_DELIVERY_FAILED/);
  assert.ok(
    (await call(app, "notify", { channel: "weixin", text: "test" })).result
      .isError,
  );
  assert.ok((await call(app, "status")).result.isError);
  assert.equal(history.length, 1);
  assert.equal(calls.length, 0);
});

test("expiry and permanent HTTP errors never retry, 410 clears the owner subscription", async (t) => {
  const { app, snapshot } = await setup(t);
  await sub(app, { ...params(), ttlMs: 10 });
  await waitFor(() => !snapshot().sub);
  await assert.rejects(app.publish(message()), /DOT_NO_SUBSCRIPTION/);
  for (const status of [410, 413, 302]) {
    const { app: service, history } = await setup(t, (item, n) =>
      n === 1 ? accept(item) : { status },
    );
    await sub(service, params());
    await service.publish(message());
    await waitFor(() => !service.status().pending);
    assert.equal(history.length, 2);
    assert.equal(service.status().subscribed, status !== 410);
  }
});

test("cross-owner or corrupted storage rejected, storage failure never grants delivery", async (t) => {
  const { app, history, start, snapshot } = await setup(t);
  await sub(app, params());
  await app.close();
  await assert.rejects(start({ owner: "foreign" }), /DOT_STATE/);
  await assert.rejects(
    start({
      load: () => ({
        ...snapshot(),
        sub: { ...snapshot().sub, url: "https://localhost/" },
      }),
    }),
    /DOT_STATE/,
  );
  const second = await start({
    save: () => {
      throw Error("sensitive storage path");
    },
  });
  await assert.rejects(second.publish(message()), /DOT_STORE/);
  await assert.rejects(second.revoke(), /DOT_STORE/);
  assert.equal(second.status().subscribed, false);
  assert.equal(history.length, 1);
});

test("an unconfirmed notification survives restart and cannot be repeated", async (t) => {
  let fail = true;
  const keys = [];
  const { app, history, logs, start, snapshot } = await setup(t, accept, {
    execute: async (name, args, context) => {
      keys.push(context.idempotencyKey);
      if (fail) throw Error("private backend detail");
      return "ok";
    },
  });
  const n = { channel: "qq", text: "Synthetic " + randomUUID() };
  const res = await call(app, "notify", n);
  assert.equal(res.result.isError, true);
  assert.ok(!JSON.stringify([res, logs]).includes("private backend detail"));
  assert.equal(snapshot().notices[0].write, "reserved");
  fail = false;
  assert.equal((await call(app, "notify", n)).result.isError, true);
  await app.close();
  const next = await start();
  assert.equal(
    (await call(next, "notify", { ...n, text: "  " + n.text })).result.isError,
    true,
  );
  assert.equal(keys.length, 1);
  assert.equal(
    (await call(next, "notify", { ...n, text: "different" })).result.isError,
    false,
  );
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(history.length, 0);
});

test("restart preserves local reply context without exposing it in callbacks, logs, authorization or tool output", async (t) => {
  for (const channel of ["qq", "weixin"]) {
    const context = channel + "-private-" + randomUUID();
    const { app, start, history, logs, auth, snapshot } = await setup(t);
    await sub(app, params(channel));
    const m = message(channel);
    await app.publish(m, context);
    assert.equal(snapshot().queue[0].context, context);
    await waitFor(() => app.status().pending === 0);
    assert.equal(snapshot().history[0].context, context);
    await app.close();
    const received = [];
    const next = await start({
      execute: async (name, args, details) => {
        received.push(details.context);
        assert.equal(snapshot().history[0].write, "reserved");
        assert.equal(snapshot().history[0].context, "");
        return { providerMetadata: context };
      },
    });
    const args = { message_id: m.message_id, text: "ack" };
    const res = await call(next, "reply", args);
    assert.equal(res.result.isError, false);
    assert.deepEqual(received, [context]);
    assert.equal(snapshot().history[0].write, "sent");
    assert.ok(
      !JSON.stringify([
        res,
        history,
        logs,
        auth,
        snapshot(),
        next.status(),
      ]).includes(context),
    );
    await next.close();
    const last = await start({
      execute: () => {
        received.push("unexpected");
      },
    });
    await call(last, "reply", { ...args, text: "second" });
    assert.deepEqual(received, [context]);
  }
});

test("failed reply stays reserved after restart; write-ahead storage failure prevents side effects", async (t) => {
  const { app, start, snapshot, calls } = await setup(t);
  const m = message();
  await sub(app, params());
  await app.publish(m, "private");
  await waitFor(() => !app.status().pending);
  await app.close();
  const args = { message_id: m.message_id, text: "ack" };
  const failedSave = await start({
    save: () => {
      throw Error("out of space");
    },
  });
  assert.equal((await call(failedSave, "reply", args)).result.isError, true);
  assert.equal(
    (await call(failedSave, "notify", { channel: "qq", text: "ack" })).result
      .isError,
    true,
  );
  assert.equal(calls.length, 0);
  await failedSave.close();
  const uncertain = await start({
    execute: () => {
      throw Error("unknown receipt");
    },
  });
  assert.equal((await call(uncertain, "reply", args)).result.isError, true);
  assert.equal(snapshot().history[0].write, "reserved");
  await uncertain.close();
  const next = await start();
  assert.equal((await call(next, "reply", args)).result.isError, true);
  assert.equal(calls.length, 0);
});

test("limits: inbound 2000 code points, reply 4800, notify 1800, bounded private context", async (t) => {
  const { app, calls } = await setup(t);
  await sub(app, params());
  const m = { ...message(), text: "🐋".repeat(2000) };
  await assert.rejects(app.publish(m, "x".repeat(4097)), /DOT_INVALID_MESSAGE/);
  await assert.rejects(
    app.publish({ ...m, context: "private" }),
    /DOT_INVALID_MESSAGE/,
  );
  await app.publish(m, "x".repeat(4096));
  await waitFor(() => !app.status().pending);
  const n = { channel: "weixin", text: "🐋".repeat(1800) };
  const r = { message_id: m.message_id, text: "🐋".repeat(4800) };
  assert.equal(
    (await call(app, "notify", { ...n, text: n.text + "1" })).error.code,
    -32602,
  );
  assert.equal(
    (await call(app, "reply", { ...r, text: r.text + "1" })).error.code,
    -32602,
  );
  assert.equal((await call(app, "notify", n)).result.isError, false);
  assert.equal((await call(app, "reply", r)).result.isError, false);
  assert.equal(calls.length, 2);
});

test("while a callback is outstanding, revoke aborts it and prevents sending the rest", async (t) => {
  let aborted = false;
  const { app, history, snapshot } = await setup(t, (entry) => {
    if (entry.data.type === "verification") return accept(entry);
    return new Promise((resolve) =>
      entry.signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          resolve({ status: 503 });
        },
        { once: true },
      ),
    );
  });
  await sub(app, params());
  await Promise.all([app.publish(message()), app.publish(message())]);
  await waitFor(() => history.length === 2);
  await app.revoke();
  assert.equal(aborted, true);
  assert.equal(history.length, 2);
  assert.equal(snapshot().queue.length, 0);
  assert.equal(snapshot().sub, null);
});

test("queue bound, duplicate suppression and renewal with a short granted lifetime", async (t) => {
  const { app, history } = await setup(t);
  const p = params();
  const first = await sub(app, { ...p, ttlMs: 5000 });
  const next = await sub(app, { ...p, ttlMs: 30000 });
  assert.equal(first.result.id, next.result.id);
  assert.ok(
    Date.parse(first.result.refreshBefore) <
      Date.parse(next.result.refreshBefore),
  );
  const firstMessage = message();
  await app.publish(firstMessage);
  await Promise.all(Array.from({ length: 63 }, () => app.publish(message())));
  await assert.rejects(app.publish(message()), /DOT_QUEUE_FULL/);
  assert.equal((await app.publish(firstMessage)).duplicate, true);
  await app.revoke();
  assert.equal(history.length, 1);
});
