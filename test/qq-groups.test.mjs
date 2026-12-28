import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { dispatchEvent } from "@tencent-connect/qqbot-nodejs/protocol";
import { save } from "../plugins/codex-im/src/config.mjs";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import { notifyGroup, status } from "../plugins/codex-im/src/services.mjs";
import { pairQQ, qqChannel } from "../plugins/codex-im/src/qq.mjs";
import {
  groupList,
  groupCandidates,
  createGroupRouter,
} from "../plugins/codex-im/src/qq-groups.mjs";

const group = {
  id: "g1",
  members: ["m1", "m2"],
  alias: "测试群",
  notify: true,
};
const second = { id: "g2", members: ["m1"], alias: "NoPush" };
const qq = { appId: "app", owner: "owner", groups: [group, second] };
const message = (id, text = "hi", sender = "m1", group = "g1") => ({
  id,
  reply: id,
  text,
  sender,
  group,
});

test("QQ groups default off and require unique, bounded, explicit local grants", () => {
  assert.deepEqual(groupList(), []);
  assert.deepEqual(groupList([{ id: "x", members: ["y"] }]), [
    { id: "x", members: ["y"], alias: "", notify: false },
  ]);
  for (const invalid of [
    null,
    "g1",
    [group, group],
    [group, { ...second, alias: group.alias }],
    [{ ...group, id: ".." }],
    [{ ...group, id: "g1/path" }],
    [{ ...group, alias: "" }],
    [{ ...group, alias: "<alias>" }],
    [{ ...group, notify: "true" }],
    [{ ...group, members: [] }],
    [{ ...group, members: ["*"] }],
    [{ ...group, members: ["m1", "m1"] }],
    [{ ...group, members: ['m1" />'] }],
    [{ ...group, members: Array.from({ length: 33 }, (_, i) => "m" + i) }],
    Array.from({ length: 17 }, (_, i) => ({ id: "g" + i, members: ["m"] })),
    [{ ...group, permission: "danger-full-access" }],
  ])
    assert.throws(() => groupList(invalid));
});

test("QQ SDK accepts fresh human group mentions only, never pairs a group member or mixes in owner DMs", async () => {
  const data = {
    id: "received",
    content: " /id 1234",
    group_openid: "g1",
    timestamp: new Date().toISOString(),
    author: { member_openid: "m1" },
  };
  const incoming = (kind, payload = data) =>
    dispatchEvent(kind, payload, "app").msg;
  const at = incoming("GROUP_AT_MESSAGE_CREATE");
  let onMessage;
  const service = qqChannel(qq, {
    secret: "test",
    factory: (opts) => ({
      on(k, fn) {
        if (k === "message") onMessage = fn;
      },
      async start() {
        assert.equal(opts.intents, 1 << 25);
        for (const m of [
          at,
          incoming("GROUP_MESSAGE_CREATE"),
          { ...at, groupOpenid: "" },
          { ...at, senderIsBot: true },
          { ...at, msgType: 104 },
          { ...at, timestamp: "2020-01-01" },
          incoming("C2C_MESSAGE_CREATE", {
            ...data,
            author: { user_openid: "m1" },
          }),
          incoming("C2C_MESSAGE_CREATE", {
            ...data,
            author: { user_openid: "owner" },
          }),
        ])
          await onMessage({}, m);
      },
      stop() {},
    }),
  });
  const received = [];
  await service.listen((m) => received.push(m), new AbortController().signal);
  assert.deepEqual(received, [
    message("received", data.content),
    { id: "received", reply: "received", text: data.content, sender: "owner" },
  ]);
  let phrase;
  await assert.rejects(
    pairQQ("app", "test", {
      print: (s) => {
        phrase = s.slice(s.indexOf("bind "));
      },
      gatewayFn: async (_a, _s, accept) => accept(message("binding", phrase)),
    }),
    /private message/,
  );
});

function provider(settings = qq) {
  const sent = [];
  const service = qqChannel(settings, {
    secret: "fixture",
    fetcher: async (url, opts) => {
      if (url === "https://api.bot.qq.com/app/getAppAccessToken")
        return Response.json({ access_token: "mock", expires_in: 7200 });
      sent.push({ url, body: JSON.parse(opts.body) });
      return Response.json({ id: "accepted" });
    },
  });
  return { service, sent };
}

test("QQ reply anchor, explicit proactive alias and single-member Markdown @ use distinct payloads", async () => {
  const { service, sent } = provider();
  await service.replyGroup(message("mid", "ok", "m1", "g2"), "reply");
  await service.sendGroup("测试群", "hello");
  await service.sendGroup("测试群", "done", "m2");
  const base = "https://api.bot.qq.com/v2/groups/";
  assert.deepEqual(sent, [
    {
      url: base + "g2/messages",
      body: { msg_type: 0, content: "reply", msg_id: "mid", msg_seq: 1 },
    },
    { url: base + "g1/messages", body: { msg_type: 0, content: "hello" } },
    {
      url: base + "g1/messages",
      body: {
        msg_type: 2,
        markdown: { content: '<qqbot-at-user id="m2" /> done' },
      },
    },
  ]);
  await service.sendGroup(
    "测试群",
    '<qqbot-at-everyone /> <@123> @everyone <QQBOT-at-user id="m1" />',
  );
  assert.doesNotMatch(sent[3].body.content, /<|@everyone/i);
  for (const args of [
    ["g1", "hi"],
    ["NoPush", "hi"],
    ["测试群", "hi", "m3"],
    ["测试群", "hi", null],
    ["测试群", "hi", "*"],
    ["测试群", "x".repeat(1801)],
  ])
    await assert.rejects(service.sendGroup(...args));
  await assert.rejects(
    service.replyGroup({ ...message("1"), reply: "" }, "text"),
  );
  await assert.rejects(
    service.replyGroup(message("2", "hey", "intruder"), "text"),
  );
  assert.equal(sent.length, 4);
});

test("MCP only lists enabled aliases, never resolves raw group IDs, and does not retry ambiguous delivery", async (t) => {
  const old = process.env.CODEX_IM_HOME;
  const home = await mkdtemp(join(tmpdir(), "codex-im-group-tool-"));
  process.env.CODEX_IM_HOME = home;
  t.after(async () => {
    if (old === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = old;
    await unlink(join(home, "config.json"));
    await rmdir(home);
  });
  await save("config.json", { workspace: home, qq });
  const readiness = await status();
  assert.deepEqual(readiness.qqNotificationGroups, ["测试群"]);
  assert.doesNotMatch(JSON.stringify(readiness), /"g1"|"m1"|"NoPush"/);
  let posted = 0;
  const api = {
    notifyGroup: (alias, text, member) =>
      notifyGroup(alias, text, member, {
        serviceFactory: async (name, cfg) => {
          assert.equal(name, "qq");
          return qqChannel(cfg.qq, {
            secret: "fixture",
            fetcher: async (url) => {
              if (url.endsWith("getAppAccessToken"))
                return Response.json({
                  access_token: "unit",
                  expires_in: 7200,
                });
              posted++;
              return Response.json({
                err_code: 40034005,
                id: "invalid",
                message: "private",
              });
            },
          });
        },
      }),
  };
  const invoke = (args) =>
    handle(
      {
        id: 1,
        method: "tools/call",
        params: { name: "notify_group", arguments: { text: "done", ...args } },
      },
      api,
    );
  assert.ok((await invoke({ alias: "测试群", recipient: "owner" })).error);
  assert.ok((await invoke({ alias: "g1" })).result.isError);
  assert.ok((await invoke({ alias: "NoPush" })).result.isError);
  assert.ok((await invoke({ alias: "测试群", member: "m3" })).result.isError);
  assert.equal(posted, 0);
  const ambiguous = await invoke({ alias: "测试群", member: "m1" });
  assert.ok(ambiguous.result.isError);
  assert.doesNotMatch(JSON.stringify(ambiguous), /private|fixture|unit/);
  assert.equal(posted, 1);
});

function harness(
  t,
  { run, verifyConfig = async () => true, settings = qq } = {},
) {
  const { service, sent } = provider(settings);
  const calls = [],
    forgotten = [],
    starts = [];
  const stop = new AbortController();
  const store = {
    data: { thread: "owner-thread", seen: ["owner-receipt"] },
    async update(patch) {
      Object.assign(this.data, patch(this.data));
    },
  };
  const router = createGroupRouter({
    cfg: {
      qq: {
        ...settings,
        permission: "danger-full-access",
        prompt: "private identity",
        model: "example",
        effort: "high",
      },
      workspace: process.cwd(),
      filesEnabled: true,
    },
    service,
    store,
    signal: stop.signal,
    verifyConfig,
    factory: async (opts) => {
      starts.push(opts);
      return {
        async run(id, text, remember, signal) {
          calls.push({ id, text });
          if (!id) remember("session" + calls.length);
          return run ? run(signal) : "answer";
        },
        async forget(id) {
          forgotten.push(id);
        },
        close() {},
      };
    },
  });
  t.after(async () => {
    stop.abort();
    await router.close();
  });
  const dispatch = async (...args) => {
    await router.accept(message(...args));
    await router.pending;
  };
  return { router, dispatch, calls, forgotten, starts, store, sent, stop };
}

test("QQ discovery is local only, expires from settings and is scoped to bot and owner", async (t) => {
  const { dispatch, sent, store, calls } = harness(t);
  await dispatch("foreign", "hello", "intruder");
  await dispatch("elsewhere", "hello", "owner", "other");
  assert.deepEqual(Object.keys(store.data), ["thread", "seen"]);
  await dispatch("request", "/id 0031", "intruder", "other");
  assert.equal(sent.length, 0);
  assert.equal(calls.length, 0);
  const old = process.env.CODEX_IM_HOME;
  const home = await mkdtemp(join(tmpdir(), "codex-im-qq-fixture-"));
  process.env.CODEX_IM_HOME = home;
  t.after(async () => {
    if (old === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = old;
    await unlink(join(home, "qq.state.json"));
    await rmdir(home);
  });
  store.data.groupCandidates.push({
    id: "stale",
    member: "x",
    code: "",
    at: Date.now() - 1801000,
  });
  await save("qq.state.json", { ...store.data, identity: "qq:app:owner" });
  assert.deepEqual(await groupCandidates(qq), [
    { id: "other", member: "intruder", code: "0031" },
  ]);
  assert.deepEqual(await groupCandidates({ ...qq, owner: "replacement" }), []);
});

test("QQ commands strip only this bot's leading SDK mention", async (t) => {
  const { dispatch, sent, store, calls } = harness(t);
  const incoming = dispatchEvent(
    "GROUP_AT_MESSAGE_CREATE",
    {
      id: "request",
      content: "  <@!app>  /id 0071 ",
      group_openid: "g1",
      timestamp: new Date().toISOString(),
      author: { member_openid: "m2" },
    },
    qq.appId,
  ).msg;
  await dispatch(
    incoming.messageId,
    incoming.content,
    incoming.senderId,
    incoming.groupOpenid,
  );
  assert.equal(store.data.groupCandidates[0].code, "0071");
  assert.equal(store.data.groupCandidates[0].member, "m2");
  assert.equal(sent.length, 0);
  await dispatch("status", "<@app>/status");
  assert.match(sent[0].body.content, /新对话/);
  await dispatch("ask", "<@!app> 请解释 <@other> 的提问");
  await dispatch("mention", "<@other> /new");
  await dispatch("reset", "<@!app> /new");
  assert.deepEqual(
    calls.map((c) => c.text),
    ["请解释 <@other> 的提问", "<@other> /new"],
  );
  assert.match(sent.at(-1).body.content, /新对话/);
});

test("QQ /more follows the member and group, clears on reset, follow-up, and eviction", async (t) => {
  const long = "长".repeat(1790) + "private-marker";
  let answer = long;
  const { dispatch, sent, store } = harness(t, { run: () => answer });
  await dispatch("query", "问");
  assert.match(sent.at(-1).body.content, /\/more/);
  assert.doesNotMatch(sent.at(-1).body.content, /private-marker/);
  await dispatch("wrong-member", "/more", "m2");
  assert.match(sent.at(-1).body.content, /没有待续/);
  await dispatch("wrong-group", "/more", "m1", "g2");
  assert.match(sent.at(-1).body.content, /没有待续/);
  await dispatch("status", "/status");
  await dispatch("next", "<@app> /more");
  assert.match(sent.at(-1).body.content, /private-marker/);
  const count = sent.length;
  await dispatch("next", "/more");
  assert.equal(sent.length, count);
  await dispatch("last", "/more");
  assert.match(sent.at(-1).body.content, /没有待续/);
  await dispatch("query2");
  await dispatch("clear", "/new");
  await dispatch("reset", "/more");
  assert.match(sent.at(-1).body.content, /没有待续/);
  await dispatch("query3");
  answer = "short";
  await dispatch("follow-up");
  await dispatch("cleared", "/more");
  assert.match(sent.at(-1).body.content, /没有待续/);
  assert.doesNotMatch(JSON.stringify(store.data), /private-marker/);
  const members = Array.from({ length: 17 }, (_, i) => "m" + i);
  const lru = harness(t, {
    settings: { ...qq, groups: [{ ...group, members }] },
    run: () => long,
  });
  for (const member of members) await lru.dispatch(member, "问", member);
  await lru.dispatch("evicted", "/more", members[0]);
  assert.match(lru.sent.at(-1).body.content, /没有待续/);
  await lru.dispatch("retained", "/more", members[1]);
  assert.match(lru.sent.at(-1).body.content, /private-marker/);
});

test(
  "slow QQ group inference cannot block help, status or overload responses",
  { timeout: 5000 },
  async (t) => {
    const started = Promise.withResolvers();
    const unblock = Promise.withResolvers();
    const { router, calls, sent } = harness(t, {
      run: () => {
        started.resolve();
        return unblock.promise;
      },
    });
    try {
      await router.accept(message("first"));
      await started.promise;
      for (let i = 0; i < 7; i++) await router.accept(message("queued" + i));
      await router.accept(message("other", "/status", "m2"));
      await router.accept(message("other", "/status", "m2"));
      await router.accept(message("help", "/help"));
      await router.accept(message("overflow"));
      // The fake provider and control handlers use only promises. Yield once
      // without waiting for the blocked model queue.
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(
        sent.map((s) => s.body.msg_id),
        ["other", "help", "overflow"],
      );
      assert.match(sent[0].body.content, /新对话/);
      assert.match(sent[1].body.content, /\/more/);
      assert.match(sent[2].body.content, /稍后/);
      assert.equal(calls.length, 1);
    } finally {
      unblock.resolve("短回答");
    }
    await router.pending;
    assert.equal(calls.length, 8);
  },
);

test("QQ conversations separate sender + group, deduplicate independently and cannot access owner controls", async (t) => {
  const { dispatch, sent, calls, starts, forgotten, store } = harness(t);
  await dispatch("1");
  await dispatch("1", "duplicate");
  await dispatch("1", "other member", "m2");
  await dispatch("1", "other group", "m1", "g2");
  await dispatch("2", "next");
  for (const command of [
    "/file secret",
    "/permission full",
    "/new x",
    "/status",
    "/help",
    "/new",
  ])
    await dispatch(command, command);
  await dispatch("3", "after reset");
  await dispatch("4", "still going", "m2");
  assert.deepEqual(
    calls.map((c) => c.id),
    [undefined, undefined, undefined, "session1", undefined, "session2"],
  );
  assert.deepEqual(forgotten, ["session1"]);
  assert.equal(starts.length, 1);
  assert.notEqual(starts[0].workspace, process.cwd());
  assert.deepEqual(await readdir(starts[0].workspace), []);
  assert.equal(starts[0].permission, undefined);
  assert.equal(starts[0].prompt, undefined);
  assert.equal(starts[0].model, "example");
  assert.equal(starts[0].effort, "high");
  assert.equal(store.data.thread, "owner-thread");
  assert.deepEqual(store.data.seen, ["owner-receipt"]);
  assert.doesNotMatch(JSON.stringify(store.data), /session|other member/);
  assert.ok(
    sent.every(({ url, body }) => url.includes("/groups/") && body.msg_id),
  );
  assert.doesNotMatch(
    JSON.stringify(sent),
    /private identity|danger-full-access|owner-thread/,
  );
});

test("QQ isolated thread count stays bounded and evicts the least recently used first", async (t) => {
  const members = Array.from({ length: 17 }, (_, i) => "m" + i);
  const { dispatch, forgotten } = harness(t, {
    settings: { ...qq, groups: [{ ...group, members }] },
  });
  for (let i = 0; i < 16; i++) await dispatch(String(i), "hi", members[i]);
  await dispatch("recent", "hi", members[0]);
  await dispatch("new", "hi", members[16]);
  assert.deepEqual(forgotten, ["session2"]);
});

test("QQ isolation failure, revoked permissions and cancellation never fall back to owner delivery", async (t) => {
  const failed = harness(t, {
    run: () => {
      throw Object.assign(Error("private"), { code: "EISOLATION" });
    },
  });
  await failed.dispatch("1");
  assert.match(failed.sent[0].body.content, /隔离/);
  assert.doesNotMatch(failed.sent[0].body.content, /private/);
  let current = true;
  const revoked = harness(t, {
    run: () => {
      current = false;
      return "sensitive";
    },
    verifyConfig: async () => current,
  });
  await revoked.dispatch("2");
  await revoked.dispatch("3");
  assert.equal(revoked.sent.length, 0);
  assert.equal(revoked.calls.length, 1);
  const cancelled = harness(t, {
    run: () => {
      cancelled.stop.abort();
      return "cancelled";
    },
  });
  await cancelled.dispatch("4");
  assert.equal(cancelled.sent.length, 0);
});
