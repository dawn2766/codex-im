import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridge, makeStore } from "../plugins/codex-im/src/bridge.mjs";
import { defaultWorkspace } from "../plugins/codex-im/src/config.mjs";
import { readExport } from "../plugins/codex-im/src/files.mjs";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import { notifyFile } from "../plugins/codex-im/src/services.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";
import { createGroupRouter } from "../plugins/codex-im/src/qq-groups.mjs";

async function isolate(t) {
  const root = await mkdtemp(join(tmpdir(), "codex-im-routing-"));
  const env = { CODEX_HOME: ".codex", CODEX_IM_HOME: "private" };
  for (const [key, dir] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = join(root, dir);
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = defaultWorkspace();
  await mkdir(workspace, { recursive: true });
  return workspace;
}

for (const channel of ["qq", "weixin"]) {
  test(
    channel +
      " keeps local turns and approved DM exports separate from Dot across restart",
    async (t) => {
      const workspace = await isolate(t);
      const cfg = { workspace };
      const path = "成果.pdf";
      const bytes = Buffer.from("%PDF-1.7\nfixture");
      await writeFile(join(workspace, path), bytes);
      const local = [],
        events = [],
        files = [];
      const service = {
        owner: "owner",
        identity: channel + ":bot:owner",
        async send() {},
        async sendFile(file, context, _, options) {
          files.push({ file, context, proactive: !!options?.proactive });
        },
      };
      const settings = {
        permission: "workspace-write",
        model: "local-model",
        effort: "high",
        prompt: "private identity",
      };
      const start = async () =>
        new Bridge({
          ...settings,
          service,
          store: await makeStore(channel, service.identity),
          codex: {
            async run(
              thread,
              text,
              remember,
              _,
              { interact, onSteer, allowApprovals, ...options },
            ) {
              local.push({
                thread,
                text,
                options,
                questions: typeof interact,
                followUps: typeof onSteer,
                allowApprovals,
              });
              if (!thread) await remember("local-thread");
              return "done";
            },
          },
          dot: { send: async (...args) => events.push(args) },
          prepareFile: (request) => readExport(cfg, channel, request),
        });
      let bridge = await start();
      const receive = async (id, text) => {
        await bridge.accept({ sender: service.owner, id, reply: id, text });
        await bridge.active;
      };
      await receive("1", "start local");
      await receive("2", "/permission read");
      await receive("3", "/engine dot");
      bridge = await start();
      await receive("4", "/prompt changed");
      await receive("5", "/file " + path);
      await receive("6", "only Dot");
      await receive("6", "only Dot");
      assert.equal(files.length, 0);
      assert.deepEqual(events, [["only Dot", "6"]]);

      // An explicitly authorized local MCP export stays on the bound DM even
      // when ordinary incoming text on that channel is routed to Dot.
      const api = {
        notifyFile: (name, request) =>
          notifyFile(name, request, {
            cfg,
            serviceFactory: async () => service,
          }),
      };
      const invoke = (args) =>
        handle(
          {
            id: 1,
            method: "tools/call",
            params: {
              name: "notify_file",
              arguments: { channel, path, ...args },
            },
          },
          api,
        );
      assert.ok((await invoke({ alias: "group" })).error);
      assert.ok((await invoke({ path: "../outside.pdf" })).result.isError);
      assert.equal((await invoke({})).result.isError, undefined);
      await receive("7", "/engine codex");
      await receive("8", "/file " + path);
      await receive("9", "resume local");
      assert.deepEqual(files, [
        {
          file: { name: path, bytes },
          context: channel === "weixin" ? "6" : undefined,
          proactive: true,
        },
        { file: { name: path, bytes }, context: "8", proactive: false },
      ]);
      assert.deepEqual(local, [
        {
          text: "start local",
          thread: undefined,
          options: settings,
          questions: "function",
          followUps: "function",
          allowApprovals: false,
        },
        {
          text: "resume local",
          thread: "local-thread",
          options: { ...settings, permission: "read-only" },
          questions: "function",
          followUps: "function",
          allowApprovals: false,
        },
      ]);
      assert.equal(events.length, 1);
    },
  );
}

test("engine overrides stay channel-local and expire with the local routing revision", async (t) => {
  await isolate(t);
  const calls = [];
  const receive = async (channel, id, text, engineEpoch = "initial") => {
    const bridge = new Bridge({
      engineEpoch,
      store: await makeStore(channel, channel + ":bot:owner"),
      service: { owner: "owner", async send() {} },
      dot: { send: async (body) => calls.push([channel, "dot", body]) },
      codex: {
        async run(_, body) {
          calls.push([channel, "codex", body]);
          return "ok";
        },
      },
    });
    await bridge.accept({ sender: "owner", id, reply: id, text });
    await bridge.active;
  };
  await receive("qq", "1", "/engine dot");
  await receive("weixin", "1", "same receipt ID");
  await receive("qq", "2", "mobile choice");
  await receive("weixin", "2", "/engine dot");
  await receive("qq", "3", "desktop reset", "updated");
  await receive("weixin", "3", "unchanged choice");
  assert.deepEqual(calls, [
    ["weixin", "codex", "same receipt ID"],
    ["qq", "dot", "mobile choice"],
    ["qq", "codex", "desktop reset"],
    ["weixin", "dot", "unchanged choice"],
  ]);
});

test("Dot refuses QQ attachments and the isolated group rejects private PDFs with their captions", async (t) => {
  const workspace = await isolate(t);
  const qq = {
    appId: "app",
    owner: "owner",
    engine: "dot",
    groups: [{ id: "g1", members: ["owner"] }],
  };
  const signal = new AbortController().signal;
  const events = [],
    turns = [],
    replies = [],
    requests = [];
  const message = {
    kind: "c2c",
    senderId: qq.owner,
    timestamp: new Date().toISOString(),
    attachments: [{ filename: "private.pdf", url: "https://example.invalid/" }],
  };
  const group = {
    ...message,
    kind: "group",
    rawEventType: "GROUP_AT_MESSAGE_CREATE",
    groupOpenid: "g1",
  };
  let dispatch;
  const sdk = qqChannel(qq, {
    secret: "test",
    fetcher: async (url) => {
      requests.push(url);
      throw Error("No network in this fixture");
    },
    factory: () => ({
      on(name, cb) {
        if (name === "message") dispatch = cb;
      },
      async start() {
        await dispatch({}, { ...message, messageId: "file", content: "" });
        await dispatch({}, { ...message, messageId: "same", content: "DM" });
        await dispatch({}, { ...group, messageId: "same", content: "group" });
        for (const content of [
          "/engine codex",
          "/file private.pdf",
          "/dot private",
        ])
          await dispatch({}, { ...group, messageId: content, content });
      },
      stop() {},
    }),
  });
  const store = await makeStore("qq", sdk.identity);
  const service = {
    owner: sdk.owner,
    async send() {},
    replyGroup: async (m) => replies.push(m.id),
  };
  const bridge = new Bridge({
    service,
    store,
    signal,
    engine: qq.engine,
    dot: { send: async (...args) => events.push(args) },
  });
  const groups = createGroupRouter({
    cfg: { workspace, qq },
    service,
    store,
    signal,
    verifyConfig: async () => true,
    factory: async () => ({
      async run(id, text) {
        turns.push({ id, text });
        return "ok";
      },
      close() {},
    }),
  });
  t.after(() => groups.close());
  await sdk.listen(
    (m) => (m.group ? groups.accept(m) : bridge.accept(m)),
    signal,
  );
  await Promise.all([groups.pending, bridge.active]);
  assert.deepEqual(requests, []);
  assert.deepEqual(events, []);
  assert.deepEqual(turns, []);
  assert.deepEqual(replies, [
    "same",
    "/engine codex",
    "/file private.pdf",
    "/dot private",
  ]);
  assert.deepEqual(store.data.seen, ["file", "same"]);
  assert.equal(store.data.groupSeen.length, 4);
  assert.equal(bridge.engine, "dot");
});

test("iLink preserves private attachments with or without captions and skips rooms", async () => {
  const stop = new AbortController();
  const file = { type: 4, file_item: { file_name: "private.pdf" } };
  const text = { type: 1, text_item: { text: "caption" } };
  const base = {
    message_type: 1,
    from_user_id: "owner",
    context_token: "ctx",
    create_time_ms: Date.now(),
    item_list: [file, text],
  };
  const calls = [],
    received = [];
  const auth = { bot: "bot", owner: "owner", token: "fixture" };
  const channel = weixinChannel(auth, {
    fetcher: async (url) => {
      calls.push(new URL(url).pathname);
      if (calls.length > 1) stop.abort();
      return Response.json({
        msgs: [
          { ...base, message_id: 1, room_id: "room" },
          { ...base, message_id: 2, item_list: [file] },
          { ...base, message_id: 3 },
        ],
        get_updates_buf: "next",
      });
    },
  });
  await channel.listen((m) => received.push(m), stop.signal, {
    data: {},
    update: async () => stop.abort(),
  });
  assert.deepEqual(calls, ["/ilink/bot/getupdates"]);
  assert.ok(received.every((m) => typeof m.loadAttachments === "function"));
  assert.deepEqual(
    received.map(({ id, sender, text, reply }) => ({
      id,
      sender,
      text,
      reply,
    })),
    [
      { id: "2", sender: "owner", text: "", reply: "ctx" },
      { id: "3", sender: "owner", text: "caption", reply: "ctx" },
    ],
  );
});
