import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { qqTyping, weixinTyping } from "../plugins/codex-im/src/typing.mjs";

function clock(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await setImmediate();
  };
}

test("no typing requests for idle, fast, canceled, malformed or closed turns", async (t) => {
  const tick = clock(t);
  const calls = [];
  const post = (...args) => calls.push(args);
  for (const typing of [
    qqTyping(post, "/users/me"),
    weixinTyping(post, "me"),
  ]) {
    const ac = new AbortController();
    const done = typing.start("fast", ac.signal);
    await tick(200);
    done();
    done();
    assert.equal(getEventListeners(ac.signal, "abort").length, 0);
    typing.start("abort", ac.signal);
    ac.abort();
    for (const bad of [undefined, null, {}, "  ", "x".repeat(4097)])
      typing.start(bad);
    typing.start("already aborted", ac.signal);
    typing.start("instant", undefined, 100);
    await tick(200000);
    typing.start("shutdown");
    typing.close();
    typing.start("post-shutdown");
    await tick(200000);
    assert.deepEqual(calls, []);
  }
});

test("QQ uses only one private typing request with a separate sequence from all reply segments", async (t) => {
  const tick = clock(t);
  const calls = [];
  const post = async (...args) => calls.push(args);
  assert.throws(() => qqTyping(post, "/groups/not-a-dm"));
  const typing = qqTyping(post, "/users/me");
  const done = typing.start("message-id");
  await tick(700);
  assert.equal(calls.length, 1);
  const [path, body, timeout, signal] = calls[0];
  assert.equal(path, "/users/me/messages");
  assert.deepEqual(body, {
    msg_type: 6,
    input_notify: { input_type: 1, input_second: 60 },
    msg_id: "message-id",
    msg_seq: 4,
  });
  assert.equal(timeout, 2500);
  assert.equal(signal.aborted, false);
  await tick(60000);
  assert.equal(calls.length, 1);
  done();
  typing.start("next");
  await tick(700);
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1].msg_id, "next");
  typing.close();
  await tick(60000);
  assert.equal(calls.length, 2);
});

test("WeChat keeps a single ticket and indicator across overlapping tasks, then cancels once", async (t) => {
  const tick = clock(t);
  const calls = [];
  const fake = async (name, body, signal, timeout) => {
    calls.push({ name, body, aborted: signal.aborted, timeout });
    return { typing_ticket: "private-ticket" };
  };
  const typing = weixinTyping(fake, "owner");
  const ac = new AbortController();
  typing.start("one", ac.signal);
  await tick(700);
  assert.deepEqual(calls, [
    {
      name: "getconfig",
      body: { ilink_user_id: "owner", context_token: "one" },
      aborted: false,
      timeout: 2500,
    },
    {
      name: "sendtyping",
      body: {
        ilink_user_id: "owner",
        typing_ticket: "private-ticket",
        status: 1,
      },
      aborted: false,
      timeout: 2500,
    },
  ]);
  typing.start("two", ac.signal);
  typing.stop("one");
  typing.stop("unknown");
  await tick(5000);
  assert.deepEqual(
    calls.map((c) => c.body.status),
    [undefined, 1, 1],
  );
  typing.stop("two");
  await tick(20000);
  assert.deepEqual(
    calls.map((c) => c.body.status),
    [undefined, 1, 1, 2],
  );
  assert.equal(getEventListeners(ac.signal, "abort").length, 0);
  typing.start("three", ac.signal);
  await tick(700);
  ac.abort();
  await tick(20000);
  assert.deepEqual(
    calls.map((c) => c.body.status),
    [undefined, 1, 1, 2, 1, 2],
  );
  assert.equal(calls.at(-1).aborted, false);
  await tick(3600000);
  typing.start("new-ticket", undefined, 1000);
  await tick(700);
  assert.equal(calls.at(-2).name, "getconfig");
  assert.equal(calls.at(-2).body.context_token, "new-ticket");
  await tick(600);
  assert.equal(calls.at(-1).body.status, 2);
  const count = calls.length;
  typing.close();
  await tick(10000);
  assert.equal(calls.length, count);
});

test("slow WeChat config cannot revive a completed turn; no concurrent keepalive requests", async (t) => {
  const tick = clock(t);
  const ticket = Promise.withResolvers();
  const sent = Promise.withResolvers();
  const calls = [];
  const typing = weixinTyping(async (name, body, signal) => {
    calls.push({ name, body, signal });
    return name === "getconfig" ? ticket.promise : sent.promise;
  }, "owner");
  const stop = typing.start("first");
  await tick(700);
  stop();
  assert.ok(calls[0].signal.aborted);
  typing.start("second");
  ticket.resolve({ typing_ticket: "private-ticket" });
  await tick(0);
  assert.equal(calls.length, 1);
  await tick(700);
  await tick(15000);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].body.context_token, "second");
  assert.equal(calls[2].body.status, 1);
  typing.close();
  assert.ok(calls[2].signal.aborted);
  sent.resolve();
  await tick(15000);
  assert.deepEqual(
    calls.map((c) => c.body.status),
    [undefined, undefined, 1, 2],
  );
});

test("provider errors and missing tickets have no retry loop or credential output", async (t) => {
  const tick = clock(t);
  const logs = [];
  for (const method of ["error", "log", "warn", "debug"])
    t.mock.method(console, method, (...args) => logs.push(args));
  const controller = new AbortController();
  const calls = [];
  let ticket;
  const typing = weixinTyping(async (name, body) => {
    calls.push([name, body.status]);
    if (name === "getconfig") return { typing_ticket: ticket };
    throw Error("do not log private ticket");
  }, "owner");
  typing.start("one", controller.signal);
  await tick(700);
  await tick(10000);
  assert.deepEqual(calls, [["getconfig", undefined]]);
  ticket = "synthetic-private-ticket";
  typing.start("two", controller.signal);
  await tick(700);
  await tick(10000);
  assert.deepEqual(calls.slice(1), [
    ["getconfig", undefined],
    ["sendtyping", 1],
    ["sendtyping", 2],
  ]);
  const qq = qqTyping(() => {
    throw Error("private");
  }, "/users/test");
  qq.start("message", controller.signal);
  await tick(700);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.deepEqual(logs, []);
  typing.close();
  qq.close();
});
