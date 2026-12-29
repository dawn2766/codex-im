import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { qqTyping } from "../plugins/codex-im/src/typing.mjs";

function setup(t, { channel = "qq", allowsPush, ...options } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await setImmediate();
  };
  const owner = channel === "weixin" ? "owner@im.wechat" : "owner";
  const identity = channel + ":test:" + owner;
  const sent = [],
    proactive = [],
    events = [],
    tasks = [],
    turns = [];
  const stop = new AbortController();
  const store = {
    data: { identity, thread: "original" },
    async update(patch) {
      const delta = typeof patch === "function" ? patch(this.data) : patch;
      Object.assign(this.data, structuredClone(delta));
    },
  };
  const bridge = new Bridge({
    store,
    workspace: process.cwd(),
    signal: stop.signal,
    verifyConfig: async () => true,
    service: {
      owner,
      identity,
      allowsPush,
      async send(text, context, signal, { proactive: push }) {
        signal.throwIfAborted();
        if (push) proactive.push({ text, context });
        else sent.push(text);
      },
    },
    dot: { send: async (text) => events.push(text) },
    codex: {
      async run(id, text, save, signal, opts) {
        turns.push({ id, text, opts });
        return "foreground";
      },
    },
    async runScheduled(job, opts, signal) {
      tasks.push({ job, opts, signal });
      return "scheduled";
    },
    ...options,
  });
  t.after(async () => {
    stop.abort();
    await bridge.jobs.close();
  });
  let seq = 0;
  const send = async (text, extra) => {
    const id = String(++seq);
    await bridge.accept({ sender: owner, text, id, reply: "r" + id, ...extra });
    return sent.at(-1);
  };
  return { bridge, store, send, sent, tick, proactive, events, turns, tasks };
}

test("switching from Dot to Codex manages timers only in this WeChat DM", async (t) => {
  const { send, sent, tick, proactive, events, tasks, turns } = setup(t, {
    channel: "weixin",
    engine: "dot",
  });
  await send("1秒后提醒我foreign", { sender: "other" });
  await send("1秒后提醒我group", { group: "group" });
  await send("1秒后提醒我休息");
  assert.deepEqual(events, ["1秒后提醒我休息"]);
  assert.equal(sent.length, 0);
  await send("/engine codex");
  const receipt = await send("1秒后提醒我喝水", { id: "one" });
  assert.match(receipt, /^好，/);
  await send("1秒后提醒我duplicate", { id: "one" });
  assert.equal(sent.length, 2);
  await send("把喝水改到2秒后");
  assert.match(await send("查看任务"), /喝水/);
  await send("1秒后整理周报");
  assert.match(await send("取消周报"), /已取消/);
  await tick(1000);
  assert.equal(proactive.length, 0);
  await send("/status", { reply: "latest" });
  await tick(1000);
  assert.deepEqual(proactive, [{ text: "喝水", context: "latest" }]);
  assert.equal(tasks.length + turns.length, 0);
  assert.equal(events.length, 1);
});

test("a DM only intercepts changes to matching scheduled tasks", async (t) => {
  const { bridge, store, send, turns } = setup(t);
  await send("每周五 17:00 整理周报");
  const messages = [
    "取消上一条操作",
    "取消编译",
    "把会议改到 16:00",
    "Cancel build",
  ];
  for (const message of messages) {
    await send(message);
    await bridge.active;
  }
  assert.deepEqual(
    turns.map((turn) => turn.text),
    messages,
  );
  assert.equal(store.data.privateJobs.length, 1);
  assert.match(await send("取消周报"), /已取消任务/);
  assert.equal(turns.length, messages.length);
  assert.equal(store.data.privateJobs.length, 0);
});

test("a scheduled QQ task uses its own engine, keeps the foreground turn and never borrows a reply ID", async (t) => {
  const foreground = Promise.withResolvers();
  const running = [];
  const { bridge, store, send, tick, proactive, sent } = setup(t, {
    permission: "workspace-write",
    prompt: "private identity",
    model: "fixture",
    effort: "high",
    codex: { run: () => foreground.promise },
    runScheduled: async (job, opts) => {
      running.push({ job, opts });
      return "🚀".repeat(1801);
    },
  });
  await send("foreground request");
  const active = bridge.active;
  try {
    await send("1秒后执行 scheduled work");
    await tick(1000);
    assert.equal(bridge.active, active);
    assert.equal(store.data.thread, "original");
    assert.equal(running.length, 1);
    assert.equal(running[0].job.text, "scheduled work");
    assert.deepEqual(running[0].opts, {
      permission: "workspace-write",
      model: "fixture",
      effort: "high",
      prompt: "private identity",
    });
    assert.deepEqual(proactive, [
      { text: "🚀".repeat(1799) + "…", context: undefined },
    ]);
  } finally {
    foreground.resolve("foreground result");
    await active;
  }
  assert.equal(sent.at(-1), "foreground result");
});

test("a QQ private short timer uses reply two on the original question, never the most recent", async (t) => {
  const { bridge, send, tick, proactive } = setup(t);
  const delivery = t.mock.method(bridge.service, "send");
  await send("一分钟后提醒我喝水", {
    id: "request",
    reply: "request",
    replyUntil: Date.now() + 55 * 60000,
  });
  await send("/status");
  await tick(60000);
  const args = delivery.mock.calls.at(-1).arguments;
  assert.deepEqual(
    [args[0], args[1], args[3]],
    ["喝水", "request", { sequence: 2 }],
  );
  assert.equal(proactive.length, 0);
});

test("private QQ model schedules reserve all four replies, including a delayed confirmation", async (t) => {
  const { bridge, send, tick, proactive, tasks, store } = setup(t);
  const sent = t.mock.method(bridge.service, "send");
  const typing = t.mock.fn();
  bridge.service.typing = qqTyping(typing, "/users/owner");
  bridge.service.allowsPush = async () => false;
  const ready = Promise.withResolvers();
  bridge.codex.run = async (_id, _text, _save, _signal, opts) => {
    await ready.promise;
    return opts.schedule({
      action: "create",
      kind: "task",
      when: "every 1m 3",
      text: "Tell a joke",
    });
  };
  await send("Tell a joke every minute three times", {
    id: "question",
    reply: "question",
    replyUntil: Date.now() + 55 * 60000,
  });
  await tick(950);
  ready.resolve();
  await bridge.active;
  for (const n of [1, 2, 3]) {
    await tick(60000);
    assert.ok(tasks[n - 1].job.text.includes("run " + n + " of 3"));
  }
  assert.equal(typing.mock.callCount(), 0);
  assert.deepEqual(
    sent.mock.calls.map(({ arguments: args }) => [args[1], args[3].sequence]),
    [1, 2, 3, 4].map((n) => ["question", n]),
  );
  assert.equal(proactive.length, 0);
  assert.deepEqual(store.data.privateJobs, []);
});

test("WeChat warns on the last occurrence beyond the estimate without blocking future reminders", async (t) => {
  const { send, store } = setup(t, { channel: "weixin" });
  assert.doesNotMatch(await send("23小时后提醒我today"), /回复窗口/);
  assert.match(await send("每9小时提醒我report，共3次"), /24 小时回复窗口/);
  assert.match(await send("每天 12:00 执行 briefing"), /24 小时回复窗口/);
  assert.equal(store.data.privateJobs.length, 3);
});

test("WeChat series follow the latest owner context without reusing an older poll", async (t) => {
  const { send, store, tick, proactive, tasks } = setup(t, {
    channel: "weixin",
  });
  const at = Date.now();
  await send("每分钟提醒我喝水，共3次", { receivedAt: at });
  await tick(60000);
  await send("/status", { reply: "new", receivedAt: Date.now() });
  await send("/help", { reply: "old", receivedAt: at - 1000 });
  assert.equal(store.data.lastInboundAt, at + 60000);
  await tick(60000);
  await tick(60000);
  assert.deepEqual(
    proactive.map((x) => x.context),
    ["r1", "new", "new"],
  );
  assert.ok(proactive.every((x) => x.text === "喝水"));
  assert.equal(tasks.length, 0);
});

test("plain Codex requests get a turn-scoped tool, unlike reminders and attachments", async (t) => {
  const { bridge, send, tick, turns, sent, proactive } = setup(t);
  const create = { action: "create", kind: "remind", when: "2s", text: "tool" };
  await send("1秒后提醒我休息");
  assert.equal(turns.length, 0);
  const loadAttachments = async () => ({ files: [], cleanup: async () => {} });
  await send("1秒后执行 denied", { loadAttachments });
  await send("1秒后提醒我附件", { loadAttachments });
  await send("1秒后提醒我会议", { quote: "安排一下" });
  assert.equal(turns.length, 0);
  await send("请分析附件", { loadAttachments });
  await bridge.active;
  assert.equal(turns.length, 1);
  assert.equal(turns[0].opts.referenceOnly, true);
  let schedule;
  bridge.codex.run = async (_id, _text, _save, _signal, opts) => {
    schedule = opts.schedule;
    return schedule(create);
  };
  await send("Please remind me in two seconds.");
  await bridge.active;
  assert.equal(sent.at(-1), "好，2 秒后提醒你tool。");
  await assert.rejects(schedule(create), /Turn ended/);
  await tick(1000);
  await tick(1000);
  assert.deepEqual(
    proactive.map((m) => m.text),
    ["休息", "tool"],
  );
});

test("plain reminders are not stuck behind a long scheduled model turn", async (t) => {
  const long = Promise.withResolvers();
  const { send, tick, proactive } = setup(t, {
    runScheduled: () => long.promise,
  });
  await send("1秒后执行 long");
  await send("2秒后提醒我short");
  try {
    await tick(1000);
    await tick(1000);
    assert.deepEqual(
      proactive.map((m) => m.text),
      ["short"],
    );
  } finally {
    long.resolve("done");
    await setImmediate();
  }
  assert.deepEqual(
    proactive.map((m) => m.text),
    ["short", "done"],
  );
});

test("changing permission cancels in-flight and pending tasks even after restoring the previous grant", async (t) => {
  const pending = Promise.withResolvers();
  const runs = [];
  const { send, tick, proactive } = setup(t, {
    permission: "workspace-write",
    runScheduled: async (job, options, signal) => {
      runs.push({ job, options, signal });
      return pending.promise;
    },
  });
  await send("1秒后执行 first");
  await send("2秒后执行 second");
  await tick(1000);
  try {
    assert.equal(runs.length, 1);
    await send("/permission read");
    assert.ok(runs[0].signal.aborted);
    await send("/permission write");
  } finally {
    pending.resolve("stale");
    await setImmediate();
  }
  await tick(1000);
  assert.equal(runs.length, 1);
  assert.equal(proactive.length, 0);
});

test("stale local settings prevent both new tool calls and a scheduled result in transit", async (t) => {
  let valid = true;
  const { send, bridge, proactive, tick } = setup(t, {
    verifyConfig: async () => valid,
    async runScheduled() {
      valid = false;
      return "old result";
    },
  });
  let failure;
  bridge.codex.run = async (_id, _text, _save, _signal, opts) => {
    valid = false;
    try {
      await opts.schedule({ action: "list" });
    } catch (err) {
      failure = err;
    }
    return "unused";
  };
  await send("list my reminders");
  await bridge.active;
  assert.match(failure.message, /Settings changed/);
  valid = true;
  await send("1秒后执行 report");
  await tick(1000);
  assert.equal(valid, false);
  assert.equal(proactive.length, 0);
});

test("/stop during a tool authorization check blocks the pending mutation", async (t) => {
  const checking = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let pause = false;
  const { send, bridge, store, tick, proactive } = setup(t, {
    async verifyConfig() {
      if (!pause) return true;
      pause = false;
      checking.resolve();
      return resume.promise;
    },
  });
  bridge.codex.run = async (_id, _text, _save, _signal, opts) => {
    pause = true;
    return opts.schedule({
      action: "create",
      kind: "remind",
      when: "1s",
      text: "cancelled",
    });
  };
  await send("Please set a reminder");
  await checking.promise;
  const active = bridge.active;
  await send("/stop");
  resume.resolve(true);
  await active;
  await tick(1000);
  assert.equal(store.data.privateJobs, undefined);
  assert.equal(proactive.length, 0);
});

test("/stop during a QQ push check prevents a late tool commit", async (t) => {
  const checking = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const { send, bridge, store } = setup(t, {
    allowsPush(_group, signal) {
      checking.resolve(signal);
      return resume.promise;
    },
  });
  bridge.codex.run = (_id, _text, _save, _signal, options) =>
    options.schedule({
      action: "create",
      kind: "remind",
      when: "daily 09:00",
      text: "cancelled",
    });
  await send("Please remind me every morning");
  const active = bridge.active;
  const signal = await checking.promise;
  assert.match(await send("/stop"), /中断/);
  resume.resolve(true);
  await active;
  assert.equal(signal.aborted, true);
  assert.equal(store.data.privateJobs, undefined);
  assert.match(await send("查看任务"), /没有待执行/);
});

test("a new account cannot receive the result of a previous owner's job", async (t) => {
  const { store, send, tick, proactive } = setup(t, {
    async runScheduled() {
      store.data.identity = "qq:test:replacement";
      return "private result";
    },
  });
  await send("1秒后执行 work");
  await tick(1000);
  assert.equal(store.data.identity, "qq:test:replacement");
  assert.equal(proactive.length, 0);
});

test("uncertain proactive delivery is never replayed or rerouted to Dot", async (t) => {
  const { bridge, send, tick, store, events } = setup(t);
  const log = t.mock.method(console, "error", () => {});
  await send("1秒后提醒我private");
  await send("/engine dot");
  const provider = t.mock.method(bridge.service, "send", async () => {
    throw Error("sensitive");
  });
  await tick(1000);
  await tick(60000);
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(events.length, 0);
  assert.deepEqual(store.data.privateJobs, []);
  for (const call of log.mock.calls)
    assert.doesNotMatch(call.arguments.join(" "), /sensitive|private/);
});
