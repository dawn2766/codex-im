import test from "node:test";
import assert from "node:assert/strict";
import { qqChannel, gateway, pairQQ } from "../plugins/codex-im/src/qq.mjs";
import {
  origin,
  weixinChannel,
  login,
} from "../plugins/codex-im/src/weixin.mjs";
import { retryDelay, jsonRequest } from "../plugins/codex-im/src/net.mjs";
const json = (x, status = 200) => new Response(JSON.stringify(x), { status });
test("QQ auth refresh is singleflight; proactive and passive use different official payloads", async () => {
  const requests = [];
  let tokens = 0;
  const svc = qqChannel(
    { owner: "owner-1", appId: "app" },
    {
      secret: "test-only",
      fetcher: async (u, o) => {
        if (u.endsWith("/app/getAppAccessToken")) {
          tokens++;
          assert.equal(JSON.parse(o.body).clientSecret, "test-only");
          return json({ access_token: "fake", expires_in: 7200 });
        }
        requests.push([u, o]);
        return json({ id: "ok" });
      },
    },
  );
  await Promise.all([svc.send("A", "mid1"), svc.send("B")]);
  assert.equal(tokens, 1);
  assert.equal(
    requests[0][0],
    "https://api.bot.qq.com/v2/users/owner-1/messages",
  );
  assert.equal(requests[0][1].headers.Authorization, "QQBot fake");
  assert.deepEqual(JSON.parse(requests[0][1].body), {
    msg_type: 0,
    content: "A",
    msg_id: "mid1",
    msg_seq: 1,
  });
  assert.equal(JSON.parse(requests[1][1].body).msg_id, undefined);
  await svc.send("Dot response", "mid1", undefined, { sequence: 2 });
  assert.equal(JSON.parse(requests[2][1].body).msg_seq, 2);
});
test("QQ send failure does not retry or expose upstream body", async () => {
  let n = 0;
  const svc = qqChannel(
    { owner: "self", appId: "app" },
    {
      secret: "x",
      fetcher: async () =>
        ++n === 1
          ? json({ access_token: "a", expires_in: 500 })
          : json({ code: 123, message: "NEVER_ECHO_THIS" }, 403),
    },
  );
  await assert.rejects(
    svc.send("x"),
    (e) => !e.message.includes("NEVER") && e.message.includes("403"),
  );
  assert.equal(n, 2);
});
test("a QQ 401 expires only the rejected token and never replays a message", async () => {
  const late = Promise.withResolvers();
  const started = Promise.withResolvers();
  const sends = [];
  let tokens = 0;
  const service = qqChannel(
    { owner: "self", appId: "app" },
    {
      secret: "fixture",
      async fetcher(url, opts) {
        if (url.endsWith("/getAppAccessToken"))
          return json({ access_token: "key-" + ++tokens, expires_in: 7200 });
        const text = JSON.parse(opts.body).content;
        sends.push([text, opts.headers.Authorization]);
        if (text === "late") {
          started.resolve();
          await late.promise;
        }
        return ["late", "rejected"].includes(text)
          ? json({}, 401)
          : json({ id: "ok" });
      },
    },
  );
  const pending = assert.rejects(service.send("late"), /401/);
  await started.promise;
  await assert.rejects(service.send("rejected"), /401/);
  await Promise.all([service.send("first"), service.send("second")]);
  late.resolve();
  await pending;
  await service.send("last");
  assert.equal(tokens, 2);
  assert.deepEqual(sends, [
    ["late", "QQBot key-1"],
    ["rejected", "QQBot key-1"],
    ["first", "QQBot key-2"],
    ["second", "QQBot key-2"],
    ["last", "QQBot key-2"],
  ]);
});
test("SDK uses second message argument, permits only fresh human C2C and no other event shapes", async () => {
  let cb,
    stops = 0;
  const accepted = [];
  const m = {
    kind: "c2c",
    senderId: "owner",
    content: "hey",
    messageId: "1",
    timestamp: new Date().toISOString(),
  };
  await gateway(
    "app",
    "secret",
    async (x) => accepted.push(x),
    new AbortController().signal,
    () => ({
      on(k, f) {
        if (k === "message") cb = f;
      },
      async start() {
        for (const z of [
          { ...m, kind: "group" },
          { ...m, kind: "guild" },
          { ...m, senderIsBot: true },
          { ...m, timestamp: "2000-12-01T00:00:00Z" },
          m,
          { ...m, messageId: "2", raw: { forwarded: true } },
        ])
          await cb({ data: "middleware" }, z);
      },
      stop() {
        stops++;
      },
    }),
  );
  assert.deepEqual(accepted, [
    {
      sender: "owner",
      id: "1",
      text: "hey",
      reply: "1",
      receivedAt: Date.parse(m.timestamp),
      replyUntil: Date.parse(m.timestamp) + 55 * 60000,
    },
    {
      sender: "owner",
      id: "2",
      text: "hey",
      reply: "2",
      forwarded: true,
      receivedAt: Date.parse(m.timestamp),
      replyUntil: Date.parse(m.timestamp) + 55 * 60000,
    },
  ]);
  assert.equal(stops, 1);
});
test("QQ permission probes stay scoped and never expose profile data or guess on transient failure", async () => {
  const paths = [];
  const service = qqChannel(
    { appId: "app", owner: "owner" },
    {
      secret: "mock",
      async fetcher(url, opts) {
        if (url.endsWith("/getAppAccessToken"))
          return Response.json({ access_token: "mock", expires_in: 7200 });
        paths.push([opts.method, new URL(url).pathname]);
        if (paths.length > 2) throw Error("temporary failure");
        return Response.json({
          allow_proactive_msg: paths.length === 1,
          nickname: "hidden",
        });
      },
    },
  );
  assert.match(await service.pushStatus(), /已开启/);
  const answer = await service.pushStatus("group");
  assert.match(answer, /群主动通知已关闭/);
  assert.doesNotMatch(answer, /hidden/);
  assert.equal(await service.allowsPush("group"), undefined);
  assert.equal(await service.allowsPush("../invalid"), undefined);
  assert.deepEqual(paths, [
    ["GET", "/v2/users/owner/info"],
    ["GET", "/v2/groups/group/bot_state"],
    ["GET", "/v2/groups/group/bot_state"],
  ]);
});

test("QQ enrollment requires full local nonce, never first-contact binding", async () => {
  let code;
  const id = await pairQQ("app", "secret", {
    print: (x) => {
      code = x.slice(x.lastIndexOf("bind "));
    },
    gatewayFn: async (_a, _s, accept, signal) => {
      await accept({ text: "bind 000", sender: "other" });
      assert.equal(signal.aborted, false);
      await accept({ text: code, sender: "owner" });
      assert.equal(signal.aborted, true);
    },
  });
  assert.equal(id, "owner");
  await assert.rejects(
    pairQQ("app", "test", { print() {}, gatewayFn: async () => {} }),
    /without a matching/,
  );
});
test("iLink QR rejects unexpected status/origins and binds platform-confirmed userid only", async () => {
  for (const bad of [
    "http://ilinkai.weixin.qq.com",
    "https://weixin.qq.com.example.org",
    "https://a@weixin.qq.com",
    "https://weixin.qq.com/extra",
  ])
    assert.throws(() => origin(bad));
  const opts = {
    qrDisplay() {},
    fetcher: async (u) =>
      u.includes("get_bot_qrcode")
        ? json({ qrcode: "q", qrcode_img_content: "example" })
        : json({
            status: "confirmed",
            ilink_user_id: "owner",
            bot_token: "fake",
            baseurl: "https://ilinkai.weixin.qq.com",
          }),
  };
  assert.equal((await login(opts)).owner, "owner");
  await assert.rejects(
    login({
      ...opts,
      fetcher: async (u) =>
        u.includes("get_bot_qrcode")
          ? json({ qrcode: "q", qrcode_img_content: "example" })
          : json({ status: "need_verifycode" }),
    }),
    /verification/,
  );
});
test("iLink preserves int64 message ID, rejects groups/strangers/stale and attaches reply context", async () => {
  const now = Date.now(),
    m = {
      message_type: 1,
      message_id: 123,
      from_user_id: "owner",
      context_token: "ctx",
      create_time_ms: now,
      item_list: [{ type: 1, text_item: { text: "你好" } }],
    };
  let sent,
    accepted = [],
    store = {
      data: {},
      async update(x) {
        Object.assign(this.data, x);
        ac.abort();
      },
    },
    ac = new AbortController();
  const svc = weixinChannel(
    { owner: "owner", token: "fake", bot: "bot" },
    {
      fetcher: async (u, o) => {
        assert.equal(o.redirect, "error");
        assert.equal(o.headers.Authorization, "Bearer fake");
        if (u.endsWith("getupdates"))
          return new Response(
            JSON.stringify({
              msgs: [
                { ...m, from_user_id: "other" },
                { ...m, group_id: "g" },
                { ...m, create_time_ms: 1 },
                m,
                { ...m, message_id: 124, forwarded: true },
              ],
              get_updates_buf: "next",
            }).replaceAll(
              '"message_id":123',
              '"message_id":9233372036854775811',
            ),
          );
        sent = JSON.parse(o.body);
        return json({ ret: 0 });
      },
    },
  );
  await svc.listen(async (x) => accepted.push(x), ac.signal, store);
  assert.equal(store.data.cursor, "next");
  assert.deepEqual(accepted, [
    {
      id: "9233372036854775811",
      sender: "owner",
      text: "你好",
      reply: "ctx",
      receivedAt: now,
    },
    {
      id: "124",
      sender: "owner",
      text: "你好",
      reply: "ctx",
      receivedAt: now,
      forwarded: true,
    },
  ]);
  await assert.rejects(svc.send("hello"), /No reply context/);
  await svc.send("reply", "ctx");
  assert.equal(sent.msg.to_user_id, "owner");
  assert.equal(sent.msg.context_token, "ctx");
  assert.equal(sent.msg.item_list[0].text_item.text, "reply");
});
test("iLink revoked credentials stop polling instead of request storm", async () => {
  for (const [response, status] of [
    [{ ret: -14 }, 200],
    [{ errcode: "0", ret: "-14" }, 200],
    [{ ret: 0, errcode: "-14" }, 400],
  ]) {
    let calls = 0;
    const s = weixinChannel(
      { owner: "owner", token: "fake" },
      {
        fetcher: async () =>
          ++calls === 1 ? json(response, status) : json({}, 401),
      },
    );
    await assert.rejects(
      s.listen(() => {}, new AbortController().signal, { data: {} }),
      { code: "EREPAIRREQUIRED" },
    );
    assert.equal(calls, 1);
  }
});
test("backoff is bounded", () => {
  assert.ok(retryDelay(100) < 30300);
  assert.ok(retryDelay(0) >= 500);
});
test("HTTP errors never leak raw bodies", async () => {
  await assert.rejects(
    jsonRequest("QQ", "https://invalid.example", {}, async () =>
      json({ code: 42, message: "private" }, 401),
    ),
    (e) => e.message.includes("401") && !e.message.includes("private"),
  );
});
