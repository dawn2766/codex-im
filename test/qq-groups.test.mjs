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
  recentGroups,
  createGroupRouter,
} from "../plugins/codex-im/src/qq-groups.mjs";

const group = {
  id: "g1",
  alias: "测试群",
};
const second = { id: "g2", alias: "Office", notify: false };
const qq = {
  appId: "app",
  owner: "owner",
  groupReplies: true,
  groups: [group, second],
};
const message = (id, text = "hi", sender = "m1", group = "g1") => ({
  id,
  reply: id,
  text,
  sender,
  group,
});

test("QQ notification addresses keep unique aliases while retiring notification switches and enrollments", () => {
  assert.deepEqual(groupList(), []);
  assert.deepEqual(
    groupList([{ id: "x" }, { ...group, members: ["y"], notify: true }]),
    [{ id: "x", alias: "" }, group],
  );
  for (const invalid of [
    null,
    "g1",
    [group, group],
    [group, { ...second, alias: group.alias }],
    [second, { ...group, alias: "office" }],
    [{ ...group, id: ".." }],
    [{ ...group, id: "g1/path" }],
    [{ ...group, alias: "<alias>" }],
    [{ ...group, notify: "true" }],
    [{ ...group, alias: "a".repeat(33) }],
    [{ ...group, permission: "danger-full-access" }],
  ])
    assert.throws(() => groupList(invalid));
});

test("QQ SDK accepts fresh human group mentions only, never pairs a group member or mixes in owner DMs", async () => {
  const data = {
    id: "received",
    content: " /status",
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
  const replyUntil = Date.parse(data.timestamp) + 55 * 60_000;
  assert.deepEqual(received, [
    { ...message("received", data.content), replyUntil },
    {
      id: "received",
      reply: "received",
      text: data.content,
      sender: "owner",
      receivedAt: Date.parse(data.timestamp),
      replyUntil,
    },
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
  await service.replyGroup(
    message("mid", "ok", "newSender", "newGroup"),
    "reply",
  );
  await service.sendGroup("测试群", "hello");
  await service.sendGroup("测试群", "done", "m2");
  const base = "https://api.bot.qq.com/v2/groups/";
  assert.deepEqual(sent, [
    {
      url: base + "newGroup/messages",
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
    ["", "hi"],
    [{ groupOpenid: "g1", alias: "测试群" }, "hi"],
    [{ groupOpenid: "../g1" }, "hi"],
    [undefined, "hi"],
    ["测试群", "hi", 'm3" />'],
    ["测试群", "hi", "x".repeat(65)],
    ["测试群", "hi", null],
    ["测试群", "hi", "*"],
    ["测试群", "x".repeat(1801)],
  ])
    await assert.rejects(service.sendGroup(...args));
  await assert.rejects(
    service.replyGroup({ ...message("1"), reply: "" }, "text"),
  );
  await assert.rejects(service.replyGroup(message("2", "hey", "*"), "text"));
  await assert.rejects(
    service.replyGroup(message("3", "hey", "new", "../"), "text"),
  );
  await assert.rejects(
    service.replyGroup({ ...message("4"), reply: "wrong" }, "text"),
  );
  assert.equal(sent.length, 4);
});

test("direct group posts need no recent event, registration, reply switch or legacy opt-in", async () => {
  const { service, sent } = provider({
    ...qq,
    groupReplies: false,
    groups: [],
  });
  await service.sendGroup({ groupOpenid: "new_Group-1" }, "done");
  assert.deepEqual(sent, [
    {
      url: "https://api.bot.qq.com/v2/groups/new_Group-1/messages",
      body: { msg_type: 0, content: "done" },
    },
  ]);
  const legacy = provider({
    ...qq,
    groups: [second, { id: "Office", alias: "" }],
  });
  await legacy.service.sendGroup("Office", "alias");
  await legacy.service.sendGroup({ groupOpenid: "Office" }, "id");
  await assert.rejects(legacy.service.sendGroup("", "wrong"));
  assert.deepEqual(
    legacy.sent.map((m) => m.url.split("/").at(-2)),
    ["g2", "Office"],
  );
});

test("MCP lists aliases, requires an unambiguous group target and never retries uncertain delivery", async (t) => {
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
  assert.deepEqual(readiness.qqNotificationGroups, ["测试群", "Office"]);
  assert.doesNotMatch(JSON.stringify(readiness), /"g1"|"m1"|"g2"/);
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
  assert.match(
    (await invoke({ alias: "unknown" })).result.content[0].text,
    /别名/,
  );
  for (const invalid of [
    {},
    { alias: "测试群", groupOpenid: "g1" },
    { groupOpenid: "a/b" },
    { alias: "测试群", member: "*" },
    { groupOpenid: "g1", member: 'm1" />' },
  ])
    assert.equal((await invoke(invalid)).error.code, -32602);
  assert.equal(posted, 0);
  const ambiguous = await invoke({ alias: "测试群", member: "newMember" });
  assert.ok(ambiguous.result.isError);
  assert.doesNotMatch(JSON.stringify(ambiguous), /private|fixture|unit/);
  assert.equal(posted, 1);
  const direct = await invoke({ groupOpenid: "other", member: "user" });
  assert.ok(direct.result.isError);
  assert.equal(posted, 2);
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
    },
    service,
    store,
    signal: stop.signal,
    verifyConfig,
    factory: async (opts) => {
      starts.push(opts);
      return {
        async run(id, text, remember, signal, options, files) {
          calls.push({ id, text });
          if (!id) remember("session" + calls.length);
          return run ? run(signal, options, files) : "answer";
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

test("group files are loaded only once in the approved turn and cleaned even on failure", async (t) => {
  const files = [{ name: "record.txt", kind: "document", text: "marker" }];
  let loads = 0,
    cleaned = 0,
    valid = true;
  const loadAttachments = async () => {
    loads++;
    return { files, cleanup: async () => cleaned++ };
  };
  const { router, calls, sent, store } = harness(t, {
    verifyConfig: async () => valid,
    run(signal, options, data) {
      assert.equal(data, files);
      if (loads === 2) throw Error("private error");
      return "完成分析";
    },
  });
  const push = async (id, text, extra = {}) => {
    await router.accept({ ...message(id, text), loadAttachments, ...extra });
    await router.pending;
  };
  await push("photo", "");
  await push("photo", "");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.content, "完成分析");
  await push("conflict", "10分钟后整理周报");
  await push("reminder", "10分钟后提醒我开会");
  await push("reset", "/new");
  assert.equal(loads, 1);
  assert.equal(store.data.groupJobs, undefined);
  await push("failed", "读取");
  assert.match(sent.at(-1).body.content, /未能完成/);
  await push("revoke", "检查", {
    loadAttachments: () => {
      valid = false;
      return loadAttachments();
    },
  });
  assert.equal(sent.length, 5);
  assert.equal(calls.length, 2);
  assert.equal(loads, 3);
  assert.equal(cleaned, loads);
  assert.doesNotMatch(
    JSON.stringify([store.data, sent]),
    /marker|record.txt|private error/,
  );
});

test("group notice bypasses jobs and quoted commands only reach the model as reference", async (t) => {
  let tools;
  const { router, calls, sent, store } = harness(t, {
    run(_signal, options) {
      tools = options;
      return "已阅读";
    },
  });
  await router.accept({ ...message("notice", ""), notice: "请发送文字" });
  await router.pending;
  assert.equal(sent.at(-1).body.content, "请发送文字");
  await router.accept({
    ...message("quote", "解释一下"),
    quote: "1小时后提醒我开会",
  });
  await router.pending;
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /解释一下.*仅供参考.*提醒我/s);
  assert.equal(tools.referenceOnly, true);
  assert.doesNotMatch(JSON.stringify(store.data), /提醒我|开会/);
});

test("QQ group replies can be disabled independently of explicit proactive posts", async (t) => {
  const settings = { ...qq, groupReplies: false };
  const off = harness(t, { settings });
  await off.dispatch("question", "hello", "anyMember", "anyGroup");
  await off.dispatch("status", "/status");
  assert.deepEqual(off.sent, []);
  assert.deepEqual(off.calls, []);
  assert.deepEqual(Object.keys(off.store.data), ["thread", "seen"]);
  const { service, sent } = provider(settings);
  await assert.rejects(service.replyGroup(message("mid"), "reply"));
  await service.sendGroup("测试群", "hello", "newMember");
  assert.equal(sent.length, 1);
  assert.equal(
    sent[0].body.markdown.content,
    '<qqbot-at-user id="newMember" /> hello',
  );
  assert.equal(sent[0].body.msg_id, undefined);
});

test("QQ mentions need no enrollment and store only the latest member per group for 24 hours", async (t) => {
  const { dispatch, sent, store, calls } = harness(t, {
    settings: { ...qq, groups: [] },
  });
  const before = Date.now();
  await dispatch("question", "private-question", "first", "other");
  await dispatch("next", "/status", "nextMember", "other");
  await dispatch("replay", "/help", "another", "anotherGroup");
  await dispatch("replay", "/help", "another", "anotherGroup");
  assert.equal(sent.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, "private-question");
  const recent = store.data.recentGroups;
  assert.deepEqual(
    recent.map(({ id, member }) => [id, member]),
    [
      ["anotherGroup", "another"],
      ["other", "nextMember"],
    ],
  );
  for (const row of recent) {
    assert.deepEqual(Object.keys(row).sort(), ["at", "id", "member"]);
    assert.ok(row.at >= before && row.at <= Date.now());
  }
  assert.doesNotMatch(
    JSON.stringify(store.data),
    /private-question|answer|first|\/status|\/help/,
  );
  const old = process.env.CODEX_IM_HOME;
  const home = await mkdtemp(join(tmpdir(), "codex-im-qq-fixture-"));
  process.env.CODEX_IM_HOME = home;
  t.after(async () => {
    if (old === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = old;
    await unlink(join(home, "qq.state.json"));
    await rmdir(home);
  });
  const hour = 3600000;
  const yesterday = {
    id: "prior",
    member: "member",
    at: Date.now() - 23 * hour,
  };
  await save("qq.state.json", {
    ...store.data,
    identity: "qq:app:owner",
    recentGroups: [
      ...recent,
      yesterday,
      { id: "stale", member: "m", at: Date.now() - 24 * hour },
      { id: "future", member: "m", at: Date.now() + hour },
      { id: "bad", member: "*", at: Date.now() },
      { id: "bad", member: "m", at: "today" },
    ],
  });
  assert.deepEqual(await recentGroups(qq), [...recent, yesterday]);
  assert.deepEqual(await recentGroups({ ...qq, owner: "replacement" }), []);
  assert.deepEqual(await recentGroups({ ...qq, appId: "replacement" }), []);
  assert.deepEqual(await recentGroups({ ...qq, owner: "" }), []);
});

test("QQ recent groups stay bounded to 32, refreshing moves a group to the front", async (t) => {
  const { dispatch, store } = harness(t);
  for (let i = 0; i < 32; i++)
    await dispatch("m" + i, "/status", "member", "g" + i);
  await dispatch("refresh", "/help", "newMember", "g0");
  await dispatch("next", "/status", "member", "g32");
  const rows = store.data.recentGroups;
  assert.equal(rows.length, 32);
  assert.equal(new Set(rows.map((r) => r.id)).size, 32);
  assert.equal(rows[0].id, "g32");
  assert.equal(rows[1].id, "g0");
  assert.equal(rows[1].member, "newMember");
  assert.equal(rows.at(-1).id, "g2");
  assert.ok(!rows.some((r) => r.id === "g1"));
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
  await dispatch("next", "/more");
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
  const lru = harness(t, { run: () => long });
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
    const { router, calls, sent, store } = harness(t, {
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
      await router.accept(message("overflow", "hello", "lastMember"));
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
    assert.equal(store.data.recentGroups[0].member, "lastMember");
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
  const { dispatch, forgotten } = harness(t);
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
