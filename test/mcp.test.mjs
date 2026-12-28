import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import { FILE_TRANSFER_MS } from "../plugins/codex-im/src/files.mjs";

test("MCP leaves time for snapshot selection and final delivery around a large upload", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../plugins/codex-im/.mcp.json", import.meta.url)),
  );
  const timeout = manifest.mcpServers["codex-im"].tool_timeout_sec;
  assert.ok(timeout * 1000 >= FILE_TRANSFER_MS + 60_000);
});

const invoke = (api, name, args) =>
  handle(
    { id: 1, method: "tools/call", params: { name, arguments: args } },
    api,
  );

test("notify_file only requests a preview for an explicit valid image format", async () => {
  const sent = [];
  const api = { notifyFile: (...args) => sent.push(args) };
  const args = { channel: "weixin", path: "print.png" };
  await invoke(api, "notify_file", { ...args, format: "file" });
  await invoke(api, "notify_file", { ...args, format: "image" });
  assert.equal((await invoke(api, "notify_file", { ...args, format: "IMAGE" })).error.code, -32602);
  assert.deepEqual(sent, [
    ["weixin", "print.png"],
    ["weixin", "print.png", { image: true }],
  ]);
});

for (const [name, method, field, value] of [
  ["notify", "notify", "text", "Done"],
  ["notify_file", "notifyFile", "path", "report.pdf"],
]) {
  test(`${name} defaults to QQ only when channel is omitted`, async () => {
    const { result } = await handle({ id: 1, method: "tools/list" });
    const { inputSchema } = result.tools.find((tool) => tool.name === name);
    assert.deepEqual(inputSchema.required, [field]);
    assert.equal(inputSchema.properties.channel.default, "qq");
    const sent = [];
    const api = {
      async [method](...args) {
        sent.push(args);
        return "accepted";
      },
    };
    for (const args of [{}, { channel: "qq" }, { channel: "weixin" }]) {
      const response = await invoke(api, name, { [field]: value, ...args });
      assert.equal(response.result.content[0].text, "accepted");
    }
    assert.deepEqual(sent, [
      ["qq", value],
      ["qq", value],
      ["weixin", value],
    ]);
  });

  test(`${name} rejects invalid destinations without dispatch`, async () => {
    const sent = [];
    const api = { [method]: (...args) => sent.push(args) };
    const invalid = [
      null, undefined, false, 0, "", " ", "wechat", "both", "QQ", [], {},
    ];
    for (const fields of [
      ...invalid.map((channel) => ({ channel })),
      { recipient: "other" },
      { route: "dot-only" },
      { alias: "group" },
    ]) {
      const res = await invoke(api, name, { [field]: value, ...fields });
      assert.equal(res.error.code, -32602);
    }
    assert.equal((await invoke(api, name, {})).error.code, -32602);
    assert.deepEqual(sent, []);
  });

  test(`${name} never switches channels on failure`, async () => {
    const attempted = [];
    const api = {
      async [method](channel) {
        attempted.push(channel);
        throw Error("delivery failed");
      },
    };
    for (const args of [{}, { channel: "weixin" }]) {
      const response = await invoke(api, name, { [field]: value, ...args });
      assert.equal(response.result.isError, true);
    }
    assert.deepEqual(attempted, ["qq", "weixin"]);
  });
}
