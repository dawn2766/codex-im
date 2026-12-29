import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { isJobCommand } from "../plugins/codex-im/src/jobs.mjs";
import { createGroupRouter } from "../plugins/codex-im/src/qq-groups.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";

// Exercise the real QQ payload builder with an in-memory transport and clock.
function fixture(t, { confirm = true, call, allowed = true } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  const qq = {
    appId: "bot",
    owner: "private-owner",
    permission: "read-only",
    groupReplies: true,
    groupPermission: "workspace-write",
    groups: [{ id: "other", alias: "source" }],
  };
  const posts = [],
    models = [],
    turns = [],
    forgotten = [];
  const stop = new AbortController();
  const service = qqChannel(qq, {
    secret: "test",
    async fetcher(url, opts) {
      if (url.endsWith("/getAppAccessToken"))
        return Response.json({ access_token: "mock", expires_in: 7200 });
      if (opts.method === "GET" && url.endsWith("/bot_state"))
        return Response.json({ allow_proactive_msg: allowed });
      const body = JSON.parse(opts.body);
      posts.push({ path: new URL(url).pathname, body });
      return Response.json(confirm || body.msg_id ? { id: "accepted" } : {});
    },
  });
  const push = t.mock.method(service, "sendGroup");
  const store = {
    data: { thread: "private-thread" },
    async update(patch) {
      Object.assign(this.data, patch(this.data));
    },
  };
  const cfg = { qq, workspace: process.cwd() };
  const router = createGroupRouter({
    cfg,
    signal: stop.signal,
    verifyConfig: async () => true,
    service,
    store,
    factory: async (options) => {
      models.push(options);
      return {
        async run(id, text, remember, signal, tools) {
          turns.push({ id, text });
          if (!id) remember("thread-" + turns.length);
          return call ? call(tools, text) : "完成 " + text;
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
  async function receive(id, text, group = "source") {
    await router.accept({
      id,
      reply: id,
      text,
      group,
      sender: "member",
      replyUntil: Date.now() + 55 * 60000,
    });
    await router.pending;
  }
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await setImmediate();
    await router.pending;
    await setImmediate();
  }
  return {
    cfg,
    qq,
    receive,
    tick,
    push,
    posts,
    models,
    turns,
    forgotten,
    store,
  };
}

test("group identity is read at execution time for every group and scheduled task", async (t) => {
  const prompts = [];
  const { cfg, receive, tick, store, posts } = fixture(t, {
    call: (tools) => {
      prompts.push(tools.groupPrompt);
      assert.equal(tools.prompt, undefined);
      return "ok";
    },
  });
  cfg.qq.prompt = "owner only";
  cfg.weixin = { groupPrompt: "wechat identity" };
  cfg.qq.groupPrompt = "team identity";
  await receive("one", "question");
  await receive("two", "question", "another");
  await receive("status", "/status");
  assert.match(posts.at(-1).body.content, /身份提示词已设置/);
  await receive("attempt", "/prompt replace");
  await receive("job", "/schedule 10s 总结");
  cfg.qq.groupPrompt = "updated identity";
  await tick(10000);
  cfg.qq.groupPrompt = "";
  await receive("again", "follow-up");
  assert.deepEqual(prompts, [
    "team identity",
    "team identity",
    "updated identity",
    "",
  ]);
  assert.doesNotMatch(
    JSON.stringify([store.data, posts]),
    /owner only|team identity|updated identity/,
  );
});

test("job commands match complete words and explicit Chinese reminders", () => {
  for (const text of [
    "/schedule",
    "/remind 10s 休息",
    "/jobs",
    "/cancel 123456",
    "10分钟后提醒我喝水",
    "一分钟后提醒我喝水",
  ])
    assert.equal(isJobCommand(text), true);
  for (const text of [
    "/scheduler",
    "/jobs-old",
    "/cancelled",
    "讨论10分钟后提醒我",
    "/new",
  ])
    assert.equal(isJobCommand(text), false);
});

test("group tasks keep the local group permission, start fresh and post only to the source group", async (t) => {
  const { qq, receive, tick, push, posts, models, turns, forgotten, store } =
    fixture(t);
  await receive("permission", "/permission danger-full-access");
  assert.match(posts[0].body.content, /工作区读写.*本机设置/s);
  assert.equal(qq.permission, "read-only");
  assert.equal(qq.groupPermission, "workspace-write");
  await receive("prior", "对话");
  await receive("request", "/schedule 10s 生成报告");
  await receive("request", "/schedule 10s 生成报告");
  assert.deepEqual(
    posts.map(({ body }) => body.msg_id),
    ["permission", "prior", "request"],
  );
  assert.match(posts[2].body.content, /10 秒后执行任务「生成报告」/);
  assert.equal(models[0].groupPermission, "workspace-write");
  assert.equal(models[0].turnTimeoutMinutes, 60);
  assert.equal(store.data.groupJobs[0].permission, "workspace-write");
  assert.equal(push.mock.callCount(), 0);
  await tick(10000);
  assert.equal(push.mock.callCount(), 0);
  assert.deepEqual(posts[3], {
    path: "/v2/groups/source/messages",
    body: {
      msg_type: 0,
      content: "完成 生成报告",
      msg_id: "request",
      msg_seq: 2,
    },
  });
  assert.deepEqual(forgotten, ["thread-2"]);
  await receive("followup", "继续");
  assert.deepEqual(turns, [
    { id: undefined, text: "对话" },
    { id: undefined, text: "生成报告" },
    { id: "thread-1", text: "继续" },
  ]);
  assert.equal(store.data.thread, "private-thread");
  assert.deepEqual(store.data.groupJobs, []);
});

test("plain and Chinese reminders bypass the engine and keep separate targets", async (t) => {
  const { receive, tick, push, posts, models } = fixture(t);
  await receive("first", "/remind 10s 喝水");
  await receive("second", "20秒后提醒我休息", "another");
  await tick(10000);
  await tick(10000);
  assert.equal(models.length, 0);
  assert.equal(push.mock.callCount(), 0);
  assert.deepEqual(posts.slice(2), [
    {
      path: "/v2/groups/source/messages",
      body: { msg_type: 0, content: "喝水", msg_id: "first", msg_seq: 2 },
    },
    {
      path: "/v2/groups/another/messages",
      body: { msg_type: 0, content: "休息", msg_id: "second", msg_seq: 2 },
    },
  ]);
});

test("a scheduled turn leaves all 16 active group conversations intact", async (t) => {
  const { receive, tick, turns, forgotten } = fixture(t);
  for (let i = 0; i < 16; i++)
    await receive("message-" + i, "开始讨论", "room-" + i);
  await receive("job", "/schedule 10s 出一份周报", "room-0");
  await tick(10000);
  assert.deepEqual(forgotten, ["thread-17"]);
  await receive("next", "继续讨论", "room-0");
  assert.equal(turns.at(-1).id, "thread-1");
});

test("three generated jokes reply to the same group request with push disabled", async (t) => {
  const { receive, tick, posts, push, store, turns, forgotten } = fixture(t, {
    allowed: false,
  });
  const original = "每过1分钟讲一个地狱笑话，连续讲3个。🐸";
  await receive("request", original);
  await receive("request", original);
  assert.equal(store.data.groupJobs.length, 1);
  assert.equal(turns.length, 0);
  assert.match(posts[0].body.content, /1 分钟.*3 次/);
  assert.doesNotMatch(posts[0].body.content, /编号|无效|过期/);
  for (const n of [1, 2, 3]) {
    await tick(60_000);
    assert.equal(turns[n - 1].id, undefined);
    assert.ok(turns[n - 1].text.startsWith("讲一个地狱笑话\n"));
    assert.ok(turns[n - 1].text.includes("第 " + n + " 次"));
  }
  assert.deepEqual(
    posts.map(({ body }) => [body.msg_id, body.msg_seq]),
    [1, 2, 3, 4].map((seq) => ["request", seq]),
  );
  assert.equal(forgotten.length, 3);
  assert.equal(push.mock.callCount(), 0);
  assert.deepEqual(store.data.groupJobs, []);
});

test("an expired result is not retried proactively after slow group generation", async (t) => {
  t.mock.method(console, "error", () => {});
  const { receive, tick, posts, push } = fixture(t, {
    call() {
      t.mock.timers.tick(6 * 60_000);
      return "late";
    },
  });
  await receive("request", "/schedule 55m 生成报告");
  await tick(55 * 60000);
  assert.equal(posts.length, 1);
  assert.equal(push.mock.callCount(), 0);
  await receive("list", "/jobs");
  assert.match(posts[1].body.content, /异常/);
});

test("group jobs expiring in the model queue skip generation and record the reason", async (t) => {
  t.mock.method(console, "error", () => {});
  const started = Promise.withResolvers();
  const busy = Promise.withResolvers();
  const { receive, tick, posts, turns } = fixture(t, {
    call() {
      started.resolve();
      return busy.promise;
    },
  });
  await receive("request", "/schedule 55m 生成报告");
  t.mock.timers.tick(54 * 60000);
  const question = receive("busy", "普通提问");
  await started.promise;
  t.mock.timers.tick(60000);
  await setImmediate();
  t.mock.timers.tick(6 * 60000);
  busy.resolve("回答");
  await question;
  await tick(1);
  assert.deepEqual(
    turns.map((turn) => turn.text),
    ["普通提问"],
  );
  await receive("list", "/jobs");
  assert.match(posts.at(-1).body.content, /超过 60 分钟回复时限/);
});

test("one-minute QQ reminder replies to its own request even with proactive messaging off", async (t) => {
  const { receive, tick, posts, push, store } = fixture(t, { allowed: false });
  await receive("request", "一分钟后提醒我喝水");
  assert.deepEqual(posts[0].body, {
    msg_type: 0,
    content: "好，1 分钟后提醒你喝水。",
    msg_id: "request",
    msg_seq: 1,
  });
  await receive("unrelated", "/status");
  assert.match(posts[1].body.content, /群主动通知已关闭/);
  await tick(59999);
  assert.equal(posts.length, 2);
  await tick(1);
  assert.deepEqual(posts[2], {
    path: "/v2/groups/source/messages",
    body: { msg_type: 0, content: "喝水", msg_id: "request", msg_seq: 2 },
  });
  assert.deepEqual(store.data.groupJobs, []);
  assert.equal(push.mock.callCount(), 0);
});

test("a known denial blocks only jobs requiring proactive QQ delivery, including edits", async (t) => {
  const { receive, posts, store } = fixture(t, { allowed: false });
  for (const [i, request] of [
    "/remind 56m 喝水",
    "/schedule 56m 计划",
    "/schedule every 1m 4 讲一个笑话",
    "/schedule every 20m 3 讲一个笑话",
    "/remind daily 08:00 起床",
  ].entries()) {
    await receive("blocked" + i, request);
    assert.match(posts.at(-1).body.content, /没设上.*请群主/);
    assert.equal(store.data.groupJobs, undefined);
  }
  await receive("short", "/remind 55m 出发");
  const [job] = store.data.groupJobs;
  await receive("edit", "/edit " + job.id + " 2h");
  assert.match(posts.at(-1).body.content, /没改成/);
  assert.equal(store.data.groupJobs[0].replyId, "short");
  await receive("edit-2", "/edit " + job.id + " 10m");
  assert.equal(store.data.groupJobs[0].replyId, "edit-2");
});

test("a reminder changed to a recurring one releases the original QQ reply ID", async (t) => {
  const { receive, store } = fixture(t);
  await receive("initial", "/remind 1m 休息");
  const [job] = store.data.groupJobs;
  await receive("edit", "/edit " + job.id + " daily 10:00");
  assert.equal(store.data.groupJobs[0].replyId, undefined);
  assert.equal(store.data.groupJobs[0].daily, "10:00");
});

test("an unconfirmed scheduled post gets no automatic retry or private fallback", async (t) => {
  t.mock.method(console, "error", () => {});
  const { receive, tick, push, posts, store } = fixture(t, { confirm: false });
  await receive("task", "/schedule 56m 生成计划");
  await tick(56 * 60000);
  await receive("task", "/schedule 56m 生成计划");
  await tick(60000);
  assert.deepEqual(store.data.groupJobs, []);
  assert.equal(push.mock.callCount(), 1);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].path, "/v2/groups/source/messages");
  assert.equal(posts[1].body.msg_id, undefined);
});

test("group tools use the current member and room and cannot schedule recursively", async (t) => {
  const calls = [];
  const { receive, tick, models, posts, store } = fixture(t, {
    async call(tools, text) {
      calls.push(tools);
      if (text === "报告") return "任务完成";
      if (text === "状态") return tools.imStatus();
      if (text === "查询") return tools.schedule({ action: "list" });
      return tools.schedule({
        action: "create",
        kind: "task",
        when: "3s",
        text: "报告",
      });
    },
  });
  await receive("tools", "/tools");
  assert.equal(models.length, 0);
  assert.match(posts[0].body.content, /im_status.*im_schedule.*group_files/s);
  assert.doesNotMatch(posts[0].body.content, /im_send_file|private|MCP/);
  await receive("status", "状态");
  assert.match(posts[1].body.content, /文本文件读写.*本机时间/s);
  await receive("one", "三秒后交报告");
  const task = store.data.groupJobs[0];
  assert.deepEqual([task.sender, task.group], ["member", "source"]);
  assert.equal(calls[1].sendFile, undefined);
  await receive("two", "查询", "different");
  assert.doesNotMatch(posts[3].body.content, new RegExp(task.id));
  await receive("three", "查询");
  assert.match(posts[4].body.content, new RegExp(task.id));
  await tick(3000);
  assert.equal(calls.at(-1).schedule, undefined);
  assert.equal(calls.at(-1).imStatus, undefined);
  assert.equal(posts.at(-1).body.content, "任务完成");
  assert.deepEqual(store.data.groupJobs, []);
});
