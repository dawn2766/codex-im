import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createHash } from "node:crypto";
import { weixinChannel, login } from "../plugins/codex-im/src/weixin.mjs";

const auth = {
  bot: "bound-bot",
  owner: "bound-user",
  token: "unit-test-only",
  base: "https://ilinkai.weixin.qq.com",
};
const attachment = {
  name: "会议记录.pdf",
  bytes: Buffer.from("%PDF-12345678901"),
};
const ok = (value) => Response.json(value);
function provider(
  ticket,
  {
    cdnCode = 200,
    downloadToken = "opaque-file-receipt",
    failSend = false,
  } = {},
) {
  const calls = [];
  const fetcher = async (url, init) => {
    const u = new URL(url);
    calls.push({ u, init });
    assert.equal(init.redirect, "error");
    if (u.pathname.endsWith("/getuploadurl")) return ok(ticket);
    if (u.pathname.endsWith("/sendmessage"))
      return failSend
        ? Response.json({ errcode: 123 }, { status: 403 })
        : ok({ ret: 0 });
    return new Response(null, {
      status: cdnCode,
      headers: downloadToken ? { "x-encrypted-param": downloadToken } : {},
    });
  };
  return { channel: weixinChannel(auth, { fetcher }), calls };
}
test("iLink securely uploads the original file bytes and messages a native file to its bound owner", async () => {
  assert.equal(attachment.bytes.length, 16);
  const { channel, calls } = provider({ upload_param: "signed+slot=/=" });
  await channel.sendFile(attachment, "reply-bound");
  assert.equal(calls.length, 3);
  const [reserve, upload, send] = calls;
  const r = JSON.parse(reserve.init.body);
  assert.equal(reserve.u.pathname, "/ilink/bot/getuploadurl");
  assert.equal(reserve.init.headers.Authorization, "Bearer " + auth.token);
  assert.equal(r.to_user_id, auth.owner);
  assert.equal(r.media_type, 3);
  assert.equal(r.rawsize, 16);
  assert.equal(r.filesize, 32);
  assert.equal(
    r.rawfilemd5,
    createHash("md5").update(attachment.bytes).digest("hex"),
  );
  assert.equal(r.no_need_thumb, true);
  assert.equal(upload.u.origin, "https://novac2c.cdn.weixin.qq.com");
  assert.equal(upload.u.pathname, "/c2c/upload");
  assert.equal(upload.u.searchParams.get("filekey"), r.filekey);
  assert.equal(
    upload.u.searchParams.get("encrypted_query_param"),
    "signed+slot=/=",
  );
  assert.deepEqual(upload.init.headers, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(r.filesize),
  });
  assert.equal(upload.init.duplex, "half");
  assert.ok(upload.init.signal instanceof AbortSignal);
  const d = createDecipheriv("aes-128-ecb", Buffer.from(r.aeskey, "hex"), null);
  const body = Buffer.from(await new Response(upload.init.body).arrayBuffer());
  assert.equal(body.length, r.filesize);
  assert.deepEqual(
    Buffer.concat([d.update(body), d.final()]),
    attachment.bytes,
  );
  const { msg } = JSON.parse(send.init.body);
  assert.equal(send.u.pathname, "/ilink/bot/sendmessage");
  assert.equal(msg.to_user_id, auth.owner);
  assert.equal(msg.context_token, "reply-bound");
  assert.equal(msg.message_type, 2);
  assert.equal(msg.message_state, 2);
  assert.deepEqual(msg.item_list, [
    {
      type: 4,
      file_item: {
        file_name: attachment.name,
        len: "16",
        media: {
          encrypt_query_param: "opaque-file-receipt",
          aes_key: Buffer.from(r.aeskey, "ascii").toString("base64"),
          encrypt_type: 1,
        },
      },
    },
  ]);
});
test("native WeChat image uploads use an image ticket and ciphertext mid_size", async () => {
  const { channel, calls } = provider({ upload_param: "signed" });
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const preview = (file) =>
    channel.sendFile(file, "ctx", undefined, { image: true });
  await assert.rejects(preview(attachment), /附件格式/);
  await assert.rejects(preview({ name: "error.png", bytes: bytes.subarray(0, -12) }));
  assert.equal(calls.length, 0);
  await preview({ name: "图表.png", bytes });
  const reserve = JSON.parse(calls[0].init.body);
  assert.equal(reserve.media_type, 1);
  const { msg } = JSON.parse(calls[2].init.body);
  assert.equal(msg.context_token, "ctx");
  assert.deepEqual(msg.item_list, [{
    type: 2,
    image_item: {
      mid_size: Math.ceil((bytes.length + 1) / 16) * 16,
      media: {
        encrypt_query_param: "opaque-file-receipt",
        aes_key: Buffer.from(reserve.aeskey).toString("base64"),
        encrypt_type: 1,
      },
    },
  }]);
});

test("WeChat streams a 200 MiB snapshot, including the final padding block", async () => {
  const bytes = Buffer.alloc(200 * 1024 * 1024);
  let reserve, uploaded = 0, sent = 0;
  const channel = weixinChannel(auth, {
    fetcher: async (url, init) => {
      if (url.endsWith("/getuploadurl")) {
        reserve = JSON.parse(init.body);
        return ok({ upload_param: "ticket" });
      }
      if (url.endsWith("/sendmessage")) {
        assert.equal(uploaded, bytes.length + 16);
        sent++;
        return ok({ ret: 0 });
      }
      const request = new Request(url, init);
      assert.equal(request.headers.get("content-length"), String(reserve.filesize));
      const key = Buffer.from(reserve.aeskey, "hex");
      const decrypt = createDecipheriv("aes-128-ecb", key, null);
      const hash = createHash("md5");
      for await (const chunk of request.body) {
        assert.ok(chunk.length <= 256 * 1024);
        uploaded += chunk.length;
        hash.update(decrypt.update(chunk));
      }
      assert.equal(hash.update(decrypt.final()).digest("hex"), reserve.rawfilemd5);
      return new Response(null, { headers: { "x-encrypted-param": "receipt" } });
    },
  });
  await channel.sendFile({ name: "archive.zip", bytes }, "ctx");
  assert.equal(sent, 1);
});
test("full trusted upload URL takes precedence and unsafe/redirect/credentialed hosts never receive bytes", async () => {
  const good = "https://novac2c.cdn.weixin.qq.com/new/upload?token=volatile";
  const okFlow = provider({ upload_full_url: good, upload_param: "unused" });
  await okFlow.channel.sendFile(attachment, "ctx");
  assert.equal(okFlow.calls[1].u.toString(), good);
  for (const url of [
    "https://weixin.qq.com.evil.invalid/u",
    "http://novac2c.cdn.weixin.qq.com/u",
    "https://user:pwd@novac2c.cdn.weixin.qq.com/u",
    "https://127.0.0.1/u",
    "https://cdn.weixin.qq.com:8443/u",
    "/relative",
    "https://cdn.weixin.qq.com/u#fragment",
  ]) {
    const { channel, calls } = provider({
      upload_full_url: url,
      upload_param: "unused",
    });
    await assert.rejects(channel.sendFile(attachment, "ctx"), /Unrecognized/);
    assert.equal(calls.length, 1);
  }
});
test("file sends require a reply context, safe filename and bytes; no path or URL-based inputs", async () => {
  const { channel, calls } = provider({ upload_param: "ticket" });
  await assert.rejects(channel.sendFile(attachment, ""), /context/);
  for (const file of [
    { name: "../sample.pdf", bytes: attachment.bytes },
    { name: "..\\evil", bytes: attachment.bytes },
    { name: "ok", bytes: Buffer.alloc(0) },
    { name: "big", bytes: Buffer.alloc(200 * 1024 * 1024 + 1) },
    { name: ".", bytes: attachment.bytes },
    { name: "ok", bytes: "https://invalid.test/secret" },
  ])
    await assert.rejects(channel.sendFile(file, "ctx"), /filename/);
  assert.equal(calls.length, 0);
});
test("upload ticket, upload failures or missing receipt never send an attachment; ambiguous send is not replayed", async () => {
  for (const [ticket, opts, count] of [
    [{}, {}, 1],
    [{ upload_param: "ticket" }, { cdnCode: 403 }, 2],
    [{ upload_param: "ticket" }, { cdnCode: 307 }, 2],
    [{ upload_param: "ticket" }, { downloadToken: "" }, 2],
    [{ upload_param: "ticket" }, { failSend: true }, 3],
  ]) {
    const { channel, calls } = provider(ticket, opts);
    await assert.rejects(
      channel.sendFile(attachment, "ctx"),
      (e) => !e.message.includes(auth.token),
    );
    assert.equal(calls.length, count);
  }
});
test("aborting before authorization does not contact any endpoint", async () => {
  const { channel, calls } = provider({ upload_param: "ticket" });
  await assert.rejects(
    channel.sendFile(attachment, "ctx", AbortSignal.abort()),
    { name: "AbortError" },
  );
  assert.equal(calls.length, 0);
});
test("setup QR is displayed once and surfaces only changed status, not QR/token values", async () => {
  let poll = 0;
  const shown = [],
    states = [];
  const status = ["wait", "wait", "scaned", "confirmed"];
  const bound = await login({
    qrDisplay: async (x) => shown.push(x),
    onStatus: async (s) => states.push(s),
    wait: async () => {},
    fetcher: async (url) =>
      url.includes("get_bot_qrcode")
        ? ok({ qrcode: "fixture", qrcode_img_content: "scan-on-phone" })
        : ok({
            status: status[poll++],
            bot_token: "no-real-credential",
            ilink_user_id: "self",
          }),
  });
  assert.deepEqual(shown, ["scan-on-phone"]);
  assert.deepEqual(states, ["wait", "scaned", "confirmed"]);
  assert.equal(bound.owner, "self");
});
