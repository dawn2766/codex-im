import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { ApiError } from "../plugins/codex-im/src/net.mjs";
import { imTools } from "../plugins/codex-im/src/im-tools.mjs";
import {
  assertReplyWindow,
  createJobs,
  isJobCommand,
  scheduledPrompt,
} from "../plugins/codex-im/src/jobs.mjs";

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
    const jobs = createJobs({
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
    assert.match(await jobs.command(member, input), /^好，/);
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
    assert.doesNotMatch(await command(member, input), /^好，|已取消/);
  assert.equal(store.data.groupJobs, undefined);
  const replies = await Promise.all(
    Array.from({ length: 5 }, () => command(member, "/remind 10m 休息")),
  );
  assert.equal(replies.filter((s) => s.includes("上限")).length, 1);
  assert.equal(store.data.groupJobs.length, 4);
});

const dm = { sender: "alice+wx@im:personal" };
const task = { action: "create", kind: "task", when: "1m", text: "整理日报" };

test("stopping a turn before the queued state update prevents the write", async (t) => {
  const { open, store } = setup(t);
  const jobs = open({ privateChat: true });
  const turn = new AbortController();
  const writing = jobs.tool(dm, task, turn.signal);
  turn.abort();
  assert.doesNotMatch(await writing, /^好，/);
  assert.equal(store.data.privateJobs, undefined);
  assert.match(await jobs.tool(dm, task), /^好，/);
  assert.equal(store.data.privateJobs.length, 1);
});

test("a model can correct invalid job arguments before the first dispatch only", async (t) => {
  const { open, store } = setup(t);
  const jobs = open();
  const schedule = t.mock.fn((args) => jobs.tool(member, args));
  const tools = imTools({ schedule }, { group: true, interactive: true });
  const call = (args) => tools.call({ tool: "im_schedule", arguments: args });
  assert.match(await call({ ...task, when: "bad" }), /时间无效/);
  assert.match(await call({ ...task, sender: "another" }), /参数不匹配/);
  assert.equal(schedule.mock.callCount(), 0);
  const [saved, parallel, skipped] = await Promise.all([
    call(task),
    call(Object.fromEntries(Object.entries(task).reverse())),
    call({ ...task, when: "2m" }),
  ]);
  assert.match(saved, /^好，1 分钟后/);
  assert.equal(parallel, saved);
  assert.match(skipped, /未执行/);
  assert.equal(await tools.receipt, saved + "\n" + skipped);
  assert.equal(await call({ ...task, when: "3m" }), skipped);
  assert.equal(await call(task), saved);
  assert.equal(schedule.mock.callCount(), 1);
  assert.equal(store.data.groupJobs.length, 1);
});

test("an unconfirmed schedule stays locked even when the model corrects its input", async (t) => {
  const schedule = t.mock.fn(async () => {
    throw Error("unknown");
  });
  const tools = imTools({ schedule }, { interactive: true });
  const call = (args) => tools.call({ tool: "im_schedule", arguments: args });
  const unknown = await call(task);
  assert.match(unknown, /未确认/);
  assert.equal(await call(task), unknown);
  const second = await call({ ...task, when: "2m" });
  assert.match(second, /未执行/);
  assert.equal(await tools.receipt, unknown + "\n" + second);
  assert.equal(schedule.mock.callCount(), 1);
});

test("private and group schedulers share a store without sharing access or delivery", async (t) => {
  const { open, store, tick, sent } = setup(t);
  store.data.identity = "weixin:bot:" + dm.sender;
  const direct = open({ privateChat: true });
  const group = open();
  assert.equal(await direct.command(member, "/remind 5s 错误"), undefined);
  assert.equal(await group.command(dm, "/remind 5s 错误"), undefined);
  const receipt = await direct.tool(dm, task);
  assert.match(receipt, /^好，1 分钟后执行任务「整理日报」。$/);
  const [{ id }] = store.data.privateJobs;
  const foreign = { sender: "another" };
  assert.doesNotMatch(
    await direct.tool(foreign, { action: "list" }),
    /整理日报/,
  );
  assert.match(
    await direct.tool(foreign, { action: "update", id, text: "更换" }),
    /未找到/,
  );
  assert.match(await direct.command(foreign, "/cancel " + id), /未找到/);
  assert.match(await group.tool(member, { action: "cancel", id }), /未找到/);
  await group.command(member, "/remind 2m 集合");
  assert.doesNotMatch(await direct.command(dm, "/jobs"), /集合/);
  assert.doesNotMatch(await group.command(member, "/jobs"), /整理日报/);
  await tick(minute);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sender, dm.sender);
  assert.equal(sent[0].group, undefined);
  assert.equal(sent[0].text, "整理日报");
  assert.equal(store.data.groupJobs.length, 1);
  await tick(minute);
  assert.equal(sent[1].group, member.group);
  assert.equal(sent[1].text, "集合");
  assert.deepEqual(store.data.privateJobs, []);
});

test("private jobs respect live permission changes, re-pairing and in-flight checks", async (t) => {
  const { open, store, tick, sent } = setup(t);
  store.data.identity = "first-account";
  let mode = "read-only";
  const jobs = open({
    privateChat: true,
    permission: () => mode,
    verifyConfig: async () => {
      mode = "danger-full-access";
      return true;
    },
  });
  await jobs.tool(dm, task);
  assert.equal(store.data.privateJobs[0].permission, mode);
  await tick(minute);
  assert.deepEqual(sent, []);
  await jobs.tool(dm, task);
  mode = "workspace-write";
  await jobs.prune();
  assert.deepEqual(store.data.privateJobs, []);
  await jobs.tool(dm, task);
  await jobs.close();
  store.data.identity = "second-account";
  const rebound = open({ privateChat: true });
  assert.doesNotMatch(await rebound.command(dm, "/jobs"), /整理日报/);
  await tick(minute);
  assert.deepEqual(store.data.privateJobs, []);
  assert.deepEqual(sent, []);
});

test("weekly weekday, date, tomorrow and /edit use local calendar time", async (t) => {
  const { open, store, tick, sent } = setup(t);
  const { tool, command } = open();
  assert.match(
    await command(member, "/schedule weekly 1 09:15 周报"),
    /每周一 09:15.*周报/,
  );
  const [{ id, at }] = store.data.groupJobs;
  assert.equal(at, new Date(2026, 0, 12, 9, 15).getTime());
  const update = { action: "update", id };
  assert.match(
    await tool(member, { ...update, text: "修改周报" }),
    /改好了，每周一 09:15执行任务「修改周报」/,
  );
  assert.equal(store.data.groupJobs[0].at, at);
  assert.equal(store.data.groupJobs[0].weekday, 1);
  assert.match(
    await tool(member, { ...update, kind: "remind" }),
    /改好了，每周一 09:15提醒你修改周报/,
  );
  await tick(at - Date.now());
  await tick(1);
  assert.equal(sent[0].kind, "remind");
  assert.equal(sent[0].text, "修改周报");
  assert.equal(
    store.data.groupJobs[0].at,
    new Date(2026, 0, 19, 9, 15).getTime(),
  );
  assert.match(
    await command(member, "/edit " + id + " tomorrow 08:00"),
    /改好了，明天 08:00提醒你修改周报/,
  );
  assert.equal(store.data.groupJobs[0].weekday, undefined);
  assert.equal(store.data.groupJobs[0].daily, "");
  assert.match(
    await command(member, "/edit " + id + " 2026-02-28 08:01 交报告"),
    /2月28日 08:01.*交报告/,
  );
  assert.equal(
    store.data.groupJobs[0].at,
    new Date(2026, 1, 28, 8, 1).getTime(),
  );
  assert.match(
    await tool(member, { ...update, when: "weekly 7 17:30" }),
    /每周日 17:30/,
  );
  assert.match(
    await command(member, "/edit " + id + " daily 08:30"),
    /每天 08:30/,
  );
  assert.match(
    await tool(member, { action: "cancel", id }),
    /已取消提醒.*交报告/,
  );
  assert.deepEqual(store.data.groupJobs, []);
});

test("explicit Chinese reminders accept small numbers but leave conversational dates for the model", async (t) => {
  const { open, store } = setup(t);
  const { command } = open();
  for (const [input, minutes] of [
    ["一分钟后提醒我喝水", 1],
    ["两小时后提醒我 休息", 120],
    ["十五分钟后提醒我：开会", 15],
    ["二十三分钟后提醒我出门", 23],
  ]) {
    assert.equal(isJobCommand(input), true);
    assert.match(
      await command(member, input),
      /^好，\d+ (分钟|小时)后提醒你.+。$/,
    );
    assert.equal(store.data.groupJobs.at(-1).at, Date.now() + minutes * minute);
  }
  for (const text of [
    "明早九点提醒我",
    "我想十分钟后提醒我",
    "/edited",
    "/jobs-all",
  ]) {
    assert.equal(isJobCommand(text), false);
    assert.equal(await command(member, text), undefined);
  }
  assert.ok(isJobCommand("/edit 123456 5m"));
});

test("invalid model arguments cannot change ownership, timing or permissions", async (t) => {
  const { open, store } = setup(t);
  const { tool } = open();
  await tool(member, task);
  const original = structuredClone(store.data);
  const id = store.data.groupJobs[0].id;
  for (const args of [
    null,
    {},
    { action: "create", when: "1m", text: "test" },
    { ...task, text: "" },
    { ...task, kind: "shell" },
    { ...task, sender: "another" },
    { action: "update", id },
    { action: "update", id, permission: "danger-full-access" },
    { action: "update", id, group: "other" },
    { action: "update", id: String(id).slice(0, 5), text: "X" },
    { action: "cancel", id: Number(id) },
    { action: "cancel" },
    { action: "cancel", id, when: "1s" },
    ...[
      "2025-01-01 00:00",
      "2026-02-29 18:00",
      "2026-13-01 09:00",
      "tomorrow 24:00",
      "weekly 0 15:00",
      "weekly 8 08:00",
      "daily 9",
      "0s",
      "-5m",
    ].map((when) => ({ action: "update", id, when })),
  ]) {
    const result = await tool(member, args);
    assert.ok(result.length > 0 && result.length < 1800);
    assert.doesNotMatch(result, /^好，|改好了|已取消/);
  }
  assert.deepEqual(store.data, original);
});

test("permission lookup does not consume a relative countdown or roll an absolute clock to tomorrow", async (t) => {
  const { open, store } = setup(t);
  const { command } = open({
    async allowsPush() {
      t.mock.timers.tick(11000);
      return undefined;
    },
  });
  assert.match(await command(member, "/schedule 18:00 work"), /时间已过/);
  assert.match(await command(member, "/schedule 1s work"), /^好，1 秒后/);
  assert.equal(store.data.groupJobs.length, 1);
  assert.equal(store.data.groupJobs[0].at, Date.now() + 1000);
});

test("a clock boundary at validation cannot move an absolute request to tomorrow", async (t) => {
  const { open, store } = setup(t);
  let advance = false;
  const jobs = open({
    permission() {
      if (advance) {
        advance = false;
        t.mock.timers.tick(1);
      }
      return "workspace-write";
    },
  });
  t.mock.timers.tick(9999);
  advance = true;
  assert.match(await jobs.command(member, "/remind 18:00 集合"), /时间已过/);
  assert.equal(store.data.groupJobs, undefined);
});

test("a tool acknowledges durable storage only after commit and never on failure", async (t) => {
  const { open, store } = setup(t);
  const { tool } = open({ privateChat: true });
  const save = store.update.bind(store);
  const gate = Promise.withResolvers();
  store.update = async (patch) => {
    await gate.promise;
    await save(patch);
  };
  let reply;
  const create = tool(dm, task).then((value) => {
    reply = value;
  });
  await setImmediate();
  assert.equal(reply, undefined);
  gate.resolve();
  await create;
  assert.match(reply, /1 分钟后执行任务/);
  store.update = async (patch) => {
    patch(store.data);
    throw Error("storage unavailable");
  };
  const id = store.data.privateJobs[0].id;
  assert.match(
    await tool(dm, { action: "update", id, text: "不应写入" }),
    /无法确认/,
  );
  assert.equal(store.data.privateJobs[0].text, task.text);
  assert.match(await tool(dm, { action: "cancel", id }), /无法确认/);
  assert.equal(store.data.privateJobs.length, 1);
});

test("a full private job list fits one message and includes every ID", async (t) => {
  const { open, store } = setup(t);
  const { tool } = open({ privateChat: true });
  for (let i = 0; i < 16; i++) {
    const reply = await tool(dm, {
      ...task,
      text: "😀".repeat(500),
      when: "weekly 1 09:00",
    });
    assert.match(reply, /^好，每周一 09:00执行任务/);
    assert.ok(reply.length <= 1800);
  }
  assert.match(await tool(dm, task), /上限/);
  const list = await tool(dm, { action: "list" });
  assert.ok(list.length <= 1800);
  for (const { id } of store.data.privateJobs) assert.ok(list.includes(id));
});

test("a rejected group delivery leaves an ephemeral, sender-only hint without job or provider data", async (t) => {
  const { open, tick, store } = setup(t);
  t.mock.method(console, "error", () => {});
  const jobs = open({
    execute: async () => {
      throw new ApiError("QQ", 400, 40034105);
    },
  });
  const receipt = await jobs.command(member, "一分钟后提醒我喝水");
  assert.equal(receipt, "好，1 分钟后提醒你喝水。");
  const [{ id }] = store.data.groupJobs;
  await tick(minute);
  const check = await jobs.command(member, "/jobs");
  assert.ok(check.includes(id));
  assert.match(check, /群主.*主动在群聊内发言/);
  assert.doesNotMatch(check, /喝水|40034105/);
  assert.equal(store.data.groupJobs.length, 0);
  for (const user of [
    { ...member, sender: "another" },
    { ...member, group: "other" },
  ])
    assert.doesNotMatch(await jobs.command(user, "/jobs"), /异常/);
  await tick(24 * 60 * minute);
  assert.doesNotMatch(await jobs.command(member, "/jobs"), /异常/);
});

test("Chinese fixed-count requests create one isolated task and label each run", async (t) => {
  const { open, tick, store, sent } = setup(t);
  const jobs = open({ allowsPush: async () => false });
  const request = {
    ...member,
    id: "series-request",
    reply: "series-request",
    replyUntil: Date.now() + 55 * minute,
  };
  const text = "每过1分钟讲一个地狱笑话，连续讲3个。🐸";
  assert.equal(isJobCommand(text), true);
  assert.equal(
    await jobs.command(request, text),
    "好，每隔 1 分钟给你讲一个地狱笑话，共 3 次。",
  );
  const [{ id, at, replyId, replyUntil }] = store.data.groupJobs;
  assert.equal(at, Date.now() + minute);
  assert.equal(replyId, request.id);
  assert.equal(replyUntil, request.replyUntil + 5 * minute);
  const [{ intervalMs, remaining, total }] = store.data.groupJobs;
  assert.deepEqual([intervalMs, remaining, total], [minute, 3, 3]);
  assert.ok((await jobs.command(member, "/jobs")).includes(id));
  await tick(minute);
  assert.deepEqual(
    [sent[0].runIndex, sent[0].total, sent[0].replySeq],
    [1, 3, 2],
  );
  assert.equal(sent[0].text, "讲一个地狱笑话");
  assert.match(scheduledPrompt(sent[0]), /^讲一个地狱笑话.*第 1 次，共 3 次/s);
  assert.equal(store.data.groupJobs[0].remaining, 2);
  assert.equal(store.data.groupJobs[0].replySeq, 3);
  await tick(minute);
  assert.deepEqual([sent[1].runIndex, sent[1].replySeq], [2, 3]);
  await tick(minute);
  assert.deepEqual([sent[2].runIndex, sent[2].replySeq], [3, 4]);
  assert.match(scheduledPrompt(sent[2]), /^讲一个地狱笑话.*第 3 次，共 3 次/s);
  assert.deepEqual(store.data.groupJobs, []);
});

test("fixed-count slash schedules can be edited, listed and cancelled without catch-up", async (t) => {
  const { open, store, tick, sent } = setup(t);
  let jobs = open();
  const receipt = await jobs.command(
    member,
    "/schedule every 10s 3 Write a short update",
  );
  const id = receipt.match(/\d{6}/)[0];
  assert.match(await jobs.command(member, "/jobs"), /每隔 10 秒.*剩余 3\/3/);
  assert.match(
    await jobs.command(
      member,
      "/edit " + id + " every 20s 2 Write a fresh update",
    ),
    /每隔 20 秒.*共 2 次/,
  );
  assert.deepEqual(
    [
      store.data.groupJobs[0].intervalMs,
      store.data.groupJobs[0].remaining,
      store.data.groupJobs[0].total,
    ],
    [20000, 2, 2],
  );
  assert.match(
    await jobs.command(member, "/edit " + id + " every 5s 2 too soon"),
    /时间无效/,
  );
  const baseline = Date.now();
  await jobs.close();
  await tick(25000);
  jobs = open();
  await tick(1);
  assert.equal(sent.length, 0);
  assert.equal(store.data.groupJobs[0].remaining, 1);
  assert.equal(store.data.groupJobs[0].at, baseline + 40000);
  await tick(baseline + 40000 - Date.now());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].runIndex, 2);
  assert.deepEqual(store.data.groupJobs, []);
  const again = await jobs.command(member, "/remind every 1m 3 drink water");
  const secondId = again.match(/\d{6}/)[0];
  assert.match(await jobs.command(member, "/cancel " + secondId), /已取消提醒/);
  assert.deepEqual(store.data.groupJobs, []);
});

test("QQ series with a short reply window use successive reply numbers and reject late delivery", async (t) => {
  const { open, tick, store, sent } = setup(t);
  const jobs = open({ allowsPush: async () => false });
  const request = {
    ...member,
    id: "short-series",
    reply: "short-series",
    replyUntil: Date.now() + 54 * minute,
  };
  assert.match(
    await jobs.command(request, "/remind every 1m 3 stand up"),
    /每隔 1 分钟.*共 3 次/,
  );
  const [{ replyId }] = store.data.groupJobs;
  assert.equal(replyId, request.id);
  await tick(minute);
  await tick(minute);
  await tick(minute);
  assert.deepEqual(
    sent.map((job) => job.replySeq),
    [2, 3, 4],
  );
  assert.throws(
    () => assertReplyWindow({ replyId: "expired", replyUntil: Date.now() }),
    /reply window has expired/i,
  );
});

test("Chinese series identify task or reminder, tolerate native QQ faces and leave ordinary chat alone", async (t) => {
  const { open, store } = setup(t);
  const jobs = open();
  for (const text of [
    "每分钟提醒我喝水，共3次",
    "每隔一分钟讲一个笑话，连续三次",
    "每过1分钟讲一个地狱笑话，连续讲3个。[<face,id=42/>]",
    '每过1分钟讲一个地狱笑话，连续讲3个。<faceType=1,faceId="42",ext="abc=">',
  ])
    assert.match(await jobs.command(member, text), /^好，/);
  assert.deepEqual(
    store.data.groupJobs.map((j) => [j.kind, j.text, j.intervalMs, j.total]),
    [
      ["remind", "喝水", minute, 3],
      ["task", "讲一个笑话", minute, 3],
      ["task", "讲一个地狱笑话", minute, 3],
      ["task", "讲一个地狱笑话", minute, 3],
    ],
  );
  for (const text of [
    "怎么设置每分钟提醒我喝水，共3次",
    "每分钟提醒我喝水，共3次好吗？",
    "每隔一分钟讲一个笑话，不要连续讲三次",
    "每分钟跑一圈，连续三次",
    "每过1分钟讲一个笑话，连续讲3个。<@OTHER>",
    "每分钟提醒一次",
  ])
    assert.equal(isJobCommand(text), false, text);
});

test("QQ leaves five minutes to generate and reserves only unused reply numbers", async (t) => {
  const { open, tick, sent, store } = setup(t);
  const jobs = open({ allowsPush: async () => false });
  const m = {
    ...member,
    id: "request",
    reply: "request",
    replyUntil: Date.now() + 55 * minute,
  };
  for (const request of [
    "/schedule every 10s 4 news",
    "/remind every 19m 3 water",
    "/schedule every 3301s 1 update",
  ])
    assert.match(await jobs.command(m, request), /没设上/);
  assert.match(
    await jobs.command({ ...m, replyBudget: 2 }, "/schedule every 1m 3 report"),
    /没设上/,
  );
  assert.match(await jobs.command(m, "/schedule every 55m 1 report"), /^好，/);
  assert.equal(store.data.groupJobs[0].replyUntil, Date.now() + 60 * minute);
  for (let i = 0; i < 55; i++) await tick(minute);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].replySeq, 2);
  await tick(5 * minute - 1);
  assert.doesNotThrow(() => assertReplyWindow(sent[0]));
  await tick(1);
  assert.throws(() => assertReplyWindow(sent[0]), /expired/);
});

test("a slow model turn skips obsolete slots, preserves the last run and never stores results", async (t) => {
  const { open, tick, store, sent } = setup(t);
  const wait = Promise.withResolvers();
  const jobs = open({
    async execute(job) {
      sent.push(job);
      if (job.runIndex === 1) await wait.promise;
      return "private model output";
    },
  });
  await jobs.command(
    {
      ...member,
      id: "task",
      reply: "task",
      replyUntil: Date.now() + 55 * minute,
    },
    "/schedule every 10s 3 generate a joke",
  );
  await tick(10000);
  try {
    assert.equal(store.data.groupJobs[0].remaining, 2);
    await tick(25000);
    assert.equal(sent.length, 1);
  } finally {
    wait.resolve();
    await setImmediate();
  }
  await tick(1);
  assert.deepEqual(
    sent.map((j) => [j.runIndex, j.replySeq]),
    [
      [1, 2],
      [3, 4],
    ],
  );
  assert.equal(store.data.groupJobs.length, 0);
  assert.doesNotMatch(JSON.stringify(store.data), /private model output/);
});

test("bad intervals, overflow dates and inconsistent saved series are rejected", async (t) => {
  const { open, store, tick, sent } = setup(t);
  const jobs = open();
  for (const when of [
    "every 1m 0",
    "every 9s 1",
    "every 10s 33",
    "every 1m -3",
    "every 1m 3.5",
    "every 8640000000000s 1",
    "every 3000000000000s 3",
  ])
    assert.match(await jobs.tool(member, { ...task, when }), /时间无效/);
  await jobs.command(
    {
      ...member,
      id: "request",
      reply: "request",
      replyUntil: Date.now() + 55 * minute,
    },
    "/schedule every 1m 3 report",
  );
  await jobs.close();
  const [good] = store.data.groupJobs;
  store.data.groupJobs = [
    { total: 4 },
    { total: 0 },
    { remaining: 4 },
    { intervalMs: 3000 },
    { intervalMs: undefined },
    { remaining: 0 },
    { remaining: 2.5 },
    { daily: "08:00" },
    { replySeq: 3 },
    { replyId: undefined },
    { replySeq: undefined },
    { replyUntil: good.at },
    { replyUntil: undefined },
  ].map((change, i) => ({ ...good, ...change, id: String(123450 + i) }));
  open();
  await tick(1);
  assert.deepEqual(store.data.groupJobs, []);
  assert.deepEqual(sent, []);
});

test("a full WeChat series list with long text fits one message and edits can switch recurrence", async (t) => {
  const { open, store } = setup(t);
  store.data.identity = "weixin:test:" + dm.sender;
  const jobs = open({ privateChat: true });
  for (let i = 0; i < 16; i++)
    assert.match(
      await jobs.tool(dm, {
        ...task,
        when: "every 99999999999s 32",
        text: "😀".repeat(500),
      }),
      /^好，/,
    );
  const list = await jobs.command(dm, "/jobs");
  assert.ok(list.length <= 1800);
  for (const { id } of store.data.privateJobs) assert.ok(list.includes(id));
  const [{ id }] = store.data.privateJobs;
  await jobs.command(dm, "/edit " + id + " daily 08:00 revised");
  const edited = store.data.privateJobs.find((j) => j.id === id);
  assert.equal(edited.daily, "08:00");
  assert.equal(edited.text, "revised");
  for (const key of [
    "intervalMs",
    "remaining",
    "total",
    "replyId",
    "replySeq",
    "replyUntil",
  ])
    assert.equal(Object.hasOwn(edited, key), false);
});
