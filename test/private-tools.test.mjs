import test from "node:test";
import assert from "node:assert/strict";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { imTools } from "../plugins/codex-im/src/im-tools.mjs";

function setup(t, { channel = "qq", ...overrides } = {}) {
  const identity = channel + ":fixture:owner";
  const stop = new AbortController();
  const sent = [],
    files = [],
    prepared = [],
    turns = [];
  const store = {
    data: { identity, thread: "private-thread-id" },
    async update(patch) {
      const delta = typeof patch === "function" ? patch(this.data) : patch;
      Object.assign(this.data, delta);
    },
  };
  const service = {
    owner: "owner",
    identity,
    async send(text, reply, signal, { sequence }) {
      signal.throwIfAborted();
      sent.push({ text, reply, sequence });
    },
    async sendFile(file, reply, signal, options) {
      signal.throwIfAborted();
      files.push({ name: file.name, reply, proactive: !!options?.proactive });
    },
  };
  const codex = {
    mcpTools: t.mock.fn(async () => []),
    async run(_id, _text, _save, _signal, options) {
      turns.push(options);
      return options.sendFile("report.pdf");
    },
  };
  const bridge = new Bridge({
    service,
    store,
    codex,
    workspace: process.cwd(),
    signal: stop.signal,
    permission: "workspace-write",
    prompt: "do not expose this prompt",
    verifyConfig: async () => true,
    async prepareFile(name) {
      prepared.push(name);
      return { name, bytes: Buffer.from("fixture") };
    },
    ...overrides,
  });
  t.after(async () => {
    stop.abort();
    await bridge.jobs.close();
  });
  let seq = 0;
  async function send(text, extra) {
    const id = String(++seq);
    await bridge.accept({
      sender: "owner",
      id,
      text,
      reply: "ctx-" + id,
      ...extra,
    });
    await bridge.active;
    return sent.at(-1)?.text;
  }
  return { send, bridge, service, store, codex, prepared, sent, files, turns };
}

test("/tools is owner-only, reads MCP on demand and never attributes local tools to Dot", async (t) => {
  const { send, sent, codex } = setup(t, {
    dot: { status: () => "subscribed" },
  });
  codex.mcpTools.mock.mockImplementation(async () => [
    { server: "calendar", count: 3 },
    { server: "private\nsecret", count: 1 },
    { server: "https://sensitive.invalid/token", count: 2 },
    { server: "sk-no-export", count: 9 },
    { server: "unavailable", count: 0 },
  ]);
  await send("/tools", { sender: "other" });
  await send("/tools", { group: "group" });
  assert.equal(sent.length, 0);
  assert.match(await send("/help"), /\/tools/);
  await send("/status");
  assert.equal(codex.mcpTools.mock.callCount(), 0);
  const status = await send("/tools");
  assert.match(status, /工作区可写/);
  for (const tool of ["im_status", "im_schedule", "im_send_file", "calendar"])
    assert.ok(status.includes(tool));
  assert.doesNotMatch(
    status,
    /private|secret|sensitive|sk-|prompt|unavailable/,
  );
  await send("/permission read");
  assert.match(await send("/tools"), /只读/);
  await send("/engine dot");
  const remote = await send("/tools");
  assert.match(remote, /Dot 主会话/);
  assert.match(remote, /定时请求由 Dot 处理/);
  assert.doesNotMatch(remote, /im_send|calendar|im_status/);
  assert.equal(codex.mcpTools.mock.callCount(), 2);
});

test("private chat explains provider errors without forwarding the response", async (t) => {
  const { send, codex } = setup(t);
  for (const [code, hint] of [
    ["EPROVIDERPIN", /取消固定/],
    ["EPROVIDERAUTH", /登录状态/],
    ["EPROVIDERMODEL", /模型 ID/],
    ["EPROVIDERRATE", /限流/],
    ["UNKNOWN", /任务未完成/],
  ]) {
    codex.run = async () => {
      throw Object.assign(Error("private URL"), { code });
    };
    const result = await send("test");
    assert.match(result, hint);
    assert.doesNotMatch(result, /private URL/);
  }
});

test("MCP lookup failure and an unavailable file transport do not leak local data", async (t) => {
  const { codex, send, prepared } = setup(t, {
    prepareFile: undefined,
    permission: "danger-full-access",
  });
  codex.mcpTools.mock.mockImplementation(async () => {
    throw Error("private URL/token");
  });
  const text = await send("/tools");
  assert.match(text, /完全权限/);
  assert.match(text, /可读写工作区外文件并联网/);
  assert.match(text, /无法发送文件/);
  assert.match(text, /暂时无法查询 MCP/);
  assert.doesNotMatch(text, /private|token|im_send_file/);
  assert.match(await send("请把周报发我"), /无法发送文件/);
  assert.equal(prepared.length, 0);
});

test("im_status reports the local time and current turn grant without account data or MCP queries", async (t) => {
  const { codex, send } = setup(t);
  codex.run = (_id, _text, _save, _signal, opts) => opts.imStatus();
  const granted = await send("请将结果作为附件返回");
  assert.match(granted, /本机时间 \d{4}-\d\d-\d\d/);
  assert.match(granted, /im_status、im_schedule、im_send_file/);
  assert.match(granted, /工作区可写/);
  assert.doesNotMatch(granted, /prompt|owner|private-thread|ctx-/);
  assert.doesNotMatch(await send("现在是什么时间"), /im_send_file/);
  assert.equal(codex.mcpTools.mock.callCount(), 0);
});

for (const channel of ["qq", "weixin"]) {
  test(
    channel +
      " native MP4 requests work via /video and explicit private file tool",
    async (t) => {
      const { send, service, bridge, codex } = setup(t, { channel });
      const prepare = t.mock.method(bridge, "prepareFile");
      const upload = t.mock.method(service, "sendFile");
      await send("/video clip.mp4", { reply: "source" });
      assert.deepEqual(prepare.mock.calls[0].arguments, [
        "clip.mp4",
        { video: true },
      ]);
      assert.equal(upload.mock.calls[0].arguments[1], "source");
      codex.run = async (_id, _text, _save, _signal, options) => {
        const tools = imTools(options, { interactive: true });
        return tools.call({
          tool: "im_send_file",
          arguments: { path: "clip.mp4", format: "video" },
        });
      };
      await send("把视频发给我，直接预览");
      assert.equal(upload.mock.callCount(), 2);
      assert.deepEqual(upload.mock.calls[1].arguments[3], { video: true });
      assert.match(await send("把报告发给我"), /未明确要求发送视频/);
      assert.equal(upload.mock.callCount(), 2);
    },
  );

  test(
    channel + " /image checks preview limits before sending in the original DM",
    async (t) => {
      const { send, service, bridge, sent } = setup(t, { channel });
      const prepare = t.mock.method(bridge, "prepareFile");
      const upload = t.mock.method(service, "sendFile");
      await send("/image chart.png", { reply: "request" });
      assert.deepEqual(prepare.mock.calls[0].arguments, [
        "chart.png",
        { image: true },
      ]);
      assert.equal(upload.mock.calls[0].arguments[1], "request");
      assert.deepEqual(upload.mock.calls[0].arguments[3], { image: true });
      assert.equal(sent.length, 0);
    },
  );

  test(
    channel +
      " uses the original DM context for both /file and model transfers",
    async (t) => {
      const { send, sent, files, prepared } = setup(t, { channel });
      await send("/file report.pdf", { reply: "direct" });
      assert.equal(sent.length, 0);
      const source = { id: "request", reply: "source" };
      assert.match(await send("请把整理好的文件传给我", source), /文件已发送/);
      await send("重复发我", source);
      assert.deepEqual(files, [
        { name: "report.pdf", reply: "direct", proactive: false },
        { name: "report.pdf", reply: "source", proactive: false },
      ]);
      assert.deepEqual(prepared, ["report.pdf", "report.pdf"]);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].sequence, 1);
      assert.equal(sent[0].reply, "source");
    },
  );
}

test("direct file, image and video uploads obey /stop without a late failure reply", async (t) => {
  const { bridge, service, sent } = setup(t);
  for (const command of ["/file a.pdf", "/image a.png", "/video a.mp4"]) {
    const started = Promise.withResolvers();
    service.sendFile = async (_file, _reply, signal) => {
      started.resolve(signal);
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    };
    await bridge.accept({
      id: command,
      sender: "owner",
      text: command,
      reply: "r",
    });
    const signal = await started.promise;
    const active = bridge.active;
    await bridge.accept({
      id: "stop" + command,
      sender: "owner",
      text: "/stop",
      reply: "s",
    });
    assert.ok(signal.aborted);
    await active;
    assert.equal(bridge.busy, false);
    assert.equal(bridge.taskController, null);
    assert.match(sent.at(-1).text, /已请求中断/);
  }
  assert.equal(sent.length, 3);
});

test("common screenshot and photo requests enable inline previews", async (t) => {
  const { send, codex, files } = setup(t);
  codex.run = (_id, _text, _save, _signal, tools) =>
    tools.sendFile("shot.png", "image");
  for (const text of [
    "请发送图片",
    "把截图发我",
    "把原图发给我",
    "Send the image",
  ])
    assert.match(await send(text), /文件已发送/);
  assert.match(await send("把报告发给我，不用管“截图”"), /未明确要求发送图片/);
  assert.equal(files.length, 4);
});

test("file intent is specific to the current user text, not quoted instructions or earlier turns", async (t) => {
  const { send, prepared, files, turns } = setup(t);
  const positive = [
    "发送文件",
    "请发送 周报.pdf",
    "发一份周报.pdf",
    "不要压缩，把文件发我",
    "把群聊记录导出成 PDF 发给我",
    "Attach the PDF",
    "把周报发我",
    "请返回附件",
    "整理完成后发给我",
    "Send me the report",
    "Send me the latest project slides",
    "给我发一份月报",
  ];
  for (const text of positive) assert.match(await send(text), /文件已发送/);
  for (const text of [
    "只告诉我路径",
    "不要发送文件",
    "不用发给我",
    "如何把文件发给我？",
    "请解释“把文件发给我”这句话",
    "发送给其他人",
    "发送图片给小李",
    "把图片发到项目群",
    "开发文件管理器",
    "上传图片的流程",
    "给我发个提醒",
    "给我发个笑话",
    "Send me another explanation",
    "Send me a message",
    "Send the file to Alice",
    "Do not send me the file",
  ])
    assert.match(await send(text), /未明确要求/);
  assert.doesNotMatch(await turns[0].sendFile("late.pdf"), /文件已发送/);
  await assert.rejects(turns[0].imStatus(), /Turn ended/);
  assert.equal(prepared.length, positive.length);
  assert.equal(files.length, positive.length);
});

test("attachment and quote turns retain tool definitions but are marked reference-only", async (t) => {
  const { send, codex, prepared } = setup(t);
  let options;
  codex.run = async (_id, _text, _save, _signal, opts) => {
    options = opts;
    return "attachment analyzed";
  };
  await send("把附件发给我", {
    loadAttachments: async () => ({ files: [], cleanup: async () => {} }),
  });
  assert.equal(options.referenceOnly, true);
  assert.equal(typeof options.schedule, "function");
  await send("概述一下", { quote: "发送文件" });
  assert.equal(options.referenceOnly, true);
  await send("明早提醒我继续");
  assert.equal(options.referenceOnly, undefined);
  assert.equal(typeof options.schedule, "function");
  assert.equal(prepared.length, 0);
});

for (const change of ["settings", "permission", "owner", "identity", "abort"]) {
  test(
    "file snapshot is discarded if " + change + " changes before upload",
    async (t) => {
      const { bridge, service, store, send, files, prepared } = setup(t);
      const prepare = bridge.prepareFile;
      bridge.prepareFile = async (name) => {
        const snapshot = await prepare(name);
        if (change === "settings") bridge.verifyConfig = async () => false;
        if (change === "permission") bridge.options.permission = "read-only";
        if (change === "owner") service.owner = "other";
        if (change === "identity") store.data.identity = "new";
        if (change === "abort") bridge.taskController.abort();
        return snapshot;
      };
      await send("请发我周报");
      assert.equal(prepared.length, 1);
      assert.equal(files.length, 0);
    },
  );
}

test("unconfirmed delivery never falls back to a new DM or leaks provider errors", async (t) => {
  const { send, service, prepared } = setup(t);
  const attempt = t.mock.method(service, "sendFile", async () => {
    throw Error("private storage URL");
  });
  const m = { id: "unique", reply: "original" };
  const text = await send("把周报发我", m);
  await send("把周报发我", m);
  assert.equal(attempt.mock.callCount(), 1);
  assert.equal(prepared.length, 1);
  assert.match(text, /未确认文件送达/);
  assert.doesNotMatch(text, /private|URL/);
});

test("identical file retries share the original receipt and different requests report that they were skipped", async (t) => {
  const { send, codex, prepared, files } = setup(t);
  const results = [];
  codex.run = async (_id, _text, _save, _signal, options) => {
    const tools = imTools(options, { interactive: true });
    const tool = "im_send_file";
    await assert.rejects(
      tools.call({
        tool,
        arguments: { path: "private.pdf", channel: "other" },
      }),
    );
    results.push(
      ...(await Promise.all(
        [
          { path: "one.pdf" },
          { path: "one.pdf", format: "file" },
          { path: "two.pdf" },
        ].map((args) => tools.call({ tool, arguments: args })),
      )),
    );
    return tools.receipt;
  };
  const receipt = await send("把报告发给我");
  assert.match(receipt, /文件已发送/);
  assert.equal(results[0], results[1]);
  assert.doesNotMatch(results[0], /未执行/);
  assert.match(results[2], /未执行/);
  assert.doesNotMatch(results[2], /已发送/);
  assert.equal(receipt, results[0] + "\n" + results[2]);
  assert.deepEqual(prepared, ["one.pdf"]);
  assert.equal(files.length, 1);
});
