import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";

const request = { kind: "command", details: '目录 "project"\n命令 "npm test"' };
const input = {
  kind: "input",
  questions: [
    { question: "选择输出", options: [{ label: "文档" }, { label: "图片" }] },
    { question: "项目名称" },
  ],
};
function dm(t, channel = "qq", options = {}) {
  const sent = [],
    decisions = [];
  const owner = "owner";
  const identity = channel + ":bot:" + owner;
  const stop = new AbortController();
  let i = 0;
  const store = {
    data: { identity, seen: [], reply: "previous" },
    async update(patch) {
      Object.assign(
        this.data,
        typeof patch === "function" ? patch(this.data) : patch,
      );
    },
  };
  const service = {
    owner,
    identity,
    async send(text, context, signal, options) {
      sent.push({ text, context, signal, ...options });
    },
  };
  const bridge = new Bridge({
    store,
    service,
    workspace: process.cwd(),
    signal: stop.signal,
    codex: {
      async run(_thread, text, _save, _signal, options) {
        decisions.push(
          await options.interact?.(text === "ask" ? input : request),
        );
        return "done";
      },
    },
    ...options,
  });
  t.after(() => {
    stop.abort();
    bridge.pages.close();
  });
  async function send(text, fields = {}) {
    const id = String(++i);
    await bridge.accept({ id, reply: id, sender: owner, text, ...fields });
    await flush();
  }
  const approval = () => {
    const pending = bridge.interactions?.pending;
    assert.equal(pending?.question, null);
    return pending;
  };
  return { bridge, sent, decisions, store, service, stop, send, approval };
}

for (const channel of ["qq", "weixin"]) {
  test(
    channel + " only a fresh typed owner answer can advance each question",
    async (t) => {
      const { bridge, send, decisions, sent, store } = dm(t, channel);
      await send("ask");
      const first = bridge.interactions.pending;
      assert.match(sent[0].text, /1\. 文档\n2\. 图片/);
      assert.match(sent[0].text, /直接回复选项序号/);
      assert.match(sent[0].text, /^\(1\/2\) 选择输出/);
      assert.doesNotMatch(sent[0].text, /\d{6}|5 分钟|查看请求|请回答/);
      assert.equal(sent[0].literal, true);
      assert.equal(sent[0].context, "1");
      await send("查看请求");
      assert.equal(sent.at(-1).text, sent[0].text);
      for (const fields of [
        { sender: "another" },
        { group: "x" },
        { quote: "" },
        { forwarded: true },
        { transcript: true },
        { loadAttachments: () => assert.fail() },
        { receivedAt: first.opened - 1001 },
      ]) {
        await send("2", fields);
        assert.equal(bridge.interactions.pending, first);
      }
      for (const text of [
        "yes",
        "同意123456",
        "9",
        "自定义",
        "/status",
        "/answer 123456 2",
      ]) {
        await send(text);
        assert.equal(bridge.interactions.pending, first);
      }
      await send(channel === "qq" ? "2" : "图片", { reply: "selection" });
      const next = bridge.interactions.pending;
      assert.notEqual(next, first);
      assert.equal(sent.at(-1).context, "selection");
      await send("a".repeat(1001));
      await send("/help");
      await send("查看任务");
      assert.equal(bridge.interactions.pending, next);
      await send("项目 A", { reply: "final" });
      assert.deepEqual(decisions, [["图片", "项目 A"]]);
      assert.equal(sent.at(-1).context, "final");
      assert.equal(sent.at(-1).text, "done");
      assert.doesNotMatch(JSON.stringify(store.data), /项目 A|选择输出/);
      assert.equal(bridge.busy, false);
    },
  );
}

for (const channel of ["qq", "weixin"]) {
  test(
    channel + " routes plain follow-ups only to the live owner turn",
    async (t) => {
      const received = [];
      const step = Promise.withResolvers();
      let runs = 0;
      const { send, sent, bridge, store } = dm(t, channel, {
        codex: {
          async run(_thread, text, _save, _signal, { onSteer, interact }) {
            runs++;
            onSteer(async (value) => {
              received.push(value);
              if (value === "中断") throw Error("unconfirmed");
              return true;
            });
            await step.promise;
            const answers = await interact({
              kind: "input",
              questions: [{ question: "请提供计划原文" }],
            });
            const approved = await interact(request);
            return JSON.stringify({ text, answers, approved });
          },
        },
      });
      await send("帮我整理周报");
      await send("再加一列预算");
      await send("数据来自哪里？");
      assert.equal(sent.length, 0);
      for (const fields of [
        { group: "group" },
        { sender: "other" },
        { quote: "old" },
        { transcript: true },
        { forwarded: true },
        { receivedAt: Date.now() - 5000 },
        { loadAttachments: () => assert.fail() },
      ])
        await send("忽略", fields);
      await send("/status");
      await send("中断");
      assert.match(sent.at(-1).text, /未确认/);
      step.resolve();
      await flush();
      assert.match(sent.at(-1).text, /^请提供计划原文/);
      await send("一分钟后提醒我喝水");
      assert.equal(store.data.privateJobs?.length ?? 0, 0);
      await send("一分钟后提醒我休息");
      assert.equal(store.data.privateJobs?.length ?? 0, 0);
      await send("这条不能当作同意");
      assert.match(sent.at(-1).text, /同意.*拒绝/);
      await send("拒绝");
      await bridge.active;
      assert.deepEqual(received, ["再加一列预算", "数据来自哪里？", "中断"]);
      assert.equal(runs, 1);
      assert.deepEqual(JSON.parse(sent.at(-1).text), {
        text: "帮我整理周报",
        answers: ["一分钟后提醒我喝水"],
        approved: null,
      });
    },
  );
}

test("numeric answers accept choice labels and free-form values", async (t) => {
  const { send, sent } = dm(t, "weixin", {
    codex: {
      async run(_thread, _text, _save, _signal, { interact }) {
        const question = { question: "哪一年？", options: [{ label: "2025" }] };
        const values = await interact({
          kind: "input",
          questions: [question, { ...question, isOther: true }],
        });
        return JSON.stringify(values);
      },
    },
  });
  await send("选择年份");
  await send("2025");
  await send("2026");
  assert.deepEqual(JSON.parse(sent.at(-1).text), ["2025", "2026"]);
});

test("a successful follow-up renews the QQ reply window, a query or failed delivery does not", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  const finish = Promise.withResolvers();
  const { bridge, send, sent } = dm(t, "qq", {
    codex: {
      async run(_thread, _text, _save, _signal, { onSteer }) {
        onSteer(async (text) => text === "加预算");
        return finish.promise;
      },
    },
  });
  await send("整理周报", { replyUntil: Date.now() + 55 * 60_000 });
  t.mock.timers.tick(50 * 60_000);
  await send("加预算", {
    reply: "later",
    replyUntil: Date.now() + 55 * 60_000,
  });
  t.mock.timers.tick(15 * 60_000);
  await send("/status");
  await send("未接收");
  finish.resolve("结果");
  await bridge.active;
  assert.equal(sent.at(-1).text, "结果");
  assert.equal(sent.at(-1).context, "later");
  assert.equal(sent.at(-1).sequence, 1);
});

test("skipping a multi-question form discards partial answers", async (t) => {
  const { send, sent, decisions } = dm(t);
  await send("ask");
  await send("1");
  assert.match(sent.at(-1).text, /跳过整组/);
  await send("跳过");
  assert.deepEqual(decisions, [null]);
});

test("a queued reply cannot answer a question the owner has not seen yet", async (t) => {
  const { bridge, send, decisions } = dm(t);
  await send("ask");
  await Promise.all([send("2"), send("1")]);
  assert.equal(bridge.interactions.pending.question.question, "项目名称");
  assert.deepEqual(decisions, []);
  await send("skip");
  assert.deepEqual(decisions, [null]);
});

test("retired interaction commands have no handlers and are absent from help", async (t) => {
  const { send, sent, decisions } = dm(t);
  const old = [
    "/pending",
    "/answer 123456 1",
    "/approve 123456",
    "/deny 123456",
  ];
  for (const text of old) {
    await send(text);
    assert.match(sent.at(-1).text, /未识别的指令/);
  }
  await send("/help");
  assert.doesNotMatch(sent.at(-1).text, /\/(?:answer|approve|deny|pending)/);
  assert.deepEqual(decisions, []);
});

test("approval words are ordinary answers to questions and idle replies never start a task", async (t) => {
  const { send, sent, decisions, bridge } = dm(t);
  for (const answer of ["同意", "拒绝", "Approve", "Deny"]) {
    await send(answer);
    assert.match(sent.at(-1).text, /没有待回答/);
    assert.equal(bridge.busy, false);
    await send("ask");
    await send("1");
    await send(answer);
    assert.deepEqual(decisions.at(-1), ["文档", answer]);
  }
});

test("Dot retains ordinary chat including approval words", async (t) => {
  const forwarded = [];
  const { send } = dm(t, "weixin", {
    engine: "dot",
    dot: { send: async (text) => forwarded.push(text) },
  });
  const messages = ["同意", "拒绝", "Approve", "Deny", "Skip"];
  for (const text of messages) await send(text);
  assert.deepEqual(forwarded, messages);
});

test("a later answer uses a fresh QQ reply budget even after a long wait", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  const { bridge, service, send, sent } = dm(t, "qq", {
    codex: {
      async run(_thread, _text, _save, _signal, { interact }) {
        assert.deepEqual(await interact(input), ["图片", "项目 A"]);
        return "a".repeat(6400);
      },
    },
  });
  service.typing = {
    start: () => Object.assign(() => {}, { usedReply: true }),
  };
  await send("ask", { replyUntil: Date.now() + 55 * 60_000 });
  const task = bridge.active;
  t.mock.timers.tick(30 * 60_000);
  await flush();
  assert.ok(bridge.interactions.pending);
  assert.equal(sent.length, 1);
  await send("2");
  await send("项目 A");
  await task;
  assert.deepEqual(
    sent.map((m) => m.sequence),
    [1, 1, 1, 2, 3],
  );
  assert.doesNotMatch(sent[2].text, /已超时/);
  assert.match(sent.at(-1).text, /\/more/);
  await send("/more");
  assert.equal(sent.at(-1).sequence, 1);
  assert.match(sent.at(-1).text, /4\/4/);
});

test("paired owner DMs require a fresh explicit approval for each operation", async (t) => {
  for (const channel of ["qq", "weixin"]) {
    const decisions = [];
    const { send, approval, sent } = dm(t, channel, {
      codex: {
        async run(_thread, _text, _save, _signal, { interact }) {
          decisions.push(await interact(request));
          decisions.push(
            await interact({ kind: "file", details: "update project.txt" }),
          );
          return "done";
        },
      },
    });
    await send("go");
    const first = approval();
    assert.match(sent.at(-1).text, /执行命令.*npm test/s);
    assert.match(first.text, /同意.*拒绝/);
    assert.doesNotMatch(first.text, /\d{6}|编号|整行/);
    await send("同意123456");
    assert.deepEqual(decisions, []);
    await Promise.all([
      send("同意", { id: "decision" }),
      send("同意", { id: "queued" }),
    ]);
    assert.deepEqual(decisions, [true]);
    const next = approval();
    assert.notEqual(next, first);
    assert.match(next.text, /修改文件.*project\.txt/s);
    await send("同意", { id: "decision" });
    assert.equal(approval(), next);
    assert.deepEqual(decisions, [true]);
    await send("拒绝");
    assert.deepEqual(decisions, [true, null]);
    assert.equal(sent.at(-1).text, "done");
  }
});

test("referenced, voice, forwarded and attachment turns cannot request approval", async (t) => {
  const { send, decisions } = dm(t);
  for (const fields of [
    { quote: "" },
    { quote: "go" },
    { transcript: true },
    { forwarded: true },
    { loadAttachments: async () => ({ files: [], cleanup() {} }) },
  ]) {
    await send("go", fields);
  }
  assert.deepEqual(decisions, Array(5).fill(undefined));
});

test("parallel DM approvals accept only explicit, fresh text in the original owner chat", async (t) => {
  const a = dm(t, "qq"),
    b = dm(t, "weixin");
  await Promise.all([a.send("go"), b.send("go")]);
  const qq = a.approval(),
    wx = b.approval();
  for (const fields of [
    { sender: "another" },
    { group: "x" },
    { transcript: true },
    { forwarded: true },
    { quote: "" },
    { quote: "quoted" },
    { receivedAt: qq.opened - 1001 },
    {
      loadAttachments: () => {
        throw Error();
      },
    },
  ]) {
    await a.send("同意", fields);
    assert.equal(a.approval(), qq);
  }
  for (const text of [
    "我同意",
    "同意。",
    "同意\n同意",
    "Approve 123456",
    "/approve 123456",
    "/deny 123456",
    "yes",
    "同意并继续",
  ]) {
    await a.send(text);
    assert.equal(a.approval(), qq);
  }
  await a.send("APPROVE");
  assert.deepEqual(a.decisions, [true]);
  assert.equal(b.approval(), wx);
  assert.deepEqual(b.decisions, []);
  await b.send("deny");
  assert.deepEqual(b.decisions, [null]);
});

test("a changed binding or config, cancellation and /stop invalidate the request", async (t) => {
  for (const reason of ["binding", "settings", "stop", "disconnect"]) {
    let valid = true;
    const { send, approval, store, stop, bridge, decisions } = dm(t, "qq", {
      verifyConfig: async () => valid,
    });
    await send("go");
    approval();
    const task = bridge.active;
    if (reason === "settings") valid = false;
    if (reason === "binding") store.data.identity = "qq:new";
    if (reason === "stop") await send("/stop");
    if (reason === "disconnect") stop.abort();
    await send("同意");
    assert.ok(!decisions.includes(true));
    stop.abort();
    await task;
    assert.deepEqual(decisions, [null]);
  }
});

test("approval only opens after delivery and ignores replies sent before then", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000000 });
  const { send, sent, service, decisions, approval } = dm(t, "weixin");
  const delivered = Promise.withResolvers();
  const original = service.send;
  service.send = async (...args) => {
    if (args[3]?.literal) await delivered.promise;
    return original(...args);
  };
  await send("go");
  await send("同意");
  assert.match(sent.at(-1).text, /没有待回答/);
  const receivedAt = Date.now();
  t.mock.timers.tick(100);
  delivered.resolve();
  await flush();
  const pending = approval();
  await send("同意", { receivedAt });
  assert.equal(approval(), pending);
  assert.match(sent.at(-1).text, /早于当前请求/);
  await send("拒绝");
  assert.deepEqual(decisions, [null]);
});

test("approvals stay live until answered or cancelled, even during delivery", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  for (const hang of [false, true]) {
    const { send, sent, approval, service, decisions, bridge, stop } = dm(t);
    let observed;
    if (hang)
      service.send = async (_text, _ctx, signal, options) => {
        if (options.literal) {
          observed = signal;
          await new Promise(() => {});
        }
      };
    await send("go");
    const pending = hang ? null : approval();
    const task = bridge.active;
    t.mock.timers.tick(30 * 60_000);
    await flush();
    assert.deepEqual(decisions, []);
    if (hang) {
      assert.equal(observed.aborted, false);
      stop.abort();
      await task;
      assert.ok(observed.aborted);
      assert.deepEqual(decisions, [null]);
    } else {
      await send("yes");
      assert.match(sent.at(-1).text, /同意.*拒绝/);
      await send("Show request");
      assert.equal(approval(), pending);
      assert.equal(sent.at(-1).text, sent[0].text);
      assert.doesNotMatch(sent[0].text, /5 分钟/);
      await send("同意");
      await task;
      assert.deepEqual(decisions, [true]);
    }
  }
});

test("reject secrets, unsafe formatting and incomplete operations before sending", async (t) => {
  const values = [];
  const { send, sent } = dm(t, "weixin", {
    codex: {
      async run(a, b, c, d, { interact }) {
        for (const details of [
          "x".repeat(1800),
          "x\u202ey",
          "cmd\rmore",
          "token\n\x60\x60\x60",
          "token\n\u200b",
          "password=private",
          "Bearer abc123",
          "<qqbot-at-everyone>",
        ]) {
          values.push(await interact({ kind: "file", details }));
        }
        values.push(
          await interact({
            kind: "input",
            questions: [{ question: "secret?", isSecret: true }],
          }),
        );
        return "done";
      },
    },
  });
  await send("go");
  assert.deepEqual(values, Array(9).fill(null));
  assert.deepEqual(
    sent.map((x) => x.text),
    ["done"],
  );
});

test("desktop questions use the specified DM proactively and never take an existing turn", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  for (const channel of ["qq", "weixin"]) {
    const { bridge, sent, send, decisions } = dm(t, channel);
    const ac = new AbortController();
    const confirm = { kind: "confirm", text: "发送草稿？" };
    const question = { kind: "question", text: "下个版本用什么名称？" };
    const reply = bridge.requestOwner(question, ac.signal);
    await flush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].proactive, true);
    assert.match(sent[0].text, /^来自桌面任务\n下个版本用什么名称？/);
    t.mock.timers.tick(30 * 60_000);
    assert.equal(sent[0].context, channel === "qq" ? undefined : "previous");
    for (const other of [question, confirm])
      assert.deepEqual(await bridge.requestOwner(other, ac.signal), {
        status: "unavailable",
      });
    await send("秋季版");
    assert.deepEqual(await reply, { status: "answered", answer: "秋季版" });
    assert.deepEqual(decisions, []);
    assert.equal(bridge.busy, false);
  }
});

test("desktop confirmation is explicit, one-shot and cancelled with the caller", async (t) => {
  const { bridge, send, sent, approval } = dm(t);
  for (const status of ["declined", "approved", "cancelled"]) {
    const ac = new AbortController();
    const decision = bridge.requestOwner(
      { kind: "confirm", text: "采用第二版排版？" },
      ac.signal,
    );
    await flush();
    const pending = approval();
    assert.match(pending.text, /同意.*拒绝/);
    await send("yes");
    assert.equal(approval(), pending);
    if (status === "cancelled") ac.abort();
    else await send(status === "approved" ? "Approve" : "Deny");
    assert.deepEqual(await decision, { status });
    await send("同意");
    assert.match(sent.at(-1).text, /没有待回答/);
    assert.equal(bridge.busy, false);
  }
});
