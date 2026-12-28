import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createGroupJobs } from "../plugins/codex-im/src/group-jobs.mjs";

const member = { group: "g1", sender: "m1" };
const minute = 60000;
function setup(t) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: new Date(2026, 0, 8, 17, 59, 50).getTime(),
  });
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await setImmediate();
  };
  let tail = Promise.resolve();
  const store = {
    data: { groupSeen: ["receipt"] },
    update(fn) {
      const op = tail.then(() =>
        Object.assign(this.data, structuredClone(fn(this.data))),
      );
      tail = op.catch(() => {});
      return op;
    },
  };
  const sent = [];
  function open(options = {}) {
    const jobs = createGroupJobs({
      store,
      permission: "workspace-write",
      workspace: "groups",
      verifyConfig: async () => true,
      execute: async (job) => sent.push(job),
      ...options,
    });
    jobs.start();
    t.after(() => jobs.close());
    return jobs;
  }
  return { tick, store, sent, open };
}

test("only the creator in the original group can list and cancel a task", async (t) => {
  const { open, store } = setup(t);
  const { command } = open();
  assert.equal(await command(member, "明天出门时提醒我"), undefined);
  assert.equal(await command(member, "/new"), undefined);
  assert.equal(
    await command({ sender: "m1" }, "/schedule 10m work"),
    undefined,
  );
  const msg = await command(member, "/schedule 10m 具体任务");
  const id = msg.match(/\d{6}/)[0];
  assert.match(await command(member, "/jobs"), /具体任务/);
  for (const other of [
    { group: "g1", sender: "m2" },
    { group: "g2", sender: "m1" },
  ]) {
    assert.doesNotMatch(await command(other, "/jobs"), /具体任务/);
    assert.match(await command(other, "/cancel " + id), /未找到/);
  }
  assert.equal(store.data.groupJobs[0].at, Date.now() + 10 * minute);
  assert.match(await command(member, "/cancel " + id), /已取消/);
  assert.deepEqual(store.data, { groupSeen: ["receipt"], groupJobs: [] });
});

test("countdown, local time, daily task and plain reminders are distinct", async (t) => {
  const { open, tick, sent, store } = setup(t);
  const jobs = open();
  jobs.start();
  for (const input of [
    "/schedule 18:00 生成报告",
    "/remind 10s 喝水",
    "10 分钟后提醒我休息",
    "/schedule daily 09:00 工作计划",
  ])
    assert.match(await jobs.command(member, input), /已添加/);
  await tick(9999);
  assert.equal(sent.length, 0);
  await tick(1);
  await tick(1);
  assert.deepEqual(
    sent.map((j) => [j.kind, j.text]),
    [
      ["task", "生成报告"],
      ["remind", "喝水"],
    ],
  );
  for (const j of sent) {
    assert.equal(j.group, member.group);
    assert.equal(j.sender, member.sender);
    assert.equal(j.permission, "workspace-write");
    assert.equal(j.workspace, "groups");
  }
  await tick(store.data.groupJobs[0].at - Date.now());
  await tick(1);
  assert.equal(sent.at(-1).text, "休息");
  assert.equal(sent.at(-1).kind, "remind");
  const daily = new Date(2026, 0, 9, 9).getTime();
  assert.equal(store.data.groupJobs[0].at, daily);
  await tick(daily - Date.now());
  await tick(1);
  assert.equal(sent.at(-1).text, "工作计划");
  assert.equal(store.data.groupJobs[0].at, new Date(2026, 0, 10, 9).getTime());
});

test("overdue offline work is skipped, future requests survive restart, stale scopes are purged", async (t) => {
  const { open, tick, sent, store } = setup(t);
  const jobs = open();
  await jobs.command(member, "/schedule daily 18:00 每天");
  await jobs.command(member, "/schedule 5s 过期");
  await jobs.command(member, "/schedule 1m 恢复");
  await jobs.close();
  await tick(30000);
  const resumed = open();
  await tick(1);
  assert.equal(sent.length, 0);
  assert.equal(store.data.groupJobs.length, 2);
  await tick(30000);
  assert.deepEqual(
    sent.map((j) => j.text),
    ["恢复"],
  );
  await resumed.close();
  const changed = open({ permission: "danger-full-access" });
  await tick(1);
  assert.deepEqual(store.data.groupJobs, []);
  await changed.command(member, "/remind 1m 机密");
  await changed.close();
  open({ workspace: "other", permission: "danger-full-access" });
  await tick(minute);
  assert.deepEqual(store.data.groupJobs, []);
  assert.equal(sent.length, 1);
});

test("claim before execution, serialize concurrent jobs, and abort without replay", async (t) => {
  const { open, store, tick, sent } = setup(t);
  const ac = new AbortController();
  const wait = Promise.withResolvers();
  const jobs = open({
    signal: ac.signal,
    execute: async (job) => {
      sent.push([job.text, store.data.groupJobs.some((j) => j.id === job.id)]);
      await wait.promise;
    },
  });
  await Promise.all(
    ["A", "B"].map((s) => jobs.command(member, "/schedule 1s " + s)),
  );
  await tick(1000);
  await tick(100);
  const first = sent.slice();
  wait.resolve();
  await setImmediate();
  await tick(1);
  assert.deepEqual(first, [["A", false]]);
  assert.deepEqual(sent, [
    ["A", false],
    ["B", false],
  ]);
  await jobs.command(member, "/remind 1s C");
  ac.abort();
  await tick(2000);
  open();
  await tick(1000);
  assert.equal(sent.length, 2);
});

test("no dispatch on configuration mismatch or abort during verification", async (t) => {
  const { open, tick, sent, store } = setup(t);
  const ac = new AbortController();
  let checks = 0;
  const jobs = open({
    signal: ac.signal,
    verifyConfig: async () => {
      if (++checks === 1) return false;
      ac.abort();
      return true;
    },
  });
  await jobs.command(member, "/schedule 1s 第一个");
  await jobs.command(member, "/schedule 2s 第二个");
  await tick(1000);
  await tick(1000);
  assert.equal(checks, 2);
  assert.deepEqual(store.data.groupJobs, []);
  assert.deepEqual(sent, []);
});

test("an uncertain delivery is never replayed, even with duplicate persisted rows", async (t) => {
  const { open, store, tick, sent } = setup(t);
  t.mock.method(console, "error", () => {});
  const jobs = open();
  await jobs.command(member, "/schedule 10s 生成报告");
  await jobs.close();
  const [one] = store.data.groupJobs;
  store.data.groupJobs.push({ ...one }, null, { ...one, id: "bad" });
  const resumed = open({
    execute: async (job) => {
      sent.push(job);
      throw Error("delivery unknown");
    },
  });
  await tick(1);
  assert.deepEqual(store.data.groupJobs, [one]);
  await tick(10000);
  await resumed.close();
  open();
  await tick(minute);
  assert.deepEqual(sent, [one]);
  assert.deepEqual(store.data.groupJobs, []);
});

test("a failed durable claim cannot dispatch or create a hot retry loop", async (t) => {
  const { open, store, tick, sent } = setup(t);
  t.mock.method(console, "error", () => {});
  await open().command(member, "/remind 10s 检查记录");
  const update = t.mock.method(store, "update", async () => {
    throw Error("storage unavailable");
  });
  await tick(10000);
  await tick(5000);
  assert.equal(update.mock.callCount(), 1);
  assert.deepEqual(sent, []);
  assert.equal(store.data.groupJobs.length, 1);
  update.mock.restore();
  await tick(minute);
  assert.equal(sent.length, 1);
});

test("reject malformed or excessive requests and cap concurrent additions", async (t) => {
  const { open, store } = setup(t);
  const { command } = open();
  for (const input of [
    "/schedule",
    "/schedule 25:01 X",
    "/remind 0s X",
    "/schedule 1m",
    "/schedule daily 1m X",
    "/remind 30m " + "😀".repeat(501),
    "/cancel all",
  ])
    assert.doesNotMatch(await command(member, input), /已添加|已取消/);
  assert.equal(store.data.groupJobs, undefined);
  const replies = await Promise.all(
    Array.from({ length: 5 }, () => command(member, "/remind 10m 休息")),
  );
  assert.equal(replies.filter((s) => s.includes("上限")).length, 1);
  assert.equal(store.data.groupJobs.length, 4);
});
