import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import { lstat, readFile } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { dispatchEvent } from "@tencent-connect/qqbot-nodejs/protocol";
import { loadAttachments } from "../plugins/codex-im/src/inbound.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const url = "https://multimedia.nt.qq.com.cn/download?fileid=private-ticket";
const image = { content_type: "image/png", url };
const document = { content_type: "file", filename: "周报.pdf", url };
const key = Buffer.from("0123456789abcdef");
const b64 = (data) => Buffer.from(data).toString("base64");
function encrypted(bytes) {
  const cipher = createCipheriv("aes-128-ecb", key, null);
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}
const fileItem = {
  type: 4,
  file_item: {
    file_name: "file.pdf",
    len: String(pdf.length),
    md5: createHash("md5").update(pdf).digest("hex"),
    media: {
      full_url: "https://novac2c.cdn.weixin.qq.com/c2c/download?ticket=private",
      aes_key: b64(key.toString("hex")),
    },
  },
};
function safeRequest(options) {
  assert.equal(options.method, "GET");
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers, undefined);
}
async function rejects(items, pattern, fetcher, channel = "qq") {
  let called = false;
  await assert.rejects(
    loadAttachments(channel, items, undefined, (...args) => {
      called = true;
      return fetcher?.(...args);
    }),
    (error) => {
      assert.match(error.publicMessage, pattern);
      assert.doesNotMatch(
        error.stack,
        /private-ticket|my-secret|https:|\\Users\\/,
      );
      return true;
    },
  );
  if (!fetcher) assert.equal(called, false);
}

test("QQ C2C document host accepts a signed text attachment but no sibling or lookalike", async () => {
  const url = "https://grouptalk.c2c.qq.com/ft?fileid=a%2Fb&sig=0+1";
  const item = { content_type: "file", filename: "sample.txt", size: 3, url };
  const batch = await loadAttachments(
    "qq",
    [item],
    undefined,
    async (href, options) => {
      safeRequest(options);
      assert.equal(href, url);
      return new Response("abc");
    },
  );
  try {
    assert.equal(batch.files[0].text, "abc");
  } finally {
    await batch.cleanup();
  }
  for (const host of ["other.c2c.qq.com", "grouptalk.c2c.qq.com.example.org"]) {
    await rejects([{ ...item, url: "https://" + host + "/ft" }], /附件格式/);
  }
});

test("QQ group attachments load lazily and use the group budget", async (t) => {
  let listener;
  const incoming = [];
  let downloads = 0;
  const service = qqChannel(
    { appId: "app", owner: "owner", groupReplies: true },
    {
      secret: "fixture",
      fetcher: async (href, init) => {
        safeRequest(init);
        downloads++;
        assert.equal(href, url);
        return new Response(png);
      },
      factory: () => ({
        on(name, fn) {
          if (name === "message") listener = fn;
        },
        async start() {
          for (const size of [png.length, 51 * 1024 * 1024]) {
            const { msg } = dispatchEvent("GROUP_AT_MESSAGE_CREATE", {
              id: String(size),
              group_openid: "test",
              author: { member_openid: "member" },
              timestamp: new Date().toISOString(),
              attachments: [{ ...image, size }],
            }, "app");
            await listener({}, msg);
          }
        },
        stop() {},
      }),
    },
  );
  await service.listen((m) => incoming.push(m), new AbortController().signal);
  assert.equal(downloads, 0);
  const batch = await incoming[0].loadAttachments();
  t.after(batch.cleanup);
  assert.deepEqual(await readFile(batch.files[0].path), png);
  await assert.rejects(incoming[1].loadAttachments(), (err) =>
    /50 MiB/.test(err.publicMessage),
  );
  assert.equal(downloads, 1);
});

test("isolated groups accept nine attachments and reject paths or excess text before download", async (t) => {
  const item = { ...document, filename: "memo.md" };
  const isolated = { group: true };
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return new Response("本次笔记");
  };
  for (const blocked of [
    [image, document],
    [item, { ...item, size: 65537 }],
    [{ ...item, size: 65536 }, { ...item, size: 1 }],
  ])
    await assert.rejects(
      loadAttachments("qq", blocked, undefined, fetcher, isolated),
      /64 KiB/,
    );
  assert.equal(calls, 0);
  const batch = await loadAttachments("qq", Array(9).fill(item), undefined, fetcher, isolated);
  t.after(batch.cleanup);
  assert.equal(batch.files.length, 9);
  assert.ok(batch.files.every((f) => f.text === "本次笔记"));
  await assert.rejects(
    loadAttachments("qq", [item, item], undefined, async () => new Response("a".repeat(33000)), isolated),
    /64 KiB/,
  );
  const full = await loadAttachments(
    "qq", [document], undefined, async () => new Response(pdf), { group: true, isolated: false },
  );
  t.after(full.cleanup);
  assert.equal(full.files[0].kind, "document");
});

test("source code and patches are UTF-8 text with inert local filenames", async (t) => {
  const source = "console.log('sample')";
  const items = ["app.js", "main.PY", "fix.patch", "entry.tsx"].map(
    (filename) => ({ ...document, filename }),
  );
  const batch = await loadAttachments(
    "qq",
    items,
    undefined,
    async () => new Response(source),
    { group: true, isolated: true },
  );
  t.after(batch.cleanup);
  for (const [i, file] of batch.files.entries()) {
    assert.equal(file.name, items[i].filename);
    assert.equal(file.text, source);
    assert.match(file.path, /\.txt$/);
    assert.equal(await readFile(file.path, "utf8"), source);
  }
  for (const bytes of [Buffer.of(0xff), Buffer.of(0)])
    await rejects([items[0]], /附件格式/, async () => new Response(bytes));
});

test("QQ SDK delivers only the owner's fresh top-level attachments, even with an empty caption", async (t) => {
  const messages = [];
  const downloads = [];
  let listener;
  const event = {
    id: "1",
    author: { user_openid: "owner" },
    timestamp: new Date().toISOString(),
    message_type: 103,
    msg_elements: [{ msg_idx: "quoted", attachments: [image] }],
    attachments: [
      {
        ...image,
        url: url.replace("https:", "http:"),
        filename: "picture.png",
      },
      {
        ...document,
        url: "//multimedia.nt.qq.com.cn/download?fileid=2%2F3&token=a+b",
        size: pdf.length,
      },
    ],
  };
  const { msg } = dispatchEvent("C2C_MESSAGE_CREATE", event, "app");
  const quote = dispatchEvent(
    "C2C_MESSAGE_CREATE",
    {
      ...event,
      id: "2",
      content: "仅引用",
      attachments: [],
    },
    "app",
  ).msg;
  const service = qqChannel(
    { appId: "app", owner: "owner" },
    {
      secret: "never-sent",
      fetcher: async (href, init) => {
        safeRequest(init);
        downloads.push(href);
        return new Response(downloads.length === 1 ? png : pdf);
      },
      factory: () => ({
        on(event, fn) {
          if (event === "message") listener = fn;
        },
        async start() {
          for (const item of [
            { ...msg, senderId: "stranger" },
            { ...msg, timestamp: new Date(1).toISOString() },
            { ...msg, senderIsBot: true },
            { ...msg, kind: "guild" },
            msg,
            quote,
          ])
            await listener({}, item);
        },
        stop() {},
      }),
    },
  );
  await service.listen(
    (entry) => messages.push(entry),
    new AbortController().signal,
  );
  assert.equal(downloads.length, 0);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].text, "");
  assert.equal(messages[1].text, "仅引用");
  assert.equal(messages[1].loadAttachments, undefined);
  assert.doesNotMatch(JSON.stringify(messages), /fileid|ticket|周报/);
  const { files, cleanup } = await messages[0].loadAttachments();
  t.after(cleanup);
  assert.deepEqual(downloads, [
    url,
    "https://multimedia.nt.qq.com.cn/download?fileid=2%2F3&token=a+b",
  ]);
  assert.deepEqual(
    files.map((f) => f.kind),
    ["image", "document"],
  );
  assert.equal(files[1].name, "周报.pdf");
  assert.equal(path.basename(files[1].path), "attachment-2.pdf");
  assert.deepEqual(await readFile(files[0].path), png);
  assert.deepEqual(await readFile(files[1].path), pdf);
  assert.equal(files[1].text, undefined);
  if (process.platform !== "win32")
    assert.equal((await lstat(files[0].path)).mode & 0o077, 0);
  await cleanup();
  await assert.rejects(lstat(path.dirname(files[0].path)), { code: "ENOENT" });
});

test("iLink decrypts image and file, preserving only the owner's caption", async (t) => {
  const stop = new AbortController();
  const incoming = {
    message_type: 1,
    from_user_id: "owner",
    context_token: "my-secret",
    create_time_ms: Date.now(),
    message_id: 7,
    item_list: [
      { type: 1, text_item: { text: "帮我看一下" } },
      {
        type: 2,
        image_item: {
          aeskey: key.toString("hex"),
          media: { aes_key: "unused", encrypt_query_param: "a+b/" },
        },
      },
      fileItem,
    ],
  };
  const seen = [];
  const downloads = [];
  const service = weixinChannel(
    { bot: "bot", owner: "owner", token: "fixture" },
    {
      fetcher: async (href, opts) => {
        if (href.endsWith("/getupdates"))
          return Response.json({
            msgs: [
              { ...incoming, from_user_id: "stranger" },
              { ...incoming, group_id: "room" },
              { ...incoming, create_time_ms: 1 },
              incoming,
            ],
            get_updates_buf: "done",
          });
        safeRequest(opts);
        downloads.push(href);
        return new Response(encrypted(downloads.length === 1 ? png : pdf));
      },
    },
  );
  await service.listen((m) => seen.push(m), stop.signal, {
    data: {},
    update() {
      stop.abort();
    },
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].text, "帮我看一下");
  assert.equal(downloads.length, 0);
  const { files, cleanup } = await seen[0].loadAttachments();
  t.after(cleanup);
  assert.deepEqual(downloads, [
    "https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=a%2Bb%2F",
    fileItem.file_item.media.full_url,
  ]);
  assert.deepEqual(await readFile(files[0].path), png);
  assert.deepEqual(await readFile(files[1].path), pdf);
});

test("iLink prefers media.full_url over query fallback for images and files", async (t) => {
  const file = structuredClone(fileItem);
  file.file_item.media.encrypt_query_param = "unused";
  const full_url =
    "https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=a%2Bb%2F";
  const requests = [];
  for (const aes_key of [undefined, b64(key)]) {
    const items = [
      {
        type: 2,
        image_item: {
          media: { aes_key, full_url, encrypt_query_param: "unused" },
        },
      },
      file,
    ];
    const { files, cleanup } = await loadAttachments(
      "weixin",
      items,
      undefined,
      async (href) => {
        requests.push(href);
        return new Response(
          href === full_url ? (aes_key ? encrypted(png) : png) : encrypted(pdf),
        );
      },
    );
    t.after(cleanup);
    assert.deepEqual(await readFile(files[0].path), png);
    assert.deepEqual(await readFile(files[1].path), pdf);
    assert.deepEqual(requests.splice(0), [
      full_url,
      file.file_item.media.full_url,
    ]);
  }
  await rejects(
    [
      {
        type: 4,
        file_item: {
          file_name: "no-key.pdf",
          media: { encrypt_query_param: "private-ticket" },
        },
      },
    ],
    /附件格式/,
    undefined,
    "weixin",
  );
  await rejects(
    [fileItem],
    /附件格式/,
    async () => new Response(encrypted(Buffer.alloc(pdf.length))),
    "weixin",
  );
});

test("all metadata is checked before any download, including channel-specific URLs", async () => {
  for (const bad of [
    "https://127.0.0.1/download",
    "file:///secret",
    "http://gchat.qpic.cn:8443/file",
    "http://gchat.qpic.cn.evil.example/file",
    "http://127.0.0.1:80/file",
    "http://gchat.qpic.cn@localhost/file",
    "//localhost/file",
    "https://foo.qpic.cn.localhost/file",
    "https://qpic.cn@foo.example/file",
    "https://a.qpic.cn:8443/file",
    "https://a.qpic.cn/file#frag",
    "https://novac2c.cdn.weixin.qq.com/file",
  ])
    await rejects([image, { ...document, url: bad }], /附件格式/);
  const bad = structuredClone(fileItem);
  bad.file_item.media.encrypt_query_param = "ignored";
  for (const value of [
    url,
    "http://novac2c.cdn.weixin.qq.com/file",
    "//novac2c.cdn.weixin.qq.com/file",
  ]) {
    bad.file_item.media.full_url = value;
    await rejects([bad], /附件格式/, undefined, "weixin");
  }
  for (const filename of ["../a.pdf", "a:b.txt", "..\\b.pdf", "a\u202epdf.txt"])
    await rejects([{ ...document, filename }], /附件格式/);
  for (const filename of ["a.exe", "run.cmd", "a.svg", "a.docm", "a.zip"])
    await rejects([{ ...document, filename }], /仅支持/);
  await rejects(Array(10).fill(image), /最多/);
  await rejects(Array(2).fill({ ...image, size: 101 * 1024 * 1024 }), /最多/);
  await rejects([{ ...document, size: 200 * 1024 * 1024 + 1 }], /200 MiB/);
});

test("response limits and malformed content fail with safe errors", async () => {
  await rejects(
    [document],
    /最多/,
    async () =>
      new Response(pdf, { headers: { "Content-Length": "209715201" } }),
  );
  await rejects([document], /附件格式/, async () => new Response("not a PDF"));
  await rejects(
    [{ ...document, filename: "bad.docx" }],
    /附件格式/,
    async () => new Response(pdf),
  );
  await rejects(
    [{ ...document, filename: "bad.txt" }],
    /附件格式/,
    async () => new Response(Buffer.of(255)),
  );
  await rejects([image], /附件格式/, async () => new Response(pdf));
  await rejects([image], /下载失败/, async () => Response.redirect(url));
  await rejects([image], /下载失败/, async () => {
    throw Error("my-secret");
  });
  const huge = Buffer.from(png);
  huge.writeUInt32BE(8000, 16);
  huge.writeUInt32BE(8000, 20);
  await rejects([image], /图片尺寸过大/, async () => new Response(huge));
});

test("the receiver allows exactly 200 MiB of plaintext and excludes WeChat padding", async (t) => {
  const size = 200 * 1024 * 1024;
  const msg = structuredClone(fileItem);
  msg.file_item.file_name = "notes.txt";
  msg.file_item.len = String(size);
  delete msg.file_item.md5;
  async function* stream() {
    const cipher = createCipheriv("aes-128-ecb", key, null);
    const block = Buffer.alloc(256 * 1024, 65);
    for (let n = 0; n < size; n += block.length) yield cipher.update(block);
    yield cipher.final();
  }
  const { files, cleanup } = await loadAttachments(
    "weixin", [msg], undefined, async () =>
      new Response(stream(), { headers: { "content-length": String(size + 16) } }),
  );
  t.after(cleanup);
  assert.equal((await lstat(files[0].path)).size, size);
  assert.equal(files[0].text, undefined);
});

test("declared sizes reserve the remaining message budget before any oversized body is consumed", async () => {
  let downloads = 0;
  let reads = 0;
  const get = async () => {
    downloads++;
    return {
      status: 200,
      headers: new Headers({ "content-length": "8192" }),
      body: { async *[Symbol.asyncIterator]() { reads++; yield pdf; } },
    };
  };
  await rejects([image, { ...document, size: 200 * 1024 * 1024 - 1 }], /200 MiB/, get);
  await rejects([{ ...document, size: pdf.length }], /附件格式/, get);
  assert.equal(downloads, 2);
  assert.equal(reads, 0);
});

test("text has a combined 64 KiB inline limit, disk file stays complete", async (t) => {
  const items = ["a.txt", "b.csv", "b.csv"].map((filename, index) => ({
    filename,
    url: [
      "//gchat.qpic.cn/download",
      "http://gchat.qpic.cn:80/download",
      "https://gchat.qpic.cn:443/download",
    ][index],
  }));
  const text = "文字".repeat(5000);
  const { files, cleanup } = await loadAttachments(
    "qq",
    items,
    undefined,
    async (href) => {
      assert.equal(href, "https://gchat.qpic.cn/download");
      return new Response(text);
    },
  );
  t.after(cleanup);
  assert.deepEqual(
    files.map((file) => file.text),
    [text, text, undefined],
  );
  assert.equal(await readFile(files[2].path, "utf8"), text);
  assert.notEqual(files[1].path, files[2].path);
});

test("abort before retrieval makes no network request", async () => {
  const ac = new AbortController();
  ac.abort();
  let calls = 0;
  await assert.rejects(
    loadAttachments("qq", [image], ac.signal, async () => {
      calls++;
    }),
    { name: "AbortError" },
  );
  assert.equal(calls, 0);
});

test("streamed limits cover unknown lengths and failed batches leave no earlier file", async (t) => {
  const { mkdtemp, readdir, rmdir } = await import("node:fs/promises");
  const root = await mkdtemp(path.join(os.tmpdir(), "im-download-test-"));
  t.after(() => rmdir(root));
  t.mock.method(os, "tmpdir", () => root);
  let count = 0;
  const megabyte = Buffer.alloc(1024 * 1024);
  await rejects([image, document], /最多/, async () =>
    ++count === 1
      ? new Response(png)
      : new Response(Readable.from(Array(200).fill(megabyte))),
  );
  assert.equal(count, 2);
  assert.deepEqual(await readdir(root), []);
});

test("static GIF, WebP and JPEG headers are validated and written using inferred extensions", async (t) => {
  const fixtures = [
    Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
    Buffer.from(
      "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
      "base64",
    ),
    Buffer.from(
      "ffd8ffc0000b080001000101011100ffda0008010100003f00ffd9",
      "hex",
    ),
  ];
  let i = 0;
  const result = await loadAttachments(
    "qq",
    Array(3).fill(image),
    undefined,
    async () => new Response(fixtures[i++]),
  );
  t.after(result.cleanup);
  assert.deepEqual(
    result.files.map((f) => path.extname(f.path)),
    [".gif", ".webp", ".jpg"],
  );
  const animated = Buffer.concat([
    fixtures[0].subarray(0, -1),
    fixtures[0].subarray(19),
  ]);
  await rejects([image], /仅支持/, async () => new Response(animated));
});

// Minimal ZIP directories with empty members. The adapter only validates
// headers, never opens an Office application or extracts an archive.
function archive(...names) {
  const files = [];
  const entries = [];
  let offset = 0;
  for (const name of names) {
    const file = Buffer.alloc(30 + name.length);
    file.writeUInt32LE(0x04034b50);
    file.writeUInt16LE(name.length, 26);
    file.write(name, 30);
    const entry = Buffer.alloc(46 + name.length);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    entry.write(name, 46);
    offset += file.length;
    files.push(file);
    entries.push(entry);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(Buffer.concat(entries).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...entries, end]);
}
test("Open XML requires the matching main document and rejects macro entries and oversized declarations", async (t) => {
  const item = { ...document, filename: "notes.docx" };
  const names = ["[Content_Types].xml", "word/document.xml"];
  const { cleanup } = await loadAttachments(
    "qq",
    [item],
    undefined,
    async () => new Response(archive(...names)),
  );
  t.after(cleanup);
  for (const other of ["word/vbaProject.bin", "../escape", "a\\b", names[1]])
    await rejects(
      [item],
      /附件格式/,
      async () => new Response(archive(...names, other)),
    );
  const zip = archive(...names);
  zip.writeUInt32LE(201 * 1024 * 1024, zip.indexOf("PK\x01\x02") + 24);
  await rejects([item], /仅支持/, async () => new Response(zip));
  await rejects(
    [{ ...item, filename: "notes.xlsx" }],
    /附件格式/,
    async () => new Response(archive(...names)),
  );
});

test("CDN TLS pins host and permits an all-public or all-TUN system DNS answer only", async (t) => {
  let addresses;
  let lookups = 0;
  let connections = 0;
  t.mock.method(dns, "lookup", (host, options, done) => {
    assert.equal(host, new URL(url).hostname);
    assert.deepEqual(options, { family: 4, all: true });
    lookups++;
    done(
      null,
      addresses.map((address) => ({ family: 4, address })),
    );
  });
  t.mock.method(https, "get", (target, options, callback) => {
    const req = new EventEmitter();
    assert.equal(target.href, url);
    assert.equal(options.servername, target.hostname);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
    assert.equal(options.headers, undefined);
    queueMicrotask(() =>
      options.lookup(target.hostname, {}, (err, address) => {
        if (err) return req.emit("error", err);
        assert.equal(address, addresses[0]);
        connections++;
        const body = Readable.from([png]);
        body.statusCode = 200;
        body.headers = {};
        callback(body);
      }),
    );
    return req;
  });
  for (addresses of [["8.8.8.8"], ["198.18.1.1", "198.19.255.254"]]) {
    const { cleanup } = await loadAttachments("qq", [
      { ...image, url: url.replace("https:", "http:") },
    ]);
    await cleanup();
  }
  for (addresses of [
    [],
    ["127.0.0.1"],
    ["198.18.1.1", "8.8.8.8"],
    ["198.19.1.2", "192.168.1.1"],
    ["8.8.8.8", "10.0.0.1"],
  ]) {
    await assert.rejects(loadAttachments("qq", [image]), /下载失败/);
  }
  assert.equal(connections, 2);
  assert.equal(lookups, 7);
});
