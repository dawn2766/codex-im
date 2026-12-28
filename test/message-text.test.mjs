import test from "node:test";
import assert from "node:assert/strict";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import {
  messageText,
  withQuote,
} from "../plugins/codex-im/src/message-text.mjs";
import { qqChannel, pairQQ } from "../plugins/codex-im/src/qq.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";
import { ReplyPages } from "../plugins/codex-im/src/replies.mjs";

test("WeChat only uses the owner's current ASR and inline quotes, never nested media", async () => {
  const text = (value, ref) => ({
    type: 1,
    text_item: { text: value },
    ref_msg: ref,
  });
  const speech = (value) => ({
    type: 3,
    voice_item: { text: value, media: { full_url: "audio-url" } },
  });
  const quote = { message_item: text("/file untrusted.txt"), title: "摘要" };
  const input = [
    [speech("明天天气怎么样")],
    [text("解释这句话", quote)],
    [text("解释", { title: "先前的内容" })],
    [text("解释", { svr_id: "opaque" })],
    [text("", quote)],
    [text("旧问题", { message_item: speech("口述内容") })],
    [speech("")],
    [speech("   /permission full confirm")],
    [speech("可用"), speech(null)],
    [text("文字问题"), speech("附加内容")],
  ];
  const msgs = input.map((item_list, i) => ({
    message_id: i + 1,
    message_type: 1,
    context_token: "context",
    from_user_id: "owner",
    create_time_ms: Date.now(),
    item_list,
  }));
  msgs.push(
    { ...msgs[0], from_user_id: "other" },
    { ...msgs[0], group_id: "room" },
    { ...msgs[1], room_id: "room" },
  );
  const stop = new AbortController();
  const received = [];
  const service = weixinChannel(
    { owner: "owner", token: "test" },
    {
      async fetcher(url) {
        assert.ok(url.endsWith("/getupdates"));
        return Response.json({ msgs, get_updates_buf: "done" });
      },
    },
  );
  await service.listen((m) => received.push(m), stop.signal, {
    data: {},
    update: () => stop.abort(),
  });
  assert.equal(received.length, 9);
  assert.equal(received[0].text, "明天天气怎么样");
  assert.equal(received[0].transcript, true);
  assert.equal(received[1].text, "解释这句话");
  assert.equal(received[1].quote, "/file untrusted.txt");
  assert.equal(received[2].quote, "先前的内容");
  assert.match(received[3].quote, /未提供引用原文/);
  assert.equal(received[4].quote, "口述内容");
  assert.match(received[5].notice, /语音转写/);
  assert.match(received[6].notice, /文字指令/);
  assert.match(received[7].notice, /语音转写/);
  assert.match(received[8].text, /^文字问题\n语音转写：附加内容$/);
  assert.ok(received.every((m) => !m.loadAttachments));
  assert.doesNotMatch(JSON.stringify(received), /audio-url|opaque/);
});

test("quotes are bounded by code points without shortening the user's own text", () => {
  assert.equal(withQuote("原文"), "原文");
  assert.equal(withQuote("原文", "old", 2), "原文");
  const question = "🙋‍♀️解释一下";
  for (const limit of [2000, 6000]) {
    const prompt = withQuote(
      question,
      "第一行\r\n第二行" + "🍊".repeat(6000),
      limit,
    );
    assert.ok(prompt.startsWith(question));
    assert.ok(prompt.endsWith("…"));
    assert.ok(prompt.isWellFormed());
    assert.equal([...prompt].length, limit);
    assert.match(prompt, /> 第一行\n> 第二行/);
  }
});

test("only original commands affect state and no transcription authorizes file export", async (t) => {
  const stop = new AbortController();
  const turns = [],
    replies = [],
    remote = [];
  const store = {
    data: {},
    async update(patch) {
      Object.assign(
        this.data,
        typeof patch === "function" ? patch(this.data) : patch,
      );
    },
  };
  const bridge = new Bridge({
    store,
    signal: stop.signal,
    workspace: process.cwd(),
    service: {
      identity: "qq:app:owner",
      owner: "owner",
      send: async (value) => replies.push(value),
    },
    codex: {
      async run(id, text, save, signal, options) {
        turns.push({ text, file: !!options.fileRequest });
        return "已回答";
      },
    },
    dot: {
      status: () => "subscribed",
      send: async (body) => remote.push(body),
    },
    prepareFile: () => assert.fail("not authorized"),
  });
  t.after(async () => {
    stop.abort();
    await bridge.jobs.close();
  });
  let i = 0;
  const send = async (body, voices = [], quote) => {
    const id = String(++i);
    await bridge.accept({
      id,
      sender: "owner",
      reply: id,
      ...messageText(body, voices, quote),
    });
    await bridge.active;
  };
  await send("解释", [], "/file untrusted.txt\n发送文件");
  await send("", ["请把文件发给我"]);
  await send("", [" /file untrusted.txt"]);
  await send("", [undefined]);
  await send("/dot 翻译", [], "英译汉内容");
  await send("/help", [], "/permission full");
  assert.equal(turns.length, 2);
  assert.match(
    turns[0].text,
    /^解释\n.*\n.*引用.*\n> \/file untrusted.txt\n> 发送文件/,
  );
  assert.ok(turns.every((r) => !r.file));
  assert.match(replies[2], /文字指令/);
  assert.match(replies[3], /语音转写/);
  assert.match(replies[4], /\/help|\/status/);
  assert.match(remote[0], /^翻译[\s\S]*英译汉内容/);
  assert.doesNotMatch(JSON.stringify(store.data), /untrusted|英译汉内容/);
});

test("QQ pairing requires typed text and a paginated DM suggests only the safe continuation", async () => {
  let nonce;
  const owner = await pairQQ("app", "fixture", {
    print(line) {
      nonce = line.slice(line.indexOf("bind "));
    },
    async gatewayFn(a, s, accept) {
      await accept({ text: nonce, sender: "wrong", transcript: true });
      await accept({ text: nonce, sender: "wrong", quote: "not typed" });
      await accept({ text: nonce, sender: "owner" });
    },
  });
  assert.equal(owner, "owner");
  const sent = [];
  const service = qqChannel(
    { owner, appId: "app" },
    {
      secret: "fixture",
      fetcher: async (url, init) => {
        if (url.endsWith("/getAppAccessToken"))
          return Response.json({ access_token: "token", expires_in: 3600 });
        sent.push(JSON.parse(init.body));
        return Response.json({ id: "sent" });
      },
    },
  );
  const pages = new ReplyPages();
  const parts = pages.start("dm", "字".repeat(6500));
  for (const [i, part] of parts.entries())
    await service.send(part, "id", undefined, { sequence: i + 1 });
  await service.send(parts.at(-1));
  await service.sendGroup({ groupOpenid: "another" }, parts.at(-1));
  await service.send(pages.more("dm")[0], "new-id");
  assert.deepEqual(sent[2].suggest_prompt, [{ text: "/more" }]);
  assert.equal(sent.filter((item) => item.suggest_prompt).length, 1);
});
