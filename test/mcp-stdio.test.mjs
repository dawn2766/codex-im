import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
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
