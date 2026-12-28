import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { qqChannel, provisionQQ } from "../plugins/codex-im/src/qq.mjs";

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
      assert.equal(opts.source, "codex-im");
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
        if (url === "https://api.bot.qq.com/app/getAppAccessToken")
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
      url: "https://api.bot.qq.com/v2/users/owner-xyz/files",
      auth: "QQBot unit",
      body: {
        file_type: 4,
        file_name: "报告.pdf",
        file_data: pdf.toString("base64"),
        srv_send_msg: false,
      },
    },
    {
      url: "https://api.bot.qq.com/v2/users/owner-xyz/messages",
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
    { name: "f", bytes: Buffer.alloc(200 * 1024 * 1024 + 1) },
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

const MiB = 1024 * 1024;
const jpeg = Buffer.from(
  "ffd8ffc0000b080001000101011100ffda0008010100003f00ffd9",
  "hex",
);

test("QQ requests a native preview explicitly and rejects mismatches before upload", async () => {
  const { posted, service } = fixture([
    [{ file_info: "photo" }],
    [{ id: "receipt" }],
  ]);
  const send = (name, bytes) =>
    service.sendFile({ name, bytes }, "anchor", undefined, { image: true });
  for (const [name, bytes] of [
    ["wrong.png", jpeg],
    ["fake.jpg", Buffer.from("not an image")],
    ["picture.bin", jpeg],
    ["large.jpg", Buffer.alloc(20 * MiB + 1)],
  ])
    await assert.rejects(send(name, bytes), /附件格式/);
  assert.equal(posted.length, 0);
  await send("照片.JPEG", jpeg);
  assert.equal(posted[0].body.file_type, 1);
  assert.equal(posted[1].body.msg_id, "anchor");
  assert.equal(posted[1].body.media.file_info, "photo");
});

const partUrl = (i) =>
  "https://fixture-123.cos.accelerate.myqcloud.com/dm?ticket=private&part=" + i;
const part = (index) => ({ index, presigned_url: partUrl(index) });
function multipart(prepare, upload, finish = () => ({ code: 0 })) {
  const posted = [];
  const service = qqChannel(
    { owner: "owner", appId: "app" },
    {
      secret: "fixture",
      fetcher: async (url, init) => {
        if (url.endsWith("/getAppAccessToken"))
          return Response.json({ access_token: "fixture", expires_in: 1200 });
        if (init.method === "PUT") return upload(url, init);
        assert.ok(url.startsWith("https://api.bot.qq.com/v2/users/owner/"));
        const endpoint = url.split("/").at(-1);
        posted.push({ endpoint, body: JSON.parse(init.body) });
        if (endpoint === "upload_part_finish") return Response.json(finish());
        return Response.json({
          upload_prepare: prepare,
          files: { file_info: "media" },
          messages: { id: "msg" },
        }[endpoint]);
      },
    },
  );
  return { service, posted };
}

test("QQ polls an explicitly pending part receipt without uploading twice", async () => {
  const bytes = Buffer.alloc(5 * MiB + 1);
  const ticket = {
    upload_id: "session",
    block_size: bytes.length,
    parts: [part(1)],
    retry_timeout: 5,
  };
  let puts = 0,
    receipts = 0;
  const { service, posted } = multipart(
    ticket,
    async () => {
      puts++;
      return new Response(null);
    },
    () => (++receipts === 1 ? { code: "40093001" } : { code: 0 }),
  );
  await service.sendFile({ name: "archive.zip", bytes });
  assert.equal(puts, 1);
  assert.equal(receipts, 2);
  assert.deepEqual(posted[1], posted[2]);
  assert.deepEqual(posted.map((p) => p.endpoint), [
    "upload_prepare",
    "upload_part_finish",
    "upload_part_finish",
    "files",
    "messages",
  ]);
});

test("QQ uploads 200 MiB in bounded COS parts, verifies hashes and sends exactly one owner DM", async () => {
  const bytes = Buffer.alloc(200 * MiB);
  const block_size = 9 * MiB;
  const count = Math.ceil(bytes.length / block_size);
  const parts = Array.from({ length: count }, (_, n) => part(count - n));
  const upload_id = "session";
  const hashes = [];
  const { posted, service } = multipart(
    { upload_id, block_size, parts },
    async (url, init) => {
      assert.equal(url, partUrl(hashes.length + 1));
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.duplex, "half");
      const hash = createHash("md5");
      let size = 0;
      for await (const chunk of init.body) {
        assert.ok(chunk.length <= 256 * 1024);
        hash.update(chunk);
        size += chunk.length;
      }
      assert.deepEqual(init.headers, { "Content-Length": String(size) });
      hashes.push({ size, md5: hash.digest("hex") });
      return new Response(null);
    },
  );
  bytes[bytes.length - 1] = 1;
  await service.sendFile({ name: "report.pdf", bytes }, "source");
  assert.equal(hashes.length, count);
  assert.equal(posted.length, count + 3);
  const hash = (kind, data) => createHash(kind).update(data).digest("hex");
  assert.deepEqual(posted[0].body, {
    file_type: 4,
    file_name: "report.pdf",
    file_size: bytes.length,
    md5: hash("md5", bytes),
    sha1: hash("sha1", bytes),
    md5_10m: hash("md5", bytes.subarray(0, 10_002_432)),
  });
  for (const [i, { size, md5 }] of hashes.entries()) {
    assert.equal(size, Math.min(block_size, bytes.length - i * block_size));
    assert.deepEqual(posted[i + 1], {
      endpoint: "upload_part_finish",
      body: { upload_id, part_index: i + 1, block_size: size, md5 },
    });
  }
  assert.deepEqual(posted.at(-2), {
    endpoint: "files",
    body: { file_type: 4, upload_id },
  });
  assert.equal(posted.at(-1).endpoint, "messages");
  assert.equal(posted.at(-1).body.msg_id, "source");
  assert.equal(posted.at(-1).body.media.file_info, "media");
});

test("multipart uploads preserve native preview type through merge", async () => {
  const photo = Buffer.concat([jpeg.subarray(0, -2), Buffer.alloc(5 * MiB), jpeg.subarray(-2)]);
  const { posted, service } = multipart(
    { upload_id: "photo", block_size: 5 * MiB, parts: [part(1), part(2)] },
    async () => new Response(null),
  );
  await service.sendFile({ name: "photo.jpg", bytes: photo }, "mid", undefined, { image: true });
  assert.equal(posted[0].body.file_type, 1);
  assert.deepEqual(posted.at(-2).body, { file_type: 1, upload_id: "photo" });
});

test("QQ rejects invalid plans before the first PUT and never falls back after failed or cancelled parts", async () => {
  const file = { name: "a.pdf", bytes: Buffer.alloc(5 * MiB + 1) };
  const plan = { upload_id: "a", block_size: 5 * MiB, parts: [part(1), part(2)] };
  for (const bad of [
    { block_size: 0 },
    { parts: [part(1)] },
    { parts: [part(1), part(1)] },
    { parts: [part(1), part(3)] },
    { parts: [part(1), { index: 2, presigned_url: "https://invalid.example/?ticket=private" }] },
  ]) {
    let calls = 0;
    const { posted, service } = multipart({ ...plan, ...bad }, () => calls++);
    await assert.rejects(service.sendFile(file), /invalid file upload plan/);
    assert.equal(calls, 0);
    assert.equal(posted.length, 1);
  }
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    let calls = 0;
    const { posted, service } = multipart(plan, async () => {
      calls++;
      if (cancel) controller.abort();
      throw Error("private ticket " + partUrl(1));
    });
    await assert.rejects(
      service.sendFile(file, undefined, controller.signal),
      (err) => {
        assert.doesNotMatch(err.message, /private/);
        return cancel ? err.name === "AbortError" : /part upload failed/.test(err.message);
      },
    );
    assert.equal(calls, 1);
    assert.equal(posted.length, 1);
  }
});
