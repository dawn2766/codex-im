import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setImmediate as flush } from "node:timers/promises";
import { serve } from "../plugins/codex-im/src/mcp.mjs";

function session(api) {
  const input = new PassThrough();
  const replies = [];
  const done = serve(
    input,
    {
      write: (line) => replies.push(JSON.parse(line)),
    },
    api,
  );
  const send = (m) =>
    input.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  return {
    input,
    replies,
    send,
    call: (id, name, args) =>
      send({ id, method: "tools/call", params: { name, arguments: args } }),
    cancel: (requestId) =>
      send({ method: "notifications/cancelled", params: { requestId } }),
    async close() {
      input.end();
      await done;
    },
  };
}

test("MCP keeps control requests responsive during uploads and cancels active and queued sends", async () => {
  const started = Promise.withResolvers();
  const sent = [];
  const s = session({
    notifyFile(channel, file, { signal }) {
      started.resolve(signal);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    },
    notify(channel, text) {
      sent.push(text);
      return "ok";
    },
    status: () => ({ ready: true }),
  });
  s.call("upload", "notify_file", { path: "movie.mp4" });
  const signal = await started.promise;
  s.call(0, "notify", { text: "skip" });
  s.call(1, "notify", { text: "keep" });
  s.send({ id: 2, method: "ping" });
  s.call(3, "status", {});
  s.cancel(0);
  s.cancel("upload");
  await s.close();
  assert.ok(signal.aborted);
  assert.deepEqual(sent, ["keep"]);
  assert.deepEqual(
    s.replies.map((r) => r.id),
    [2, 3, 1],
  );
  assert.deepEqual(JSON.parse(s.replies[1].result.content[0].text), {
    ready: true,
  });
});

test("MCP drops notifications and rejects malformed requests before tool dispatch", async () => {
  const sent = [];
  const s = session({ notify: (_, text) => sent.push(text) });
  const request = {
    method: "tools/call",
    params: { name: "notify", arguments: { text: "skip" } },
  };
  s.input.write("{\n");
  s.send(request);
  s.send({ ...request, id: 1, jsonrpc: "1.0" });
  for (const id of [null, {}, [], false, 1.5]) s.send({ ...request, id });
  s.send({ method: "ping", id: 0 });
  await s.close();
  assert.deepEqual(sent, []);
  assert.equal(s.replies[0].error.code, -32700);
  assert.equal(s.replies.length, 8);
  for (const reply of s.replies.slice(1, -1))
    assert.equal(reply.error.code, -32600);
  assert.equal(s.replies.at(-1).id, 0);
});

test("ask_owner validates scope and intent, keeps sends responsive and cancels on disconnect", async () => {
  const requested = [];
  const s = session({
    async askOwner(channel, prompt, { signal }) {
      requested.push({ channel, prompt, signal });
      if (prompt.kind === "confirm") return { status: "declined" };
      await new Promise((resolve) =>
        signal.addEventListener("abort", resolve, { once: true }),
      );
      return { status: "cancelled" };
    },
    notify: () => "sent",
  });
  const question = { kind: "question", text: "name?" };
  for (const [i, extra] of [
    { channel: "group" },
    { kind: "approve" },
    { kind: undefined },
    { id: "1" },
    { text: "x".repeat(1201) },
  ].entries())
    s.call(i, "ask_owner", { ...question, ...extra });
  s.call(5, "ask_owner", question);
  s.call(6, "notify", { text: "ok" });
  s.call(7, "ask_owner", {
    kind: "confirm",
    text: "Use blue?",
    channel: "weixin",
  });
  await flush();
  assert.equal(requested.length, 2);
  assert.deepEqual(
    requested.map((r) => r.channel),
    ["qq", "weixin"],
  );
  assert.deepEqual(requested[0].prompt, question);
  assert.equal(s.replies.filter((r) => r.error?.code === -32602).length, 5);
  assert.equal(
    s.replies.find((r) => r.id === 6).result.content[0].text,
    "sent",
  );
  assert.equal(
    JSON.parse(s.replies.find((r) => r.id === 7).result.content[0].text).status,
    "declined",
  );
  s.cancel(5);
  s.call(8, "ask_owner", question);
  await s.close();
  assert.ok(requested[0].signal.aborted);
  assert.ok(requested[2].signal.aborted);
  assert.equal(s.replies.length, 7);
});
