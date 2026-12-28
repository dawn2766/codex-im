import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  weixinChannel,
  weixinWindow,
} from "../plugins/codex-im/src/weixin.mjs";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { version } from "../plugins/codex-im/src/version.mjs";

const key = Buffer.from("0123456789abcdef");
const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const encrypt = (bytes) => {
  const cipher = createCipheriv("aes-128-ecb", key, null);
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
};
const file = (ticket) => ({
  type: 4,
  file_item: {
    file_name: "quoted.pdf",
    len: String(pdf.length),
    md5: createHash("md5").update(pdf).digest("hex"),
    media: {
      full_url: "https://novac2c.cdn.weixin.qq.com/c2c/" + ticket,
      aes_key: Buffer.from(key.toString("hex")).toString("base64"),
    },
  },
});

async function receive(t, messages) {
  const stop = new AbortController();
  const updates = [];
  const downloads = [];
  const channel = weixinChannel(
    { owner: "owner", token: "fixture", base: "https://ilinkai.weixin.qq.com" },
    {
      async fetcher(url, init) {
        if (url.endsWith("/getupdates"))
          return Response.json({ msgs: messages, get_updates_buf: "next" });
        assert.equal(init.method, "GET");
        assert.equal(init.redirect, "error");
        assert.equal(init.credentials, "omit");
        downloads.push(url);
        return new Response(encrypt(pdf));
      },
    },
  );
  await channel.listen((message) => updates.push(message), stop.signal, {
    data: {},
    async update(patch) {
      this.data = { ...this.data, ...patch };
      stop.abort();
    },
  });
  t.after(() => stop.abort());
  return { updates, downloads, channel };
}

const base = (item_list, message_id) => ({
  message_type: 1,
  from_user_id: "owner",
  context_token: "context",
  create_time_ms: Date.now(),
  message_id,
  item_list,
});
const text = (body, ref_msg) => ({
  type: 1,
  text_item: { text: body },
  ref_msg,
});

function localBridge(t, service) {
  const stop = new AbortController(),
    turns = [],
    replies = [];
  const store = {
    data: { identity: service.identity },
    async update(patch) {
      Object.assign(
        this.data,
        typeof patch === "function" ? patch(this.data) : patch,
      );
    },
  };
  service.send = async (body, ctx) => replies.push([body, ctx]);
  const bridge = new Bridge({
    signal: stop.signal,
    store,
    service,
    workspace: process.cwd(),
    codex: {
      async run(_id, question, _save, _signal, opts, files) {
        turns.push({ question, opts, files });
        return "done";
      },
    },
  });
  t.after(async () => {
    stop.abort();
    await bridge.active;
    await bridge.jobs.close();
  });
  return { bridge, turns, replies, store };
}

test("a WeChat burst takes one turn and a shared media budget with the final voice caption", async (t) => {
  const { channel, updates, downloads } = await receive(t, [
    base([file("a")], "a"),
    base([file("b")], "b"),
    {
      ...base([{ type: 3, voice_item: { text: "比较两份文件" } }], "caption"),
      context_token: "latest",
    },
  ]);
  const { bridge, turns, replies, store } = localBridge(t, channel);
  await bridge.accept(updates[0]);
  await bridge.accept(updates[0]);
  await bridge.accept(updates[1]);
  assert.deepEqual(downloads, []);
  await bridge.accept(updates[2]);
  await bridge.active;
  assert.equal(turns.length, 1);
  assert.equal(turns[0].question, "比较两份文件");
  assert.equal(turns[0].opts.referenceOnly, true);
  assert.equal(turns[0].files.length, 2);
  assert.equal(downloads.length, 2);
  for (const f of turns[0].files)
    await assert.rejects(readFile(f.path), { code: "ENOENT" });
  assert.deepEqual(store.data.seen, ["a", "b", "caption"]);
  assert.deepEqual(replies, [["done", "latest"]]);
});

test("WeChat single attachment expires into a normal turn, and /stop cancels pending downloads", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const { channel, updates, downloads } = await receive(t, [
    base([file("single")], "1"),
    base([file("cancel")], "2"),
    base([text("/stop")], "3"),
  ]);
  const { bridge, turns, replies } = localBridge(t, channel);
  await bridge.accept(updates[0]);
  t.mock.timers.tick(2999);
  assert.equal(downloads.length, 0);
  t.mock.timers.tick(1);
  await bridge.active;
  assert.equal(turns.length, 1);
  await bridge.accept(updates[1]);
  await bridge.accept(updates[2]);
  await bridge.active;
  assert.equal(downloads.length, 1);
  assert.match(replies.at(-1)[0], /中断/);
  assert.equal(bridge.busy, false);
});

test("WeChat bursts refuse a tenth attachment before downloading and do not absorb commands", async (t) => {
  const { channel, updates, downloads } = await receive(t, [
    base(
      Array.from({ length: 9 }, () => file("first")),
      "first",
    ),
    base([file("last")], "last"),
    base([text("/status")], "status"),
  ]);
  const { bridge, turns, replies } = localBridge(t, channel);
  await bridge.accept(updates[0]);
  await bridge.accept(updates[1]);
  await bridge.active;
  await bridge.accept(updates[2]);
  assert.equal(downloads.length + turns.length, 0);
  assert.match(replies[0][0], /9 个附件/);
  assert.match(replies[1][0], /24 小时回复窗口预计至/);
});

test("iLink uses the Tencent adapter version and a local, advisory contact window", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let body;
  const channel = weixinChannel(
    { owner: "me", token: "fixture" },
    {
      fetcher: async (_url, init) => {
        body = JSON.parse(init.body);
        return Response.json({ ret: 0 });
      },
    },
  );
  const at = Date.now();
  assert.equal(weixinWindow(undefined), null);
  assert.equal(weixinWindow(at + 1), null);
  assert.equal(weixinWindow(at).expired, false);
  t.mock.timers.tick(86400000);
  assert.equal(weixinWindow(at).expired, true);
  assert.match(channel.pushStatus(undefined, undefined, at), /可能已过/);
  await channel.send("hello", "context");
  assert.equal(
    body.base_info.channel_version,
    "3.0.0-beta-1/codex-im-" + version,
  );
});

test("WeChat references carry selected text only when the provider's quote hash agrees", async (t) => {
  const original = "前缀相同，前缀相同，引用选段在这里，尾部";
  const partial_text = {
    start: "前缀",
    startindex: 1,
    end: "尾部",
    endindex: 0,
    quotemd5: createHash("md5")
      .update("前缀相同，引用选段在这里，尾部")
      .digest("hex"),
  };
  const { updates } = await receive(t, [
    base(
      [text("解释这一段", { message_item: text(original), partial_text })],
      "1",
    ),
    base(
      [
        text("解释这一段", {
          message_item: text(original),
          partial_text: { ...partial_text, quotemd5: "wrong" },
        }),
      ],
      "2",
    ),
  ]);
  assert.equal(updates[0].text, "解释这一段");
  assert.equal(updates[0].quote, "前缀相同，引用选段在这里，尾部");
  assert.match(updates[1].quote, /未能定位/);
});

test("WeChat uses quoted files as a lazy attachment only when the current message has none", async (t) => {
  const quoted = file("quoted");
  const direct = file("direct");
  const { updates, downloads } = await receive(t, [
    base(
      [
        text("请读这份引用附件", {
          title: "上条文件",
          message_item: quoted,
        }),
        text("整理成摘要", {
          title: "上条文件",
          message_item: quoted,
        }),
      ],
      "quote-only",
    ),
    base(
      [text("请读当前文件", { message_item: quoted }), direct],
      "direct-and-quote",
    ),
  ]);
  assert.equal(updates.length, 2);
  assert.match(updates[0].quote, /引用文件见附件/);
  assert.equal(typeof updates[0].loadAttachments, "function");
  assert.match(updates[1].quote, /引用文件未附原件/);
  assert.equal(typeof updates[1].loadAttachments, "function");
  assert.deepEqual(downloads, []);
  for (const message of updates) {
    const { files, cleanup } = await message.loadAttachments();
    try {
      assert.equal(files.length, 1);
      assert.deepEqual(await readFile(files[0].path), pdf);
    } finally {
      await cleanup();
    }
  }
  assert.deepEqual(
    downloads.map((url) => new URL(url).pathname),
    ["/c2c/quoted", "/c2c/direct"],
  );
});

test("WeChat falls back to an inline item ID when the message ID is omitted", async (t) => {
  const { updates } = await receive(t, [
    base([
      text("你好"),
      { type: 3, msg_id: "voice-message-2", voice_item: { text: "口述补充" } },
    ]),
  ]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, "voice-message-2");
  assert.equal(updates[0].text, "你好\n语音转写：口述补充");
  assert.ok(Number.isFinite(updates[0].receivedAt));
});

test("stopping in a WeChat batch keeps the cursor for unconsumed messages", async () => {
  const batch = {
    msgs: [base([text("first")], "1"), base([text("second")], "2")],
    get_updates_buf: "after",
  };
  const channel = weixinChannel(
    { owner: "owner", token: "fixture" },
    { fetcher: async () => Response.json(batch) },
  );
  const stop = new AbortController();
  const seen = [];
  const store = {
    data: { cursor: "before" },
    async update(patch) {
      Object.assign(this.data, patch);
    },
  };
  await channel.listen((m) => {
    seen.push(m.id);
    stop.abort();
  }, stop.signal, store);
  assert.deepEqual(seen, ["1"]);
  assert.equal(store.data.cursor, "before");
});

test("WeChat keeps a 64-bit inline message ID when it arrives as a JSON number", async () => {
  const stop = new AbortController();
  const expected = "9233372036854775811";
  const channel = weixinChannel(
    { owner: "owner", token: "fixture", base: "https://ilinkai.weixin.qq.com" },
    {
      async fetcher(url) {
        assert.ok(url.endsWith("/getupdates"));
        return new Response(
          JSON.stringify({
            msgs: [
              base([
                { type: 1, msg_id: expected, text_item: { text: "保留编号" } },
              ]),
            ],
            get_updates_buf: "next",
          }).replace('"msg_id":"' + expected + '"', '"msg_id":' + expected),
        );
      },
    },
  );
  const updates = [];
  await channel.listen((message) => updates.push(message), stop.signal, {
    data: {},
    update: () => stop.abort(),
  });
  assert.equal(updates[0].id, expected);
});
