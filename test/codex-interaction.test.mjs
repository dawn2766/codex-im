import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { Codex, GroupCodex, RPC } from "../plugins/codex-im/src/codex.mjs";

const threadId = "11111111-2222-3333-4444-555555555555";
const turnId = "turn-1";
const cwd = process.cwd();
const command = "item/commandExecution/requestApproval";
const patch = "item/fileChange/requestApproval";
const grant = "item/permissions/requestApproval";
const input = "item/tool/requestUserInput";
const denied = { decision: "decline" };
const accepted = { decision: "accept" };
const empty = { permissions: {}, scope: "turn" };
const question = { id: "color", header: "Color", question: "Which color?" };
const card = {
  type: "agentMessage",
  phase: "commentary",
  id: "card",
  delivery: "async",
  questions: [{ title: "Which color?", options: ["Red", "Blue"] }],
};
const changes = [
  {
    path: "a.txt",
    kind: { type: "update", move_path: "b.txt" },
    diff: "-old\n+new",
  },
];

// The child process and owner input are fixtures. Server-initiated requests go
// through the actual line protocol, dispatch and lifecycle in RPC and Codex.
async function session({
  answer = () => true,
  options = {},
  group,
  ephemeral,
  files,
  early,
  turnMs = 2000,
  steerError,
  helper,
} = {}) {
  const rpc = new RPC("fixture", () =>
    Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill() {},
    }),
  );
  const prompts = [],
    calls = [],
    replies = [];
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const send = (method, params, id) =>
    rpc.consume(
      JSON.stringify({
        id,
        method,
        params: { threadId, turnId, itemId: "item", ...params },
      }) + "\n",
    );
  const finish = (id = turnId, status = "completed") =>
    send("turn/completed", {
      turnId: id,
      turn: { id, status, items: [{ type: "agentMessage", text: "done" }] },
    });
  rpc.write = (message) => {
    if (message.id != null) replies.push(message);
  };
  let count = 0;
  rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === "thread/start")
      return {
        thread: { id: threadId, ephemeral: true, environments: [] },
        sandbox: { type: "readOnly", networkAccess: false },
        isolatedDynamicTools: true,
        instructionSources: [],
      };
    if (method === "turn/start") {
      started.resolve();
      if (!count) early?.(send);
      return { turn: { id: "turn-" + ++count } };
    }
    if (method === "turn/steer" && steerError) throw Error("uncertain steer");
    return {};
  };
  const engine = new (group ? GroupCodex : Codex)(
    { workspace: cwd, permission: "read-only", ephemeral, imTools: true },
    { factory: () => rpc, turnMs },
  );
  const result = engine.run(
    helper ? threadId : "",
    helper ? "提醒我" : "do it",
    () => {},
    controller.signal,
    {
      allowApprovals: true,
      interact(prompt, signal) {
        prompts.push({ ...prompt, signal });
        return answer(prompt, signal);
      },
      ...(helper ? { schedule: async () => {} } : {}),
      ...options,
    },
    files,
  );
  await Promise.race([started.promise, result]);
  await tick();
  return {
    rpc,
    send,
    finish,
    prompts,
    calls,
    replies,
    controller,
    result,
    response: (id) => replies.find((r) => r.id === id)?.result,
  };
}

test("early input is bound to the active turn and returns one answer per question id", async () => {
  const { send, prompts, response, replies, finish, result, rpc } =
    await session({
      options: { allowApprovals: false },
      early(send) {
        send(input, { threadId: "other", questions: [question] }, 1);
        send(input, { turnId: "old", questions: [question] }, 2);
        send(
          input,
          {
            questions: [
              question,
              {
                id: "size",
                question: "Which size?",
                options: [{ label: "Small" }],
              },
            ],
          },
          3,
        );
      },
      answer: () => ["Red", "Small"],
    });
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].questions[0].isOther, true);
  assert.equal(prompts[0].questions[1].options[0].label, "Small");
  assert.deepEqual(response(1), { answers: {} });
  assert.deepEqual(response(2), { answers: {} });
  assert.deepEqual(response(3), {
    answers: { color: { answers: ["Red"] }, size: { answers: ["Small"] } },
  });
  send(input, { questions: [question] }, 3);
  send(command, { command: "echo ok" }, 4);
  assert.equal(replies.length, 4);
  assert.deepEqual(response(4), denied);
  finish();
  assert.equal(await result, "done");
  assert.equal(rpc.listenerCount("interaction"), 0);
  send(input, { questions: [question] }, 5);
  assert.deepEqual(response(5), { answers: {} });
});

test("group, ephemeral, helper, attachment and reference turns never prompt the owner", async () => {
  for (const opts of [
    { group: true },
    { ephemeral: true },
    { helper: true },
    { files: [{ name: "x", text: "x" }] },
    { options: { referenceOnly: true } },
  ]) {
    const { send, finish, result, response, prompts } = await session(opts);
    send(input, { questions: [question] }, 1);
    send(command, { command: "echo ok" }, 2);
    send(grant, { permissions: { network: { enabled: true } } }, 3);
    send(patch, {}, 4);
    send("item/completed", { item: card });
    finish();
    await result;
    assert.deepEqual(prompts, []);
    assert.deepEqual(response(1), { answers: {} });
    assert.deepEqual(response(2), denied);
    assert.deepEqual(response(3), empty);
    assert.deepEqual(response(4), denied);
  }
});

test("overflow before turn/start cannot discard a revocation and open an older prompt", async () => {
  const { result, prompts, response } = await session({
    early(send) {
      send(command, { command: "echo old" }, 1);
      for (let i = 0; i < 127; i++)
        send("item/completed", { item: { id: String(i) } });
      send("serverRequest/resolved", { requestId: 1 });
    },
  });
  await assert.rejects(result, /Too many pending events/);
  assert.deepEqual(response(1), denied);
  assert.deepEqual(prompts, []);
});

test("a transport failure or a non-boolean approval response grants nothing", async () => {
  const { send, finish, response, result } = await session({
    answer: ({ kind }) => {
      if (kind === "command") return "true";
      throw Error("unavailable");
    },
  });
  send(command, { command: "echo no" }, 1);
  await tick();
  send(grant, { permissions: { network: { enabled: true } } }, 2);
  await tick();
  send(input, { questions: [question] }, 3);
  await tick();
  assert.deepEqual(response(1), denied);
  assert.deepEqual(response(2), empty);
  assert.deepEqual(response(3), { answers: {} });
  finish();
  await result;
});

test("private questions reject secrets, connector approvals, incomplete and duplicate answers", async () => {
  const { send, prompts, finish, result, replies } = await session({
    answer: () => ["Red"],
  });
  send(input, { questions: [{ ...question, isSecret: true }] }, 0);
  send(input, { questions: [question, question] }, 1);
  send(
    input,
    {
      questions: [
        { ...question, options: [{ label: "Accept" }, { label: "Decline" }] },
      ],
    },
    2,
  );
  send("item/started", { item: { type: "mcpToolCall", id: "mcp" } });
  send(input, { itemId: "mcp", questions: [question] }, 3);
  send(input, { questions: [question, { ...question, id: "second" }] }, 4);
  await tick();
  assert.equal(prompts.length, 1);
  assert.equal(replies.length, 5);
  for (const reply of replies) assert.deepEqual(reply.result, { answers: {} });
  finish();
  await result;
});

test("one-time commands and turn permissions return only the displayed scope", async () => {
  const { send, prompts, finish, result, response } = await session();
  const permissions = {
    network: { enabled: true },
    fileSystem: {
      read: [path.join(cwd, "first.txt")],
      entries: [
        {
          access: "write",
          path: { type: "path", path: path.join(cwd, "second.txt") },
        },
      ],
    },
  };
  send(
    command,
    {
      cwd,
      environmentId: "local",
      command: "echo ok",
      reason: "test",
      availableDecisions: ["accept", "acceptForSession"],
      proposedExecpolicyAmendment: ["echo"],
      additionalPermissions: permissions,
    },
    1,
  );
  await tick();
  send(grant, { cwd, permissions }, 2);
  await tick();
  assert.deepEqual(response(1), accepted);
  assert.deepEqual(response(2), { permissions, scope: "turn" });
  assert.equal(prompts[0].reason, "test");
  assert.match(prompts[0].details, /local.*echo ok/s);
  for (const prompt of prompts)
    assert.match(prompt.details, /联网.*读取.*first.txt.*写入.*second.txt/s);
  finish();
  await result;
});

test("declines unknown scopes, managed connections, session-only commands and ambiguous paths", async () => {
  const { send, prompts, finish, result, response } = await session();
  let id = 0;
  for (const extra of [
    { command: null },
    { command: "x".repeat(4000) },
    { command: "x\u202Ey" },
    { kind: "writeStdin" },
    { unknownScope: true },
    { availableDecisions: ["acceptForSession"] },
    { networkApprovalContext: { host: "example.com", protocol: "https" } },
    { additionalPermissions: { extra: true } },
  ]) {
    send(command, { command: "echo ok", ...extra }, ++id);
    assert.deepEqual(response(id), denied);
  }
  for (const fileSystem of [
    { read: ["relative"] },
    { write: [path.parse(cwd).root] },
    { read: [path.join(cwd, "*")] },
    {
      entries: [{ access: "write", path: { type: "special", value: "root" } }],
    },
    { write: cwd },
    { read: [cwd], unknown: true },
    {},
  ]) {
    send(grant, { permissions: { fileSystem } }, ++id);
    assert.deepEqual(response(id), empty);
  }
  assert.deepEqual(prompts, []);
  finish();
  await result;
});

test("patch approval is invalidated by edits, completed items and mismatched events", async () => {
  const wait = Promise.withResolvers();
  let first = true;
  const { send, prompts, replies, response, finish, result } = await session({
    answer: () => {
      if (first) {
        first = false;
        return wait.promise;
      }
      return true;
    },
  });
  const item = { id: "item", type: "fileChange", changes };
  send("item/started", { turnId: "other", item });
  send(patch, {}, 1);
  send("item/started", { item });
  send(patch, { grantRoot: cwd }, 2);
  send(patch, {}, 3);
  assert.match(prompts[0].details, /a.txt.*b.txt.*-old\n\+new/s);
  send("item/fileChange/patchUpdated", {
    changes: [{ ...changes[0], diff: "+edited" }],
  });
  assert.ok(prompts[0].signal.aborted);
  wait.resolve(true);
  send(patch, {}, 4);
  await tick();
  assert.match(prompts[1].details, /\+edited/);
  send("item/completed", { item });
  send(patch, {}, 5);
  assert.equal(replies.length, 5);
  for (const id of [1, 2, 3, 5]) assert.deepEqual(response(id), denied);
  assert.deepEqual(response(4), accepted);
  finish();
  await result;
});

test("a parallel request cannot consume an answer, a server-resolved request cannot approve late", async () => {
  const wait = Promise.withResolvers();
  const { send, prompts, replies, finish, result } = await session({
    answer: () => wait.promise,
  });
  send(command, { command: "echo ok" }, 0);
  send(command, { command: "echo second" }, 1);
  send("serverRequest/resolved", { turnId: "other", requestId: 0 });
  assert.ok(!prompts[0].signal.aborted);
  send("serverRequest/resolved", { turnId: undefined, requestId: 0 });
  assert.ok(prompts[0].signal.aborted);
  wait.resolve(true);
  await tick();
  assert.equal(prompts.length, 1);
  assert.deepEqual(replies, [{ id: 1, result: denied }]);
  finish();
  await result;
});

test("abort, timeout and disconnect remove pending interactions even if the UI never replies", async () => {
  for (const stop of ["abort", "timeout", "disconnect"]) {
    const wait = Promise.withResolvers();
    const { send, prompts, replies, result, controller, rpc, calls } =
      await session({
        answer: () => wait.promise,
        turnMs: stop === "timeout" ? 50 : 2000,
      });
    send(command, { command: "echo ok" }, 0);
    if (stop === "abort") controller.abort();
    if (stop === "disconnect") rpc.close();
    await assert.rejects(result, /stopped|timed out|disconnected/);
    assert.ok(prompts[0].signal.aborted);
    assert.equal(rpc.listenerCount("interaction"), 0);
    wait.resolve(true);
    await tick();
    assert.ok(replies.every((r) => r.result.decision === "decline"));
    if (stop !== "disconnect")
      assert.deepEqual(calls.at(-1), {
        method: "turn/interrupt",
        params: { threadId, turnId },
      });
  }
});

test("async answers steer only the active turn, never replay an uncertain steer", async () => {
  for (const steerError of [false, true]) {
    const { send, prompts, calls, result, finish } = await session({
      answer: () => ["Red"],
      steerError,
    });
    send("item/completed", { threadId: "other", item: card });
    send("item/completed", { turnId: "other", item: card });
    send("item/completed", { item: card });
    await tick();
    send("item/completed", { item: card });
    finish();
    if (steerError) await assert.rejects(result, /uncertain steer/);
    else assert.equal(await result, "done");
    assert.equal(prompts.length, 1);
    const steer = calls.filter((c) => c.method === "turn/steer");
    assert.equal(steer.length, 1);
    assert.equal(steer[0].params.expectedTurnId, turnId);
    assert.equal(steer[0].params.threadId, threadId);
    assert.match(steer[0].params.input[0].text, /Red/);
    assert.equal(calls.filter((c) => c.method === "turn/start").length, 1);
  }
});

test("a late answer can start one follow-up only after successful completion", async () => {
  for (const status of ["completed", "failed"]) {
    const wait = Promise.withResolvers();
    const { send, calls, finish, result, response } = await session({
      answer: () => wait.promise,
    });
    send("item/completed", { item: card });
    finish(turnId, status);
    wait.resolve(["Blue"]);
    if (status === "failed") await assert.rejects(result, /failed/);
    await tick();
    const starts = calls.filter((c) => c.method === "turn/start");
    assert.equal(starts.length, status === "completed" ? 2 : 1);
    if (status === "completed") {
      assert.equal(starts[1].params.threadId, threadId);
      assert.match(starts[1].params.input[0].text, /Blue/);
      assert.doesNotMatch(starts[1].params.input[0].text, /do it/);
      send(command, { command: "echo stale" }, 5);
      assert.deepEqual(response(5), denied);
      finish("turn-2");
      assert.equal(await result, "done");
    }
  }
});
