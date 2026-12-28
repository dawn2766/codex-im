import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { isGroupJobCommand } from "../plugins/codex-im/src/group-jobs.mjs";
import { createGroupRouter } from "../plugins/codex-im/src/qq-groups.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";

// Exercise the real QQ payload builder with an in-memory transport and clock.
function fixture(t, { confirm = true } = {}) {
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
  const router = createGroupRouter({
    cfg: { qq, workspace: process.cwd() },
    signal: stop.signal,
    verifyConfig: async () => true,
    service,
    store,
    factory: async (options) => {
      models.push(options);
      return {
        async run(id, text, remember) {
          turns.push({ id, text });
          if (!id) remember("thread-" + turns.length);
          return "完成 " + text;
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
    await router.accept({ id, reply: id, text, group, sender: "member" });
    await router.pending;
  }
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await setImmediate();
    await router.pending;
    await setImmediate();
  }
  return { qq, receive, tick, push, posts, models, turns, forgotten, store };
}

test("job commands match complete words and explicit Chinese reminders", () => {
  for (const text of [
    "/schedule",
    "/remind 10s 休息",
    "/jobs",
    "/cancel 123456",
    "10分钟后提醒我喝水",
  ])
    assert.equal(isGroupJobCommand(text), true);
  for (const text of [
    "/scheduler",
    "/jobs-old",
    "/cancelled",
    "讨论10分钟后提醒我",
    "/new",
  ])
    assert.equal(isGroupJobCommand(text), false);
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
  assert.match(posts[2].body.content, /已添加任务/);
  assert.equal(models[0].groupPermission, "workspace-write");
  assert.equal(store.data.groupJobs[0].permission, "workspace-write");
  assert.equal(push.mock.callCount(), 0);
  await tick(10000);
  assert.equal(push.mock.callCount(), 1);
  assert.deepEqual(posts[3], {
    path: "/v2/groups/source/messages",
    body: { msg_type: 0, content: "完成 生成报告" },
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
  assert.equal(push.mock.callCount(), 2);
  assert.deepEqual(posts.slice(2), [
    {
      path: "/v2/groups/source/messages",
      body: { msg_type: 0, content: "喝水" },
    },
    {
      path: "/v2/groups/another/messages",
      body: { msg_type: 0, content: "休息" },
    },
  ]);
});

test("an unconfirmed scheduled post gets no automatic retry or private fallback", async (t) => {
  t.mock.method(console, "error", () => {});
  const { receive, tick, push, posts, store } = fixture(t, { confirm: false });
  await receive("task", "/schedule 1s 生成计划");
  await tick(1000);
  await receive("task", "/schedule 1s 生成计划");
  await tick(60000);
  assert.deepEqual(store.data.groupJobs, []);
  assert.equal(push.mock.callCount(), 1);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].path, "/v2/groups/source/messages");
  assert.equal(posts[1].body.msg_id, undefined);
});
