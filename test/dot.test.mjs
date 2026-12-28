import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  connectDot,
  dotBindings,
  dotChannels,
} from "../plugins/codex-im/src/dot.mjs";
import {
  config,
  file,
  save,
  saveCredential,
} from "../plugins/codex-im/src/config.mjs";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { status } from "../plugins/codex-im/src/services.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";

async function wait(until) {
  const end = Date.now() + 8000;
  do {
    if (until()) return;
    await sleep(25);
  } while (Date.now() < end);
  assert.fail("Dot test timed out");
}

async function dotFixture(t, push = "qq", channelFactory) {
  const prev = process.env.CODEX_IM_HOME;
  const dir = await mkdtemp(path.join(tmpdir(), "dot-pair-"));
  process.env.CODEX_IM_HOME = dir;
  const all = [];
  t.after(async () => {
    for (const a of all) await a?.close();
    if (prev === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = prev;
    await rm(dir, { recursive: true, force: true });
  });
  const cfg = await config();
  cfg.qq.appId = "test";
  cfg.qq.owner = "owner";
  await save("qq.auth.json", { fixture: "one" });
  await save("weixin.auth.json", { fixture: "two" });
  cfg.dot = {
    id: randomUUID(),
    bindings: await dotBindings(cfg),
    tunnelId: "tunnel_" + randomUUID(),
    push,
  };
  await save("config.json", cfg);
  await saveCredential("dot", {
    id: cfg.dot.id,
    key: "fake",
    vault: randomBytes(32).toString("base64"),
  });
  const events = [],
    sent = [],
    tunnels = [];
  const start = async (name, service) => {
    const channel = await connectDot(
      {
        cfg,
        name,
        signal: new AbortController().signal,
        verifyConfig: async () => true,
        service: service ?? {
          send: async (text, context, _, o) =>
            sent.push({ text, context, proactive: o.proactive }),
        },
      },
      {
        channel: channelFactory,
        startTunnel: async ({ url, onState, signal }) => {
          tunnels.push(url);
          onState("ready");
          await new Promise((resolve) =>
            signal.addEventListener("abort", resolve, { once: true }),
          );
        },
        transport: async ({ body }) => {
          const e = JSON.parse(body);
          if (e.data) events.push(e.data);
          return {
            status: 200,
            body: JSON.stringify({ challenge: e.challenge }),
          };
        },
      },
    );
    all.push(channel);
    return channel;
  };
  const url = () => tunnels.at(-1);
  const raw = (u, method, params, headers = {}) =>
    fetch(u, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const rpc = async (method, params) =>
    (await raw(url(), method, params)).json();
  const tool = async (name, args) =>
    (await rpc("tools/call", { name, arguments: args })).result;
  const p = {
    name: "message.created",
    arguments: {},
    delivery: {
      mode: "webhook",
      url: "https://chatgpt.com/events/test",
      secret: "whsec_" + randomBytes(32).toString("base64"),
    },
  };
  return { cfg, events, sent, tunnels, start, url, raw, rpc, tool, p };
}

test("a single encrypted transport serves both listeners, survives restart and blocks changed bindings", async (t) => {
  const { cfg, events, sent, tunnels, start, url, raw, rpc, tool, p } =
    await dotFixture(t);
  assert.deepEqual(
    await dotChannels({
      dot: { ...cfg.dot, bindings: { weixin: cfg.dot.bindings.weixin } },
      get qq() {
        assert.fail("ungranted QQ binding should not be read");
      },
    }),
    ["weixin"],
  );
  const primary = await start("qq");
  await wait(() => primary.status() === "listening");
  const local = await status();
  assert.deepEqual(local.dotAuthorizedChannels, ["qq", "weixin"]);
  assert.equal(local.dotNotificationChannel, "qq");
  assert.doesNotMatch(JSON.stringify(local), /tunnel_|fixture|owner|vault/);
  assert.equal((await raw(new URL("/mcp", url()), "tools/list")).status, 404);
  assert.equal(
    (
      await raw(url(), "tools/list", undefined, {
        origin: "https://example.test",
      })
    ).status,
    404,
  );
  assert.deepEqual(
    (await rpc("tools/list")).result.tools.map((t) => t.name).sort(),
    ["notify", "reply", "status"],
  );
  await assert.rejects(primary.send("test", "context"));
  assert.ok((await rpc("events/subscribe", p)).result?.id);
  const secondary = await start("weixin");
  await wait(() => secondary.status() === "subscribed");
  assert.equal(tunnels.length, 1);
  await secondary.send("private question", "weixin-secret-context");
  assert.equal(await primary.activity(), undefined);
  await wait(() => events.length === 1);
  assert.ok(["sending", "waiting"].includes(await secondary.activity()));
  await primary.send("local test", "qq-private-id");
  await wait(() => events.length === 2);
  assert.deepEqual(
    events.map((e) => e.channel),
    ["weixin", "qq"],
  );
  assert.doesNotMatch(
    JSON.stringify(events),
    /weixin-secret-context|qq-private-id/,
  );
  assert.doesNotMatch(
    await readFile(file("dot.state.json"), "utf8"),
    /whsec_|private question|weixin-secret|qq-private-id|chatgpt.com/,
  );
  await secondary.close();
  await primary.close();
  const again = await start("qq");
  await wait(() => again.status() === "subscribed");
  const reply = { message_id: events[1].message_id, text: "Done" };
  assert.equal((await tool("reply", reply)).isError, false);
  assert.equal(await again.activity(), undefined);
  await tool("reply", reply);
  assert.equal(
    (await tool("notify", { channel: "weixin", text: "test" })).isError,
    true,
  );
  assert.equal(
    (await tool("notify", { channel: "qq", text: "notice" })).isError,
    false,
  );
  assert.deepEqual(sent, [
    { text: "Done", context: "qq-private-id", proactive: false },
    { text: "notice", context: undefined, proactive: true },
  ]);
  // Let WeChat take over the same subscription. An event reply must use its
  // original context even if a newer DM has arrived. Notifications stay on QQ.
  await again.close();
  const wxSent = [];
  const wx = weixinChannel(
    { owner: "owner", bot: "bot", token: "fixture" },
    {
      fetcher: async (url, { body }) => {
        assert.ok(url.endsWith("/sendmessage"));
        wxSent.push(JSON.parse(body).msg);
        return Response.json({ ret: 0 });
      },
    },
  );
  await save("weixin.state.json", { identity: wx.identity, reply: "newer" });
  const weixin = await start("weixin", wx);
  await wait(() => weixin.status() === "subscribed");
  const restored = JSON.parse((await tool("status", {})).content[0].text);
  assert.deepEqual(restored.channels, ["qq", "weixin"]);
  assert.equal(restored.notifications, "qq");
  const answer = {
    message_id: events[0].message_id,
    text: "好".repeat(1799) + "🚀",
  };
  assert.equal((await tool("reply", answer)).isError, false);
  await tool("reply", answer);
  assert.equal(
    (await tool("notify", { channel: "weixin", text: "blocked" })).isError,
    true,
  );
  assert.equal(wxSent.length, 1);
  assert.equal(wxSent[0].to_user_id, "owner");
  assert.equal(wxSent[0].context_token, "weixin-secret-context");
  assert.equal(wxSent[0].item_list[0].text_item.text, answer.text);
  await save("qq.auth.json", { fixture: "new-binding" });
  assert.equal((await status()).dotNotificationChannel, "off");
  assert.equal(
    (await tool("notify", { channel: "qq", text: "blocked" })).isError,
    true,
  );
  const replaced = await start("qq");
  assert.equal(replaced, undefined);
  await save("weixin.auth.json", { fixture: "replaced" });
  await assert.rejects(weixin.send("ignore", "context"));
  await save("weixin.auth.json", { fixture: "two" });
  assert.equal(sent.length, 2);
  assert.ok((await rpc("events/unsubscribe", p)).result);
  assert.equal(weixin.status(), "listening");
  await weixin.close();
  await save("qq.auth.json", { fixture: "one" });
  const saved = JSON.parse(await readFile(file("dot.state.json"), "utf8"));
  await save("dot.state.json", { data: "unreadable" });
  const impaired = await start("qq");
  await wait(() => impaired.status() === "error");
  // A failed activation must release the socket for the other listener.
  await save("dot.state.json", saved);
  const successor = await start("weixin");
  await wait(() => successor.status() === "listening");
  assert.equal(tunnels.length, 4);
});

test("a single-channel subscription is reported only in its own DM, on either host", async (t) => {
  const { start, rpc, p, tunnels, events } = await dotFixture(t);
  const host = await start("qq");
  await wait(() => host.status() === "listening");
  const filter = { ...p, arguments: { channel: "weixin" } };
  assert.ok((await rpc("events/subscribe", filter)).result.id);
  assert.equal(host.status(), "filtered");
  await assert.rejects(host.send("not subscribed", "qq-context"));
  const peer = await start("weixin");
  await wait(() => peer.status() === "subscribed");
  await peer.send("allowed", "wx-context");
  await wait(() => events.length === 1);
  await peer.close();
  await host.close();

  const replacement = await start("weixin");
  await wait(() => replacement.status() === "subscribed");
  const excluded = await start("qq");
  await wait(() => excluded.status() !== "starting");
  assert.equal(excluded.status(), "filtered");
  await assert.rejects(excluded.send("not subscribed", "qq-context"));
  assert.equal(excluded.status(), "filtered");
  assert.equal(replacement.status(), "subscribed");
  assert.equal(tunnels.length, 2);
  assert.deepEqual(events.map((event) => event.channel), ["weixin"]);
});

test("a slow progress query does not mark Dot offline or shorten delivery deadlines", async (t) => {
  const { start, rpc, p } = await dotFixture(t);
  const primary = await start("qq");
  await wait(() => primary.status() === "listening");
  assert.ok((await rpc("events/subscribe", p)).result?.id);
  // A global fetch proxy can reject or stall even loopback traffic.
  const proxy = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Proxy rejected the local request");
  });
  const secondary = await start("weixin");
  await wait(() => secondary.status() !== "starting");
  assert.equal(secondary.status(), "subscribed");
  assert.equal(proxy.mock.callCount(), 0);
  const deadlines = [];
  t.mock.method(AbortSignal, "timeout", (ms) => {
    deadlines.push(ms);
    return AbortSignal.abort();
  });
  assert.equal(await secondary.activity(), "unavailable");
  assert.equal(secondary.status(), "subscribed");
  await assert.rejects(secondary.send("test", "context"), {
    code: "DOT_RELAY_UNCONFIRMED",
  });
  assert.deepEqual(deadlines, [400, 5000]);
});

test("dual DM notifications stay on their requested source across host changes and subscription renewal", async (t) => {
  const sent = [],
    opened = [];
  function service(channel) {
    return {
      identity: "fake-" + channel,
      async send(text, context, signal, { proactive }) {
        signal.throwIfAborted();
        sent.push({ channel, text, context, proactive });
      },
    };
  }
  const { cfg, events, tunnels, start, rpc, tool, p } = await dotFixture(
    t,
    "both",
    async (channel) => {
      opened.push(channel);
      return service(channel);
    },
  );
  const notify = (args) => tool("notify", args);
  const access = async () =>
    JSON.parse((await tool("status", {})).content[0].text);
  const primary = await start("qq", service("qq"));
  await wait(() => primary.status() === "listening");
  const initial = (await rpc("events/subscribe", p)).result;
  const peer = await start("weixin", service("weixin"));
  await wait(() => peer.status() === "subscribed");
  assert.equal(tunnels.length, 1);
  const settings = await access();
  assert.equal(settings.notifications, "both");
  assert.deepEqual(settings.notificationChannels, ["qq", "weixin"]);
  assert.equal(settings.defaultChannel, "qq");
  await peer.send("WeChat reminder", "wx-original");
  await primary.send("QQ reminder", "qq-original");
  await wait(() => events.length === 2);
  const [wx, qq] = events;
  assert.equal(wx.channel, "weixin");
  assert.equal(qq.channel, "qq");
  assert.ok(wx.delivery_route && qq.delivery_route);
  assert.notEqual(wx.delivery_route, qq.delivery_route);
  assert.doesNotMatch(
    JSON.stringify(events),
    /wx-original|qq-original|fixture/,
  );
  await save("weixin.state.json", {
    identity: "fake-weixin",
    reply: "wx-latest",
  });

  // Use the cross-host provider for both kinds of delivery. A direct reply
  // must target the original context. A scheduled notification needs fresh context.
  assert.equal(
    (await tool("reply", { message_id: wx.message_id, text: "answer" }))
      .isError,
    false,
  );
  assert.equal((await notify({ text: "same" })).isError, false);
  assert.equal(
    (await notify({ channel: "weixin", text: "same" })).isError,
    false,
  );
  await notify({ channel: "qq", text: "same" });
  await notify({ route: wx.delivery_route, text: "same" });
  assert.deepEqual(sent, [
    {
      channel: "weixin",
      text: "answer",
      context: "wx-original",
      proactive: false,
    },
    { channel: "qq", text: "same", context: undefined, proactive: true },
    {
      channel: "weixin",
      text: "same",
      context: "wx-latest",
      proactive: true,
    },
  ]);
  assert.deepEqual(opened, ["weixin"]);
  const { lastReply } = await access();
  assert.equal(lastReply.channel, "weixin");
  for (const key of ["dispatchMs", "waitMs", "sendMs"])
    assert.ok(lastReply[key] >= 0);
  await peer.close();
  await primary.close();
  const restart = await start("weixin", service("weixin"));
  await wait(() => restart.status() === "subscribed");
  const refreshed = {
    ...p,
    delivery: {
      ...p.delivery,
      secret: "whsec_" + randomBytes(32).toString("base64"),
    },
  };
  assert.equal(
    (await rpc("events/subscribe", refreshed)).result.id,
    initial.id,
  );
  await save("weixin.state.json", { identity: "fake-weixin", reply: "wx-new" });
  const result = await notify({ route: wx.delivery_route, text: "scheduled" });
  assert.equal(result.isError, false);
  assert.equal(
    (await notify({ route: qq.delivery_route, text: "scheduled" })).isError,
    false,
  );
  assert.deepEqual(opened, ["weixin", "qq"]);
  assert.deepEqual(sent.slice(3), [
    {
      channel: "weixin",
      text: "scheduled",
      context: "wx-new",
      proactive: true,
    },
    {
      channel: "qq",
      text: "scheduled",
      context: undefined,
      proactive: true,
    },
  ]);
  assert.ok(
    !JSON.stringify([result, await access(), sent]).includes(wx.delivery_route),
  );
  await notify({ text: "same" });
  assert.equal(
    (await notify({ route: wx.delivery_route + "x", text: "invalid" })).isError,
    true,
  );
  assert.equal(
    (
      await rpc("tools/call", {
        name: "notify",
        arguments: {
          route: wx.delivery_route,
          channel: "qq",
          text: "conflict",
        },
      })
    ).error.code,
    -32602,
  );
  assert.equal(sent.length, 5);

  // Ending event monitoring does not invalidate a separately authorized reminder.
  await rpc("events/unsubscribe", refreshed);
  assert.equal((await access()).subscribed, false);
  assert.equal(
    (await notify({ route: qq.delivery_route, text: "later" })).isError,
    false,
  );
  assert.equal(sent.at(-1).channel, "qq");
  assert.equal(sent.length, 6);

  // An invalid dual grant must never silently switch a reminder to the other DM.
  await save("qq.auth.json", { fixture: "different-owner" });
  const changed = await access();
  assert.equal(changed.notifications, "off");
  assert.equal(changed.defaultChannel, "off");
  assert.deepEqual(changed.notificationChannels, []);
  for (const fields of [
    { route: qq.delivery_route },
    { route: wx.delivery_route },
    { channel: "qq" },
    {},
  ])
    assert.equal(
      (await notify({ ...fields, text: "blocked-change" })).isError,
      true,
    );
  await restart.close();
  await save("qq.auth.json", { fixture: "one" });
  cfg.dot.push = "off";
  await save("config.json", cfg);
  const disabled = await start("qq", service("qq"));
  await wait(() => disabled.status() === "listening");
  assert.equal((await access()).notifications, "off");
  for (const fields of [
    { route: wx.delivery_route },
    { channel: "weixin" },
    { channel: "qq" },
    {},
  ])
    assert.equal((await notify({ ...fields, text: "disabled" })).isError, true);
  assert.equal(sent.length, 6);
});
function memoryStore() {
  return {
    data: {},
    async update(p) {
      Object.assign(this.data, typeof p === "function" ? p(this.data) : p);
    },
  };
}

test("engine switches are brief and unavailable Dot messages never fall through to Codex", async () => {
  const sent = [],
    events = [],
    local = [];
  let status = "subscribed";
  let activity,
    warms = 0;
  const bridge = new Bridge({
    service: { owner: "owner", send: async (text) => sent.push(text) },
    store: memoryStore(),
    codex: { run: async (_, body) => local.push(body) },
    dot: {
      status: () => status,
      activity: async () => activity,
      warm: () => {
        warms++;
      },
      send: async (text) => events.push(text),
    },
  });
  let id = 0;
  const send = async (text) => {
    await bridge.accept({ sender: "owner", id: String(++id), text });
    await bridge.active;
    return sent.at(-1);
  };
  assert.equal(await send("/engine dot"), "已切换到 Dot。");
  assert.equal(warms, 1);
  assert.match(await send("/status"), /已订阅/);
  activity = "unavailable";
  assert.match(await send("/status"), /暂时无法获取 Dot 进度/);
  activity = "waiting";
  assert.match(await send("/status"), /正在等 Dot 回复/);
  assert.match(await send("/config"), /身份提示词不转发/);
  assert.equal(await send("/engine codex"), "已切换到 Codex。");
  activity = "slow";
  assert.match(await send("/status"), /已等待超过 2 分钟/);
  activity = undefined;
  status = "error";
  assert.match(await send("/engine dot"), /离线/);
  assert.equal(warms, 1);
  assert.match(await send("private"), /离线/);
  status = "starting";
  assert.match(await send("private"), /正在连接/);
  status = "listening";
  assert.match(await send("private"), /尚未订阅/);
  status = "filtered";
  assert.match(await send("private"), /另一个私聊/);
  status = "subscribed";
  await send("connected");
  assert.deepEqual(events, ["connected"]);
  assert.deepEqual(local, []);
  assert.equal(await send("/engine default"), "已切换到 Codex。");
  bridge.dot = undefined;
  assert.match(await send("/engine dot"), /未授权/);
  assert.equal(bridge.engine, "codex");
});

test("one-off /dot runs during a local turn without taking it over", async () => {
  const turn = Promise.withResolvers();
  const replies = [],
    events = [],
    local = [];
  const bridge = new Bridge({
    service: {
      owner: "owner",
      send: async (text, context) => replies.push([text, context]),
    },
    store: memoryStore(),
    codex: {
      async run(_, text) {
        local.push(text);
        return turn.promise;
      },
    },
    dot: { send: async (...args) => events.push(args) },
  });
  const send = (id, text) =>
    bridge.accept({ sender: "owner", id, reply: id, text });
  await send("first", "long task");
  const active = bridge.active;
  try {
    await send("remote", "/dot question");
    await send("remote", "/dot question");
    assert.deepEqual(events, [["question", "remote"]]);
    assert.deepEqual(replies, []);
    assert.equal(bridge.engine, "codex");
    assert.equal(bridge.active, active);
    await send("second", "another local task");
    assert.deepEqual(local, ["long task"]);
    assert.equal(replies[0][1], "second");
    assert.match(replies[0][0], /\/stop/);
  } finally {
    turn.resolve("local result");
    await active;
  }
  assert.deepEqual(replies[1], ["local result", "first"]);
});

test("an unconfirmed Dot relay leaves the QQ reply slot available and never replays", async () => {
  const sent = [],
    events = [];
  const bridge = new Bridge({
    service: {
      owner: "owner",
      send: async (_, context) => sent.push(context),
    },
    store: memoryStore(),
    dot: {
      async send(_, context) {
        events.push(context);
        if (context === "uncertain")
          throw Object.assign(Error("relay timeout"), {
            code: "DOT_RELAY_UNCONFIRMED",
          });
        throw Error("not subscribed");
      },
    },
  });
  const send = (id) =>
    bridge.accept({ sender: "owner", id, reply: id, text: "/dot check" });
  await send("uncertain");
  await send("uncertain");
  await send("rejected");
  assert.deepEqual(events, ["uncertain", "rejected"]);
  assert.deepEqual(sent, ["rejected"]);
});

test("Dot outage never routes private Dot messages to Codex or exposes local preferences", async () => {
  const sent = [],
    local = [],
    events = [];
  const bridge = new Bridge({
    service: { owner: "owner", send: async (text) => sent.push(text) },
    store: memoryStore(),
    codex: {
      run: async (_, body) => {
        local.push(body);
        return "done";
      },
    },
    dot: {
      send: async (...args) => {
        events.push(args);
        throw Error("internal secret");
      },
    },
    prompt: "local only",
    permission: "workspace-write",
  });
  let id = 0;
  const send = async (text) => {
    await bridge.accept({
      sender: "owner",
      id: String(++id),
      text,
      reply: String(id),
    });
    await bridge.active;
  };
  await send("/dot remote");
  await send("/engine dot");
  await send("/new");
  await send("/file private.txt");
  await send("second");
  await send("/engine codex");
  await send("local");
  assert.deepEqual(local, ["local"]);
  assert.deepEqual(events, [
    ["remote", "1"],
    ["second", "5"],
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /local only|internal secret/);
});
