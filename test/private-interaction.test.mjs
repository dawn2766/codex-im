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
  const code = () => {
    const id = bridge.interactions?.pending?.id;
    assert.match(id, /^\d{6}$/);
    return id;
  };
  return { bridge, sent, decisions, store, service, stop, send, code };
}

for (const channel of ["qq", "weixin"]) {
  test(
    channel + " only a fresh typed owner answer can advance each question",
    async (t) => {
      const { bridge, send, decisions, sent, code, store } = dm(t, channel);
      await send("ask");
      const first = code();
      assert.match(sent[0].text, /1\. 文档\n2\. 图片/);
      assert.equal(sent[0].literal, true);
      assert.equal(sent[0].context, "1");
      await send("/pending");
      assert.equal(sent.at(-1).text, sent[0].text);
      for (const text of [
        "yes",
        "/approve " + first,
        "/answer 000000 1",
        "/answer " + first + " 9",
        "/answer " + first + " 自定义",
      ]) {
        await send(text);
        assert.equal(code(), first);
      }
      await send("/answer " + first + " 2", { reply: "selection" });
      const next = code();
      assert.notEqual(next, first);
      assert.equal(sent.at(-1).context, "selection");
      await send("/answer " + first + " 1");
      await send("/answer " + next + " " + "a".repeat(1001));
      assert.equal(code(), next);
      await send("/answer " + next + " 项目 A", { reply: "final" });
      assert.deepEqual(decisions, [["图片", "项目 A"]]);
      assert.equal(sent.at(-1).context, "final");
      assert.equal(sent.at(-1).text, "done");
      assert.doesNotMatch(JSON.stringify(store.data), /项目 A|选择输出/);
      assert.equal(bridge.busy, false);
    },
  );
}

test("skipping a multi-question form discards partial answers", async (t) => {
  const { send, code, sent, decisions } = dm(t);
  await send("ask");
  await send("/answer " + code() + " 1");
  assert.match(sent.at(-1).text, /跳过整组/);
  await send("/deny " + code());
  assert.deepEqual(decisions, [null]);
});

test("a timed-out question leaves room for a paginated QQ response after typing", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  const { bridge, service, send, sent } = dm(t, "qq", {
    codex: {
      async run(_thread, _text, _save, _signal, { interact }) {
        await interact(input);
        return "a".repeat(4000);
      },
    },
  });
  service.typing = {
    start: () => Object.assign(() => {}, { usedReply: true }),
  };
  await send("ask", { replyUntil: Date.now() + 55 * 60_000 });
  const task = bridge.active;
  t.mock.timers.tick(300000);
  await task;
  assert.deepEqual(
    sent.map((m) => m.sequence),
    [1, 2, 3],
  );
  assert.match(sent[1].text, /已超时/);
  assert.match(sent[2].text, /\/more/);
  await send("/more");
  assert.equal(sent.at(-1).sequence, 1);
  assert.match(sent.at(-1).text, /3\/3/);
});

test("approvals default off, are never enabled by a DM and reject referenced turns", async (t) => {
  for (const allowApprovals of [undefined, false, "true", 1]) {
    const { send, decisions, sent } = dm(t, "qq", { allowApprovals });
    await send("/approve 123456");
    await send("go");
    assert.deepEqual(decisions, [null]);
    assert.equal(sent.length, 2);
    assert.equal(sent.at(-1).text, "done");
  }
  const { send, decisions } = dm(t, "qq", { allowApprovals: true });
  for (const fields of [
    { quote: "" },
    { quote: "go" },
    { transcript: true },
    { loadAttachments: async () => ({ files: [], cleanup() {} }) },
  ]) {
    await send("go", fields);
  }
  assert.deepEqual(decisions, [undefined, undefined, undefined, undefined]);
});

test("parallel DM approvals cannot cross channels, roles, or be replayed", async (t) => {
  const a = dm(t, "qq", { allowApprovals: true }),
    b = dm(t, "weixin", { allowApprovals: true });
  await Promise.all([a.send("go"), b.send("go")]);
  const qq = a.code(),
    wx = b.code();
  assert.notEqual(qq, wx);
  await a.send("/approve " + wx);
  await b.send("/approve " + qq);
  const grant = "/approve " + qq;
  for (const fields of [
    { sender: "another" },
    { group: "x" },
    { transcript: true },
    { quote: "" },
    { quote: "quoted" },
    {
      loadAttachments: () => {
        throw Error();
      },
    },
  ]) {
    await a.send(grant, fields);
    assert.equal(a.code(), qq);
  }
  for (const text of [
    grant + " yes",
    "/answer " + qq + " yes",
    "yes",
    "同意",
    "/approve",
    grant + "\n" + grant,
  ]) {
    await a.send(text);
    assert.equal(a.code(), qq);
  }
  await a.send(grant, { id: "first" });
  await a.send(grant, { id: "first" });
  await a.send(grant);
  await b.send("/deny " + wx);
  assert.deepEqual(a.decisions, [true]);
  assert.deepEqual(b.decisions, [null]);
  assert.equal(a.bridge.allowApprovals, true);
});

test("a changed binding or config, cancellation and /stop invalidate the number", async (t) => {
  for (const reason of ["binding", "settings", "stop", "disconnect"]) {
    let valid = true;
    const { send, code, store, stop, bridge, decisions } = dm(t, "qq", {
      allowApprovals: true,
      verifyConfig: async () => valid,
    });
    await send("go");
    const id = code(),
      task = bridge.active;
    if (reason === "settings") valid = false;
    if (reason === "binding") store.data.identity = "qq:new";
    if (reason === "stop") await send("/stop");
    if (reason === "disconnect") stop.abort();
    await send("/approve " + id);
    assert.ok(!decisions.includes(true));
    stop.abort();
    await task;
    assert.deepEqual(decisions, [null]);
  }
});

test("deadline also cancels an unconfirmed send and /pending never extends it", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000000 });
  for (const hang of [false, true]) {
    const { send, code, service, decisions, bridge } = dm(t, "qq", {
      allowApprovals: true,
    });
    let observed;
    if (hang)
      service.send = async (_text, _ctx, signal, options) => {
        if (options.literal) {
          observed = signal;
          await new Promise(() => {});
        }
      };
    await send("go");
    const id = hang ? null : code();
    const task = bridge.active;
    t.mock.timers.tick(299999);
    if (!hang) await send("/pending");
    t.mock.timers.tick(1);
    await task;
    if (hang) assert.ok(observed.aborted);
    else await send("/approve " + id);
    assert.deepEqual(decisions, [null]);
  }
});

test("reject secrets, unsafe formatting and incomplete operations before sending", async (t) => {
  const values = [];
  const { send, sent } = dm(t, "weixin", {
    allowApprovals: true,
    codex: {
      async run(a, b, c, d, { interact }) {
        for (const details of [
          "x".repeat(1800),
          "x\u202ey",
          "cmd\rmore",
          "token\n/approve 999999",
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
  assert.deepEqual(values, Array(8).fill(null));
  assert.deepEqual(
    sent.map((x) => x.text),
    ["done"],
  );
});

test("desktop questions use the specified DM proactively and never take an existing turn", async (t) => {
  for (const channel of ["qq", "weixin"]) {
    const { bridge, code, sent, send, decisions } = dm(t, channel);
    const ac = new AbortController();
    const confirm = { kind: "confirm", text: "发送草稿？" };
    const question = { kind: "question", text: "下个版本用什么名称？" };
    assert.deepEqual(await bridge.requestOwner(confirm, ac.signal), {
      status: "unavailable",
    });
    const reply = bridge.requestOwner(question, ac.signal);
    await flush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].proactive, true);
    assert.equal(sent[0].context, channel === "qq" ? undefined : "previous");
    assert.deepEqual(await bridge.requestOwner(question, ac.signal), {
      status: "unavailable",
    });
    await send("/answer " + code() + " 秋季版");
    assert.deepEqual(await reply, { status: "answered", answer: "秋季版" });
    assert.deepEqual(decisions, []);
    assert.equal(bridge.busy, false);
  }
});

test("desktop confirmation is explicit, one-shot and cancelled with the caller", async (t) => {
  const { bridge, send, code } = dm(t, "qq", { allowApprovals: true });
  for (const status of ["declined", "approved", "cancelled"]) {
    const ac = new AbortController();
    const decision = bridge.requestOwner(
      { kind: "confirm", text: "采用第二版排版？" },
      ac.signal,
    );
    await flush();
    const id = code();
    await send("/answer " + id + " 同意");
    assert.equal(code(), id);
    if (status === "cancelled") ac.abort();
    else await send((status === "approved" ? "/approve " : "/deny ") + id);
    assert.deepEqual(await decision, { status });
    await send("/approve " + id);
    assert.equal(bridge.busy, false);
  }
});
