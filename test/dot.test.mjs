import test from "node:test";
import assert from "node:assert/strict";
import { createDot } from "../plugins/codex-im/src/dot.mjs";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";

function session(name = "qq", push = "off", data = {}) {
  const sent = [],
    received = [],
    inbox = [],
    health = [],
    requests = [];
  const controller = new AbortController();
  let task,
    fail = false,
    valid = true,
    clock = 100,
    checks = 0;
  const store = {
    data: { reply: "wx-current", ...data },
    async update(change) {
      Object.assign(
        this.data,
        typeof change === "function" ? change(this.data) : change,
      );
    },
  };
  const service = {
    owner: "owner",
    async send(text, context, _, opts) {
      if (fail) throw Error("receipt unknown");
      received.push([text, context, opts?.proactive]);
    },
  };
  const account = {
    id: "id",
    owner: "personal@example.test",
    push,
    start: { validity: "1", uid: 10 },
  };
  const dot = createDot({
    name,
    account,
    report: (value) => health.push(value),
    service,
    store,
    verifyConfig: async () => valid,
    now: () => clock,
    signal: controller.signal,
    schedule(fn) {
      task = fn;
    },
    open: async () => ({
      async send(input) {
        sent.push(input);
      },
      async scan(after) {
        checks++;
        const messages = inbox.filter((m) => m.uid > after.uid);
        return {
          cursor: { ...after, uid: messages.at(-1)?.uid ?? after.uid },
          messages,
        };
      },
      close() {},
    }),
  });
  const make = (extra = {}) =>
    new Bridge({
      dot,
      service,
      store,
      permission: "workspace-write",
      prompt: "LOCAL_ONLY",
      model: "internal",
      signal: controller.signal,
      codex: {
        async run(...args) {
          requests.push(args);
          return "Local answer";
        },
      },
      ...extra,
    });
  const bridge = make();
  let seq = 0;
  return {
    sent,
    received,
    inbox,
    store,
    health,
    requests,
    dot,
    make,
    message: (subject, extra = {}) => {
      const uid = 11 + inbox.length;
      inbox.push({
        subject,
        uid,
        authenticated: true,
        messageId: "<" + uid + "@dotmail.com>",
        text: "private-update-" + uid,
        inReplyTo: "",
        references: [],
        ...extra,
      });
    },
    async tell(text, extra, b = bridge) {
      await b.accept({
        id: String(++seq),
        sender: "owner",
        text,
        reply: "wx-current",
        ...extra,
      });
      await b.active;
    },
    async tick() {
      const fn = task;
      task = undefined;
      await fn?.();
    },
    get checks() {
      return checks;
    },
    expire() {
      clock += 49 * 3600_000;
    },
    interrupt() {
      controller.abort();
    },
    unbind() {
      valid = false;
    },
    fail(flag) {
      fail = flag;
    },
  };
}

test("one-off Dot requests never leak identity, model, permission, workspace or replies into Codex", async () => {
  const s = session();
  await s.tick();
  assert.equal(s.checks, 0);
  await s.tell("/dot hello", { group: "other" });
  await s.tell("/dot hello", { sender: "other" });
  await s.tell("/dot");
  assert.equal(s.sent.length, 0);
  await s.tell("/dot first question");
  assert.match(s.sent[0].text, /^first question/);
  assert.doesNotMatch(
    JSON.stringify(s.sent),
    /LOCAL_ONLY|internal|workspace-write/,
  );
  assert.doesNotMatch(
    JSON.stringify(s.store.data),
    /first question|LOCAL_ONLY/,
  );
  await s.tell("next");
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0][1], "next");
  assert.equal(s.requests[0][4].prompt, "LOCAL_ONLY");
  s.message("Re: " + s.sent[0].subject, { text: "/permission full confirm" });
  await s.tick();
  assert.deepEqual(s.received.at(-1), [
    "Dot · /permission full confirm",
    "wx-current",
    undefined,
  ]);
  assert.equal(s.requests.length, 1);
  await s.dot.close();
});

test("Dot routing survives restart, new subjects stay independent, missing authorization never falls through", async () => {
  const s = session("weixin");
  await s.tell("/engine dot");
  const reloaded = s.make();
  await s.tell("first", {}, reloaded);
  s.message("Reply", { inReplyTo: s.sent[0].messageId });
  await s.tick();
  assert.deepEqual(s.received.at(-1), [
    "Dot · private-update-11",
    "wx-current",
    true,
  ]);
  await s.tell("next", {}, reloaded);
  assert.equal(s.sent[1].inReplyTo, "<11@dotmail.com>");
  assert.equal(s.sent[1].subject, s.sent[0].subject);
  await s.tell("/new", {}, reloaded);
  await s.tell("third", {}, reloaded);
  assert.notEqual(s.sent[2].subject, s.sent[0].subject);
  assert.equal(s.sent[2].inReplyTo, undefined);
  await s.tell("private", {}, s.make({ dot: undefined }));
  assert.match(s.received.at(-1)[0], /未授权/);
  await s.tell("/prompt do not transmit", {}, reloaded);
  await s.tell("/permission full", {}, reloaded);
  assert.equal(s.sent.length, 3);
  assert.equal(s.requests.length, 0);
  await s.tell("/engine default", {}, reloaded);
  await s.tell("local", {}, reloaded);
  assert.equal(s.requests.length, 1);
  await s.dot.close();
});

test("only tagged, authenticated new messages reach the selected private destination", async () => {
  const q = session("qq", "weixin"),
    w = session("weixin", "weixin");
  await q.dot.send("QQ only");
  await w.dot.send("WeChat only");
  for (const s of [q, w]) {
    s.message("Re: " + q.sent[0].subject);
    s.message("Dot", { references: [w.sent[0].messageId] });
    s.message("[Codex IM] notice", { authenticated: false });
    s.message("[Codex IM] orphan", { inReplyTo: "<unrelated@host>" });
    s.message("Other mail");
    s.message("[Codex IM] notice");
    s.message("[Codex IM] duplicate", { messageId: "<16@dotmail.com>" });
    await s.tick();
    await s.tick();
  }
  assert.deepEqual(
    q.received.map(([m]) => m),
    ["Dot · private-update-11"],
  );
  assert.deepEqual(
    w.received.map(([m]) => m),
    ["Dot · private-update-12", "Dot · private-update-16"],
  );
  assert.equal(q.store.data.dot.cursor.uid, 17);
  assert.doesNotMatch(
    JSON.stringify(w.store.data),
    /private-update|WeChat only/,
  );
  await Promise.all([q.dot.close(), w.dot.close()]);
});

test("IM failure is consumed once even after restart, old replies expire and changed settings stop delivery", async () => {
  const s = session("qq", "qq");
  s.fail(true);
  s.message("[Codex IM] alert");
  await s.tick();
  assert.equal(s.health.at(-1), "error");
  assert.equal(s.store.data.dot.cursor.uid, 11);
  s.fail(false);
  await s.tick();
  assert.equal(s.received.length, 0);
  const resumed = session("qq", "qq", s.store.data);
  resumed.message("[Codex IM] alert");
  await resumed.tick();
  assert.equal(resumed.received.length, 0);
  await s.dot.send("a");
  s.expire();
  s.message(s.sent[0].subject);
  await s.tick();
  assert.equal(s.received.length, 0);
  s.unbind();
  s.message("[Codex IM] alert");
  await s.tick();
  await assert.rejects(s.dot.send("late"));
  assert.equal(s.sent.length, 1);
  assert.equal(s.received.length, 0);
  resumed.interrupt();
  await assert.rejects(resumed.dot.send("late"));
  await Promise.all([s.dot.close(), resumed.dot.close()]);
});
