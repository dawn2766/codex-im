import { test } from "node:test";
import assert from "node:assert/strict";
import { qqChannel, provisionQQ } from "../plugins/ternpost/src/qq.mjs";

const creds = {
  appId: "fixture-app",
  appSecret: "test-credential",
  userOpenid: "own-openid",
};
const qr = "https://q.qq.com/qqbot/openclaw/login?task=fixture";
const noop = () => {};
test("QQ QR uses official display/poll contract and the confirmed scanner, not first DM", async () => {
  const displayed = [];
  let stopped = 0;
  const result = await provisionQQ({
    onQR: (url) => displayed.push(url),
    start: (cb, opts) => {
      assert.equal(opts.displayQrCodeToConsole, false);
      assert.equal(opts.source, "ternpost");
      assert.ok(opts.signal instanceof AbortSignal);
      cb.onQrDisplayed(qr);
      cb.onQrDisplayed(qr + "2");
      cb.onSuccess([creds]);
      return () => {
        stopped++;
      };
    },
  });
  assert.deepEqual(displayed, [qr, qr + "2"]);
  assert.equal(stopped, 1);
  assert.deepEqual(result, {
    appId: creds.appId,
    secret: creds.appSecret,
    owner: creds.userOpenid,
  });
});
test("QQ QR without userOpenid requires DM enrollment; ambiguous bot list is rejected", async () => {
  const minimal = { appId: creds.appId, appSecret: creds.appSecret };
  const run = (entries) =>
    provisionQQ({
      onQR: noop,
      start: (c) => {
        c.onSuccess(entries);
        return noop;
      },
    });
  assert.deepEqual(await run([minimal]), {
    appId: minimal.appId,
    secret: minimal.appSecret,
  });
  await assert.rejects(run([creds, minimal]), /exactly one bot/);
});
test("QQ QR stops and redacts callback errors and never displays third party links", async () => {
  let shown = 0;
  let ended = 0;
  await assert.rejects(
    provisionQQ({
      onQR: () => shown++,
      start: (cb) => {
        cb.onQrDisplayed("https://q.qq.com.malicious.example/x");
        cb.onSuccess([creds]);
        return () => ended++;
      },
    }),
    /valid official/,
  );
  assert.equal(shown, 0);
  assert.equal(ended, 1);
  await assert.rejects(
    provisionQQ({
      onQR: noop,
      start: (cb) => {
        cb.onFailure(Error(creds.appSecret));
        return noop;
      },
    }),
    (e) => !e.message.includes(creds.appSecret),
  );
});
test("QQ QR honors cancellation before starting and while the SDK polls", async () => {
  const ac = new AbortController();
  let starts = 0,
    stops = 0;
  const onQR = noop,
    start = () => {
      starts++;
      return () => stops++;
    };
  const pending = provisionQQ({ onQR, start, signal: ac.signal });
  ac.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(starts, 1);
  assert.equal(stops, 1);
  await assert.rejects(provisionQQ({ onQR, start, signal: ac.signal }), {
    name: "AbortError",
  });
  assert.equal(starts, 1);
});
function fixture(replies) {
  const posted = [];
  const service = qqChannel(
    { owner: "owner-xyz", appId: "fixture-app" },
    {
      secret: "fake-only",
      fetcher: async (url, o) => {
        assert.equal(o.redirect, "error");
        if (url === "https://bots.qq.com/app/getAppAccessToken")
          return Response.json({ access_token: "unit", expires_in: 120 });
        posted.push({
          url,
          auth: o.headers.Authorization,
          body: JSON.parse(o.body),
        });
        const [data, status = 200] = replies.shift();
        return Response.json(data, { status });
      },
    },
  );
  return { posted, service };
}
test("QQ PDF sends original bytes as platform-native file to bound C2C; not a file URL", async () => {
  const pdf = Buffer.from("%PDF-1.7\nfixture");
  const { posted, service } = fixture([
    [{ file_info: "fixture-ref" }],
    [{ id: "receipt" }],
  ]);
  await service.sendFile({ name: "报告.pdf", bytes: pdf });
  assert.deepEqual(posted, [
    {
      url: "https://api.sgroup.qq.com/v2/users/owner-xyz/files",
      auth: "QQBot unit",
      body: {
        file_type: 4,
        file_name: "报告.pdf",
        file_data: pdf.toString("base64"),
        srv_send_msg: false,
      },
    },
    {
      url: "https://api.sgroup.qq.com/v2/users/owner-xyz/messages",
      auth: "QQBot unit",
      body: { msg_type: 7, msg_seq: 1, media: { file_info: "fixture-ref" } },
    },
  ]);
});
test("QQ native file passively anchors only the supplied message, never a recipient", async () => {
  const { posted, service } = fixture([
    [{ file_info: "ref" }],
    [{ id: "receipt" }],
  ]);
  await service.sendFile(
    { name: "a.txt", bytes: Buffer.from("ok"), target: "not-owner" },
    "reply-fixture",
  );
  assert.equal(posted[1].body.msg_id, "reply-fixture");
  assert.ok(posted[1].body.msg_seq >= 2);
  assert.ok(posted.every((p) => p.url.includes("/users/owner-xyz/")));
});
test("QQ refuses invalid filename, empty/oversized or non-buffer data before provider contact", async () => {
  const { posted, service } = fixture([]);
  for (const file of [
    { name: "../foo", bytes: Buffer.from("x") },
    { name: "..\\foo", bytes: Buffer.from("x") },
    { name: "f", bytes: Buffer.alloc(0) },
    { name: "f", bytes: Buffer.alloc(20 * 1024 * 1024 + 1) },
    { name: "f", bytes: "https://example.invalid/" },
    { name: "x".repeat(256), bytes: Buffer.from("x") },
  ])
    await assert.rejects(service.sendFile(file), /QQ file/);
  assert.equal(posted.length, 0);
});
test("QQ file upload failure never sends, and uncertain final delivery never retries", async () => {
  const file = { name: "a.txt", bytes: Buffer.from("ok") };
  for (const [replies, count] of [
    [[[{}, 500]], 1],
    [[[{}]], 1],
    [
      [[{ file_info: "ref" }], [{ code: 451, message: "not-for-output" }, 403]],
      2,
    ],
    [[[{ file_info: "ref" }], [{}]], 2],
  ]) {
    const { service, posted } = fixture(replies);
    await assert.rejects(
      service.sendFile(file),
      (e) => !e.message.includes("not-for-output"),
    );
    assert.equal(posted.length, count);
  }
});
test("QQ cancellation after upload does not send an attachment message", async () => {
  const a = new AbortController();
  let calls = 0;
  const s = qqChannel(
    { appId: "fixture", owner: "fixture" },
    {
      secret: "fixture",
      fetcher: async (u) => {
        if (u.includes("getAppAccessToken"))
          return Response.json({ access_token: "fake", expires_in: 900 });
        calls++;
        if (u.endsWith("/files")) {
          a.abort();
          return Response.json({ file_info: "fixture" });
        }
        assert.fail("cancelled upload must not produce a subsequent message");
      },
    },
  );
  await assert.rejects(
    s.sendFile(
      { name: "artifact.pdf", bytes: Buffer.from("fixture") },
      undefined,
      a.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});
