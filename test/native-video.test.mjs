import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readExport, videoCandidate } from "../plugins/codex-im/src/files.mjs";
import { loadAttachments } from "../plugins/codex-im/src/inbound.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";

// Only exercise container structure. No codec, external network or player.
function box(type, data, extended = false) {
  const header = Buffer.alloc(extended ? 16 : 8);
  const length = header.length + data.length;
  header.writeUInt32BE(extended ? 1 : length);
  header.write(type, 4);
  if (extended) header.writeBigUInt64BE(BigInt(length), 8);
  return Buffer.concat([header, data]);
}
const ftyp = box("ftyp", Buffer.from("isom0000mp42"));
const track = (kind) =>
  box("trak", box("mdia", box("hdlr", Buffer.from("00000000" + kind))));
const moov = box("moov", Buffer.concat([track("soun"), track("vide")]));
const mdat = box("mdat", Buffer.alloc(12), true);
const bytes = Buffer.concat([ftyp, moov, mdat]);
const file = { name: "片段.MP4", bytes };
const auth = { bot: "bot", owner: "owner", token: "fixture" };
const url = "https://multimedia.nt.qq.com.cn/download?token=opaque";

test("native export checks MP4 and platform limits without changing ordinary files", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codex-im-video-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cfg = { workspace: root };
  const path = join(root, file.name);
  const preview = (channel) =>
    readExport(cfg, channel, file.name, { video: true });
  await writeFile(path, bytes);
  for (const channel of ["qq", "weixin"])
    assert.deepEqual(await preview(channel), file);
  await writeFile(path, "other");
  await assert.rejects(preview("weixin"), /MP4/);
  assert.equal(
    (await readExport(cfg, "qq", file.name)).bytes.toString(),
    "other",
  );
  await truncate(path, 30_000_001);
  assert.equal(videoCandidate("clip.mp4", 30_000_000, "qq"), true);
  assert.equal(videoCandidate("clip.mp4", 30_000_001, "weixin"), true);
  await assert.rejects(preview("qq"), /30 MB/);
  await truncate(path, 200 * 1024 * 1024 + 1);
  await assert.rejects(preview("weixin"), /200 MiB/);
  await assert.rejects(
    readExport(cfg, "qq", file.name, { video: true, image: true }),
    /either/,
  );
});

test("QQ and iLink reject spoofed and audio-only MP4 before any network request", async (t) => {
  const fetcher = t.mock.fn();
  const qq = qqChannel(
    { owner: "owner", appId: "app" },
    { secret: "mock", fetcher },
  );
  const wx = weixinChannel(auth, { fetcher });
  for (const client of [qq, wx]) {
    const send = (data) =>
      client.sendFile(data, "ctx", undefined, { video: true });
    for (const invalid of [
      Buffer.from("ftyp vide mdat"),
      Buffer.concat([
        ftyp,
        box("moov", track("soun")),
        box("mdat", track("vide")),
      ]),
      Buffer.concat([ftyp, moov]),
      Buffer.concat([ftyp, moov, box("mdat", Buffer.alloc(0))]),
      Buffer.concat([box("ftyp", Buffer.from("qt  0000")), moov, mdat]),
      bytes.subarray(0, -1),
      Buffer.concat([bytes, Buffer.alloc(7)]),
    ])
      await assert.rejects(send({ ...file, bytes: invalid }), /MP4/);
    await assert.rejects(send({ ...file, name: "clip.bin" }), /MP4/);
    await assert.rejects(
      client.sendFile(file, "ctx", undefined, { image: true, video: true }),
      /either/,
    );
  }
  assert.equal(fetcher.mock.callCount(), 0);
});

test("QQ explicit preview keeps video type for direct and multipart uploads, default remains file", async () => {
  const calls = [];
  const qq = qqChannel(
    { appId: "app", owner: "owner" },
    {
      secret: "mock",
      async fetcher(url, init) {
        if (url.endsWith("getAppAccessToken"))
          return Response.json({ access_token: "mock", expires_in: 3600 });
        if (init.method === "PUT") {
          assert.equal(init.headers.Authorization, undefined);
          await init.body.cancel();
          return new Response(null);
        }
        assert.ok(url.startsWith("https://api.bot.qq.com/v2/users/owner/"));
        const body = JSON.parse(init.body);
        calls.push(body);
        if (url.endsWith("upload_prepare"))
          return Response.json({
            block_size: body.file_size,
            upload_id: "session",
            parts: [
              {
                index: 1,
                presigned_url:
                  "https://unit.cos.test.myqcloud.com/put?ticket=mock",
              },
            ],
          });
        return Response.json({ file_info: "receipt", id: "sent" });
      },
    },
  );
  await qq.sendFile(file);
  assert.equal(calls[0].file_type, 4);
  calls.length = 0;
  await qq.sendFile(file, "message", undefined, { video: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].file_type, 2);
  assert.equal(calls[0].srv_send_msg, false);
  assert.equal(calls[0].file_data, bytes.toString("base64"));
  assert.equal(calls[1].msg_id, "message");
  assert.equal(calls[1].msg_type, 7);
  assert.deepEqual(calls[1].media, { file_info: "receipt" });
  calls.length = 0;
  const big = Buffer.concat([
    ftyp,
    box("mdat", Buffer.alloc(5 * 1024 * 1024)),
    moov,
  ]);
  await qq.sendFile({ ...file, bytes: big }, "msg", undefined, { video: true });
  assert.equal(calls.length, 4);
  assert.equal(calls[0].file_type, 2);
  assert.equal(calls[2].file_type, 2);
  assert.equal(calls[3].msg_type, 7);
});

test("QQ native video and MP4 attachments stay private and temporary, including with full group access", async (t) => {
  const fetcher = t.mock.fn(async () => new Response(bytes));
  const items = [
    { content_type: "video/mp4", url, size: bytes.length },
    { content_type: "file", filename: file.name, url },
  ];
  for (const isolated of [true, false])
    for (const item of items)
      await assert.rejects(
        loadAttachments("qq", [item], undefined, fetcher, {
          group: true,
          isolated,
        }),
        /仅支持私聊/,
      );
  assert.equal(fetcher.mock.callCount(), 0);
  await assert.rejects(
    loadAttachments(
      "qq",
      [items[0]],
      undefined,
      async () => new Response(Buffer.alloc(bytes.length)),
    ),
    /MP4/,
  );
  const batch = await loadAttachments("qq", items, undefined, fetcher);
  t.after(batch.cleanup);
  assert.equal(batch.files[1].name, file.name);
  for (const entry of batch.files) {
    assert.equal(entry.kind, "video");
    assert.equal(entry.text, undefined);
    assert.match(entry.path, /attachment-[12]\.mp4$/);
    assert.deepEqual(await readFile(entry.path), bytes);
  }
  await batch.cleanup();
  await assert.rejects(readFile(batch.files[0].path), { code: "ENOENT" });
});

test("iLink round-trips native video with padded wire size, optional hash and original reply context", async (t) => {
  let ticket, ciphertext, msg;
  const wx = weixinChannel(auth, {
    async fetcher(url, init) {
      if (url.endsWith("/getuploadurl")) {
        ticket = JSON.parse(init.body);
        return Response.json({ upload_param: "signed" });
      }
      if (url.endsWith("/sendmessage")) {
        msg = JSON.parse(init.body).msg;
        return Response.json({ ret: 0 });
      }
      assert.equal(init.headers.Authorization, undefined);
      ciphertext = Buffer.from(await new Response(init.body).arrayBuffer());
      return new Response(null, {
        headers: { "x-encrypted-param": "receipt" },
      });
    },
  });
  await wx.sendFile(file, "context", undefined, { video: true });
  assert.equal(ticket.media_type, 2);
  assert.equal(ticket.no_need_thumb, true);
  assert.equal(ticket.rawsize, bytes.length);
  assert.equal(ticket.filesize, ciphertext.length);
  assert.equal(ciphertext.length, bytes.length + 16 - (bytes.length % 16));
  assert.equal(msg.context_token, "context");
  assert.equal(msg.to_user_id, auth.owner);
  assert.equal(msg.item_list.length, 1);
  const [item] = msg.item_list;
  assert.equal(item.type, 5);
  const { video_size, media } = item.video_item;
  assert.equal(video_size, ciphertext.length);
  const get = t.mock.fn(async () => new Response(ciphertext));
  const load = (video_item) =>
    loadAttachments("weixin", [{ type: 5, video_item }], undefined, get);
  for (const bad of [
    { media: { encrypt_query_param: "signed" } },
    { media: { ...media, full_url: "https://example.org/clip" } },
    { media, video_size: video_size + 1 },
    { media, video_size: 200 * 1024 * 1024 + 32 },
  ])
    await assert.rejects(load(bad));
  assert.equal(get.mock.callCount(), 0);
  const video_md5 = createHash("md5").update(bytes).digest("hex");
  for (const input of [item.video_item, { media, video_md5 }]) {
    const batch = await load(input);
    t.after(batch.cleanup);
    const [entry] = batch.files;
    assert.equal(entry.kind, "video");
    assert.equal(entry.size, bytes.length);
    assert.deepEqual(await readFile(entry.path), bytes);
  }
  await assert.rejects(
    load({ media, video_size: video_size + 16 }),
    /附件格式/,
  );
  await assert.rejects(load({ media, video_md5: "0".repeat(32) }), /附件格式/);
});

test("iLink keeps native and quoted clips lazy, ignores rooms and uses ordinary encrypted MP4 files", async (t) => {
  const stop = new AbortController();
  let item, encrypted;
  const incoming = [];
  const download = t.mock.fn(async () => new Response(encrypted));
  const wx = weixinChannel(auth, {
    async fetcher(url, init) {
      if (url.endsWith("/getuploadurl"))
        return Response.json({ upload_param: "signed" });
      if (url.endsWith("/sendmessage")) {
        [item] = JSON.parse(init.body).msg.item_list;
        return Response.json({ ret: 0 });
      }
      if (url.endsWith("/getupdates")) {
        const msg = {
          from_user_id: auth.owner,
          message_type: 1,
          create_time_ms: Date.now(),
          context_token: "ctx",
          item_list: [item],
        };
        return Response.json({
          get_updates_buf: "next",
          msgs: [
            { ...msg, message_id: 1, group_id: "room" },
            { ...msg, message_id: 2, from_user_id: "other" },
            { ...msg, message_id: 3 },
            {
              ...msg,
              message_id: 4,
              item_list: [
                {
                  type: 1,
                  text_item: { text: "看一下" },
                  ref_msg: { message_item: item },
                },
              ],
            },
          ],
        });
      }
      if (init.method === "GET") return download();
      encrypted = Buffer.from(await new Response(init.body).arrayBuffer());
      return new Response(null, {
        headers: { "x-encrypted-param": "receipt" },
      });
    },
  });
  await wx.sendFile(file, "ctx", undefined, { video: true });
  await wx.listen((m) => incoming.push(m), stop.signal, {
    data: {},
    update() {
      stop.abort();
    },
  });
  assert.equal(incoming.length, 2);
  assert.equal(download.mock.callCount(), 0);
  assert.match(incoming[1].quote, /引用视频/);
  for (const m of incoming) {
    const batch = await m.loadAttachments();
    t.after(batch.cleanup);
    assert.equal(batch.files[0].kind, "video");
    assert.deepEqual(await readFile(batch.files[0].path), bytes);
  }
  await wx.sendFile(file, "ctx");
  assert.equal(item.type, 4);
  const generic = await loadAttachments("weixin", [item], undefined, download);
  t.after(generic.cleanup);
  assert.equal(generic.files[0].kind, "video");
  assert.equal(generic.files[0].name, file.name);
});
