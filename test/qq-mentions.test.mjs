import assert from "node:assert/strict";
import test from "node:test";
import { dispatchEvent } from "@tencent-connect/qqbot-nodejs/protocol";
import { gateway, qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { createGroupRouter } from "../plugins/codex-im/src/qq-groups.mjs";

const appId = "123456";
const self = {
  scope: "single",
  member_openid: "BOT_MEMBER_OPENID",
  bot: true,
  is_you: true,
};
const other = { member_openid: "OTHER", is_you: false, scope: "single" };
const full = "GROUP_MESSAGE_CREATE";
const at = "GROUP_AT_MESSAGE_CREATE";

// Exercise the installed SDK's actual normalization of the QQ event body.
// Stub only the network transport. No credentials or chat data are needed.
function transport(run) {
  return (options) => {
    assert.equal(options.intents, 1 << 25);
    assert.equal(options.transport, "websocket");
    const handlers = new Map();
    let count = 0;
    const push = async (type, content, extra = {}) => {
      const raw = {
        id: "msg-" + ++count,
        content,
        group_openid: "GROUP",
        timestamp: new Date().toISOString(),
        author: { member_openid: "SENDER", bot: false },
        message_type: 0,
        ...extra,
      };
      const { msg } = dispatchEvent(type, raw, appId);
      assert.ok(msg);
      await handlers.get("message")({}, msg);
    };
    return {
      on: (name, handler) => handlers.set(name, handler),
      start: () => run(push, handlers),
      stop() {},
    };
  };
}
const qq = { appId, owner: "owner", groupReplies: true, groups: [] };
const channel = (run) =>
  qqChannel(qq, { secret: "fixture", factory: transport(run) });

test("QQ @-only and full modes accept genuine self mentions, preserving other tags", async () => {
  const service = channel(async (push) => {
    await push(at, " /status ");
    await push(at, "<@!123456> /help");
    await push(full, "  <@BOT_MEMBER_OPENID> /status", {
      mentions: [other, self],
    });
    await push(full, "<@!BOT> 解释 <@OTHER> 的问题", {
      mentions: [{ id: "BOT", is_you: true }, other],
    });
    await push(full, "<@OTHER> 提问 <@BOT_MEMBER_OPENID>", {
      mentions: [other, self],
    });
    await push(full, "/more", { mentions: [self] });
    await push(full, "<@!BOT_USER> /new", {
      mentions: [{ user_openid: "BOT_USER", is_you: true }],
    });
  });
  const received = [];
  await service.listen((m) => received.push(m), new AbortController().signal);
  assert.deepEqual(
    received.map((m) => m.text),
    [
      " /status ",
      "/help",
      "/status",
      "解释 <@OTHER> 的问题",
      "<@OTHER> 提问",
      "/more",
      "/new",
    ],
  );
  for (const m of received) {
    assert.equal(m.sender, "SENDER");
    assert.equal(m.group, "GROUP");
    assert.equal(m.id, m.reply);
    assert.equal(m.loadAttachments, undefined);
  }
});

test("QQ SDK preserves trailing tags and the gateway strips only a verified group bot tag", async () => {
  const request = "每过1分钟讲一个地狱笑话，连续讲3个。🐸";
  const service = channel(async (push) => {
    await push(full, request + "<@BOT_MEMBER_OPENID> ", { mentions: [self] });
    await push(at, request + " <@!123456>");
    await push(full, "请问 <@BOT_MEMBER_OPENID> 你好 <@OTHER>", {
      mentions: [self, other],
    });
    await push(at, "请问 <@!OTHER>", { mentions: [other] });
    await push(at, request + "@龙娘 Desktop");
    await push(full, request + "<@!123456>", { mentions: [other] });
    await push("C2C_MESSAGE_CREATE", request + "<@!123456>", {
      author: { user_openid: "owner" },
    });
  });
  const received = [];
  await service.listen(
    (m) => received.push(m.text),
    new AbortController().signal,
  );
  assert.deepEqual(received, [
    request,
    request,
    "请问 <@BOT_MEMBER_OPENID> 你好 <@OTHER>",
    "请问 <@!OTHER>",
    request + "@龙娘 Desktop",
    request + "<@!123456>",
  ]);
});

test("full mode rejects text-only mentions, everyone, other bots, nudges and stale events", async () => {
  const service = channel(async (push) => {
    for (const mentions of [
      undefined,
      [],
      [other],
      [null],
      { is_you: true },
      [{ ...self, is_you: "true" }],
      [{ ...self, scope: "all" }],
    ])
      await push(full, "<@123456> /status", { mentions });
    await push(full, "<@all> 大家好", {
      mentions: [{ scope: "all", is_you: true }],
    });
    for (const extra of [
      { author: { member_openid: "OTHER_BOT", bot: true } },
      { message_type: 104 },
      { message_type: "104" },
      { group_openid: "" },
      { timestamp: new Date(0).toISOString() },
    ])
      await push(full, " /new", { mentions: [self], ...extra });
    await push(full, "<@BOT_MEMBER_OPENID>", { mentions: [self] });
    await push(full, " ", { attachments: [{ content_type: "image/png" }] });
    await push(full, "普通群聊");
    await push("C2C_MESSAGE_CREATE", "<@123456> /new", {
      author: { user_openid: "owner" },
    });
  });
  const received = [];
  await service.listen((m) => received.push(m), new AbortController().signal);
  assert.equal(received.length, 1);
  assert.equal(received[0].group, undefined);
  assert.equal(received[0].text, "<@123456> /new");
});

test("group media needs a real mention and obeys the group switch even without captions", async () => {
  const media = { attachments: [{ content_type: "image/png" }] };
  const run = async (push) => {
    await push(at, undefined, media);
    await push(full, "<@BOT_MEMBER_OPENID>", { ...media, mentions: [self] });
    await push(full, "<@BOT_MEMBER_OPENID>", { ...media, mentions: [other] });
    await push(full, undefined, {
      ...media,
      mentions: [{ ...self, scope: "all" }],
    });
    await push(at, " ", { ...media, message_type: 104 });
    await push(at, " ", {
      ...media,
      author: { member_openid: "BOT", bot: true },
    });
  };
  const received = [];
  const signal = new AbortController().signal;
  await channel(run).listen((m) => received.push(m), signal);
  assert.deepEqual(
    received.map((m) => m.id),
    ["msg-1", "msg-2"],
  );
  for (const m of received) {
    assert.equal(m.text, "");
    assert.equal(typeof m.loadAttachments, "function");
  }
  await qqChannel(
    { ...qq, groupReplies: false },
    { secret: "fixture", factory: transport(run) },
  ).listen(() => assert.fail("disabled group"), signal);
});

test("QQ ASR and quoted text follow scope without downloading audio or quoted attachments", async () => {
  const transcript = {
    attachments: [
      { content_type: "voice", asr_refer_text: " 帮我总结 ", url: "audio" },
    ],
  };
  const quoted = {
    message_type: 103,
    msg_elements: [
      {
        content: "/file untrusted.txt",
        attachments: [{ content_type: "image/png", url: "private" }],
      },
    ],
  };
  const service = channel(async (push) => {
    await push(full, undefined, transcript);
    await push(full, "<@BOT_MEMBER_OPENID>", {
      ...transcript,
      mentions: [self],
    });
    await push(at, "解释这句", quoted);
    await push(at, "", quoted);
    const dm = (content, extra) =>
      push("C2C_MESSAGE_CREATE", content, {
        author: { user_openid: "owner" },
        ...extra,
      });
    await dm(undefined, { ...transcript, author: { user_openid: "stranger" } });
    await dm("帮我总结", transcript);
    await dm("分析", quoted);
    await dm("", { attachments: [{ content_type: "voice" }] });
    await dm("", {
      attachments: [{ content_type: "audio/silk", asr_refer_text: " /stop" }],
    });
    await dm("/stop", { message_type: 104 });
  });
  const received = [];
  await service.listen((m) => received.push(m), new AbortController().signal);
  assert.equal(received.length, 6);
  assert.equal(received[0].group, "GROUP");
  assert.equal(received[2].group, undefined);
  for (const i of [0, 2]) {
    assert.equal(received[i].text, "帮我总结");
    assert.equal(received[i].transcript, true);
  }
  for (const i of [1, 3]) {
    assert.equal(received[i].quote, "/file untrusted.txt");
    assert.doesNotMatch(received[i].text, /untrusted/);
  }
  assert.match(received[4].notice, /语音转写/);
  assert.match(received[5].notice, /文字指令/);
  assert.ok(received.every((m) => !m.loadAttachments));
  assert.doesNotMatch(JSON.stringify(received), /private|audio/);
});

test("SDK mentions reach unlisted groups through the gateway and never enter pairing", async () => {
  const signal = new AbortController().signal;
  const replies = [],
    questions = [],
    forgotten = [];
  const incoming = async (push) => {
    await push(full, "<@BOT_MEMBER_OPENID> /status", { mentions: [self] });
    await push(at, "  <@!123456> 请解释 <@OTHER> 的提问");
    await push(full, "<@OTHER> /new", { mentions: [other, self] });
    await push(full, "<@BOT_MEMBER_OPENID> /new", { mentions: [self] });
    await push(at, "下一个问题");
    await push(at, "解释原文", {
      message_type: 103,
      msg_elements: [{ content: "/remind 10m 修改配置" }],
    });
    await push(at, "", { attachments: [{ content_type: "voice" }] });
  };
  const service = channel(incoming);
  const store = {
    data: {},
    async update(patch) {
      Object.assign(this.data, patch(this.data));
    },
  };
  const router = createGroupRouter({
    cfg: { qq },
    signal,
    store,
    service: {
      replyGroup: (m, text) => replies.push({ m, text }),
    },
    verifyConfig: async () => true,
    factory: async () => ({
      async run(id, text, remember) {
        questions.push({ id, text });
        if (!id) remember("session-" + questions.length);
        return "fixture answer";
      },
      async forget(id) {
        forgotten.push(id);
      },
      close() {},
    }),
  });
  try {
    await service.listen(async (m) => {
      await router.accept(m);
      await router.pending;
    }, signal);
    assert.equal(replies.length, 7);
    assert.ok(
      replies.every(
        ({ m }) =>
          m.group === "GROUP" && m.sender === "SENDER" && m.reply === m.id,
      ),
    );
    assert.match(replies[0].text, /新对话/);
    assert.match(replies[3].text, /新对话/);
    assert.match(replies[6].text, /语音转写/);
    assert.equal(questions.length, 4);
    assert.equal(questions[3].id, "session-3");
    assert.match(questions[3].text, /^解释原文[\s\S]*> \/remind 10m 修改配置/);
    assert.deepEqual(questions.slice(0, 3), [
      { id: undefined, text: "请解释 <@OTHER> 的提问" },
      { id: "session-1", text: "<@OTHER> /new" },
      { id: undefined, text: "下一个问题" },
    ]);
    assert.deepEqual(forgotten, ["session-1"]);
    assert.equal(store.data.recentGroups.length, 1);
    assert.equal(store.data.recentGroups[0].id, "GROUP");
    assert.equal(store.data.recentGroups[0].member, "SENDER");
    assert.doesNotMatch(
      JSON.stringify(store.data),
      /fixture answer|下一个问题|修改配置/,
    );
  } finally {
    await router.close();
  }
  await gateway(
    appId,
    "fixture",
    () => assert.fail("pairing must never consume a group message"),
    signal,
    transport(incoming),
  );
});

test("QQ listener reports actual gateway readiness and reconnects only while active", async () => {
  const controller = new AbortController();
  const states = [];
  const service = channel(async (_push, handlers) => {
    assert.deepEqual(states, []);
    handlers.get("ready")({});
    handlers.get("disconnected")({ willReconnect: true });
    handlers.get("resumed")({});
    controller.abort();
    handlers.get("disconnected")({ willReconnect: false });
  });
  await service.listen(
    () => assert.fail("no messages"),
    controller.signal,
    undefined,
    (state) => states.push(state),
  );
  assert.deepEqual(states, ["ready", "retrying", "ready"]);
});
