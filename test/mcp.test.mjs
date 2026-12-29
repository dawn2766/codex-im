import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import { FILE_TRANSFER_MS } from "../plugins/codex-im/src/files.mjs";
import { ApiError } from "../plugins/codex-im/src/net.mjs";

test("MCP allows the longest local task to wait for the owner and covers large uploads", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../plugins/codex-im/.mcp.json", import.meta.url)),
  );
  const timeout = manifest.mcpServers["codex-im"].tool_timeout_sec;
  assert.ok(timeout >= 180 * 60);
  assert.ok(timeout * 1000 >= FILE_TRANSFER_MS + 60_000);
});

const invoke = (api, name, args) =>
  handle(
    { id: 1, method: "tools/call", params: { name, arguments: args } },
    api,
  );

test("MCP reports local preview failures without exposing arbitrary errors", async () => {
  const { validatePreview, validateVideo } =
    await import("../plugins/codex-im/src/inbound.mjs");
  const { result } = await handle({ id: 1, method: "tools/list" });
  const file = result.tools.find((tool) => tool.name === "notify_file");
  assert.match(file.inputSchema.properties.format.description, /30 MB on QQ/);
  const truncated = Buffer.from("89504e470d0a1a0a0000", "hex");
  for (const [path, bytes, format, validate, expected] of [
    ["bad.png", truncated, "image", validatePreview, /附件格式/],
    ["bad.mp4", Buffer.from("broken"), "video", validateVideo, /MP4/],
  ]) {
    const response = await invoke(
      { notifyFile: (channel) => validate({ name: path, bytes }, channel) },
      "notify_file",
      { path, format },
    );
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, expected);
  }
  const hidden = await invoke(
    {
      notifyFile() {
        throw Object.assign(Error("private"), { publicMessage: "private" });
      },
    },
    "notify_file",
    { path: "example.png", format: "image" },
  );
  assert.doesNotMatch(hidden.result.content[0].text, /private/);
});

test("MCP distinguishes WeChat access errors, throttling and server failures", async () => {
  for (const [status, hint] of [
    [401, /绑定和授权/],
    [403, /绑定和授权/],
    [429, /频繁/],
    [503, /服务暂时异常/],
  ]) {
    const response = await invoke(
      {
        notify() {
          throw new ApiError("iLink", status, -1);
        },
      },
      "notify",
      { channel: "weixin", text: "hello" },
    );
    const message = response.result.content[0].text;
    assert.equal(response.result.isError, true);
    assert.match(message, hint);
    assert.doesNotMatch(message, /24 小时|登录已过期/);
  }
});

test("notify_file only requests a preview for an explicit valid format", async () => {
  const sent = [];
  const api = { notifyFile: (...args) => sent.push(args) };
  const args = { channel: "weixin", path: "print.png" };
  await invoke(api, "notify_file", { ...args, format: "file" });
  await invoke(api, "notify_file", { ...args, format: "image" });
  await invoke(api, "notify_file", {
    ...args,
    path: "clip.mp4",
    format: "video",
  });
  assert.equal(
    (await invoke(api, "notify_file", { ...args, format: "IMAGE" })).error.code,
    -32602,
  );
  assert.deepEqual(sent, [
    ["weixin", "print.png", {}],
    ["weixin", "print.png", { image: true }],
    ["weixin", "clip.mp4", { video: true }],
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
      ["qq", value, {}],
      ["qq", value, {}],
      ["weixin", value, {}],
    ]);
  });

  test(`${name} rejects invalid destinations without dispatch`, async () => {
    const sent = [];
    const api = { [method]: (...args) => sent.push(args) };
    const invalid = [
      null,
      undefined,
      false,
      0,
      "",
      " ",
      "wechat",
      "both",
      "QQ",
      [],
      {},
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
