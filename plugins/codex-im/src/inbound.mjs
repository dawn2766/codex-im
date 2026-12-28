// Imported lazily, after sender, duplicate, busy and mode checks.
// No bearer credentials, conversation IDs or local paths are sent to a CDN.
import { createDecipheriv } from "node:crypto";
import dns from "node:dns";
import { lstat, mkdtemp, open, rmdir, unlink } from "node:fs/promises";
import https from "node:https";
import { isIPv4 } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { isUtf8 } from "node:buffer";
import { debuglog } from "node:util";
import { publicIPv4 } from "./net.mjs";
import { MAX_FILE_BYTES, MAX_FILE_MIB } from "./config.mjs";
import {
  fileDigests,
  FileSelectionError,
  isMP4Video,
  previewCandidate,
  transferSignal,
  videoCandidate,
} from "./files.mjs";

const maxItems = 9;
const isolatedHint =
  "本群仅支持静态图片和合计 64 KiB 以内的 UTF-8 文本。请将其他文档转换为图片或分段发文字。";
const unsupported =
  "仅支持静态 JPG、PNG、WebP、GIF 图片，PDF、DOCX、XLSX、PPTX 和常见 UTF-8 文本。私聊还支持 MP4 视频。请转换后重发。";
const invalid = "附件格式、内容或大小不符。请检查文件，重新发送原件。";
const unavailable = "附件下载失败或已过期。请检查网络后重新发送。";
class AttachmentError extends FileSelectionError {
  constructor(message) {
    super(message);
    this.publicMessage = message;
  }
}
function check(ok, message = invalid) {
  if (!ok) throw new AttachmentError(message);
}

const cdns = {
  qq: /^(?:grouptalk\.c2c\.qq\.com|(?:[\w-]+\.)*(?:qpic\.cn|ugcimg\.cn|nt\.qq\.com(?:\.cn)?|(?:qfile|file|filetransfer|qqbot)\.qq\.com))$/,
  weixin: /^(?:[\w-]+\.)*cdn\.weixin\.qq\.com$/,
};
function cdnURL(channel, raw) {
  check(typeof raw === "string" && raw.length <= 8192);
  // QQ forwards attachment URLs verbatim. Upgrade legacy links before any
  // request, then apply the same HTTPS and CDN checks as for absolute URLs.
  if (channel === "qq")
    raw = raw.startsWith("//")
      ? "https:" + raw
      : raw.replace(/^http:\/\/([a-z0-9.-]+)(?::80)?\//i, "https://$1/");
  check(
    /^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(raw) &&
      !/[\x00-\x20\\#\x7f]/.test(raw),
  );
  const url = new URL(raw);
  check(url.hostname.length <= 253 && cdns[channel].test(url.hostname));
  return url;
}

// Some system tunnel adapters map all Tencent CDN answers to 198.18/15.
// Permit only homogeneous sets on the validated CDN, and keep TLS pinned to
// the original hostname. Never forward these URLs to an external resolver.
function download(channel, url, signal) {
  // Node's built-in HTTP debug output can contain signed CDN query strings.
  check(!debuglog("http").enabled && !debuglog("https").enabled, unavailable);
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          agent: false,
          family: 4,
          signal,
          servername: url.hostname,
          rejectUnauthorized: true,
          lookup(host, _opts, done) {
            if (url.hostname !== host || !cdns[channel].test(host))
              return done(Error("CDN unavailable"));
            dns.lookup(host, { family: 4, all: true }, (err, rows) => {
              if (
                err ||
                !rows?.length ||
                !(
                  rows.every((r) => publicIPv4(r.address)) ||
                  rows.every(
                    ({ address }) =>
                      isIPv4(address) && /^198\.1[89]\./.test(address),
                  )
                )
              )
                return done(Error("CDN unavailable"));
              done(null, rows[0].address, 4);
            });
          },
        },
        (body) => {
          resolve({
            body,
            status: body.statusCode,
            headers: { get: (key) => body.headers[key] },
          });
        },
      )
      .on("error", reject);
  });
}

async function receive(channel, file, budget, signal, fetcher, tooLarge) {
  const { url, key } = file;
  const declared = file.image ? 0 : Number(file.size || 0);
  const max = Math.min(
    budget,
    file.wireSize ? file.wireSize - 1 : declared || budget,
  );
  const excess = max < budget ? invalid : tooLarge;
  const wireLimit = key ? max - (max % 16) + 16 : max;
  if (file.wireSize) check(file.wireSize <= wireLimit, tooLarge);
  const response =
    fetcher === fetch
      ? await download(channel, url, signal)
      : await fetcher(url.href, {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          signal,
        });
  const { body, headers } = response;
  let data;
  try {
    check(response.status === 200 && body && !response.redirected, unavailable);
    check(
      !headers.get("content-encoding") ||
        headers.get("content-encoding") === "identity",
    );
    const expected = headers.get("content-length");
    if (expected != null) {
      check(/^\d+$/.test(expected) && Number(expected) > 0);
      check(Number(expected) <= wireLimit, excess);
      if (declared || file.wireSize) check(Number(expected) === wireLimit);
    }
    // Grow a single plaintext buffer only as bytes arrive. WeChat's AES
    // padding counts on the wire but not against the per-message allowance.
    const decrypt = key && createDecipheriv("aes-128-ecb", key, null);
    data = new ArrayBuffer(0, { maxByteLength: max });
    const plain = new Uint8Array(data);
    let received = 0,
      length = 0;
    const append = (chunk) => {
      const end = length + chunk.length;
      check(end <= max, excess);
      if (end > data.byteLength)
        data.resize(Math.min(max, Math.max(end, data.byteLength + 256 * 1024)));
      plain.set(chunk, length);
      length = end;
    };
    for await (const chunk of body) {
      signal.throwIfAborted();
      received += chunk.length;
      check(received <= wireLimit, excess);
      if (expected != null) check(received <= Number(expected));
      append(decrypt ? decrypt.update(chunk) : chunk);
    }
    check(received && (expected == null || Number(expected) === received));
    if (file.wireSize) check(received === file.wireSize);
    if (decrypt) append(decrypt.final());
    return Buffer.from(data, 0, length);
  } catch (err) {
    data?.resize(0);
    throw err;
  } finally {
    body?.destroy?.();
    await body?.cancel?.().catch(() => {});
  }
}

// Tencent/openclaw-weixin accepts base64(raw key), base64(ASCII hex) or
// image_item.aeskey (hex). Only images may arrive without encryption.
function weixin(item) {
  const image = item.type === 2;
  const video = item.type === 5;
  const file = image
    ? item.image_item
    : video
      ? item.video_item
      : item.file_item;
  const media = file?.media;
  check(media && (image || video || item.type === 4));
  let key;
  if (image && file.aeskey) {
    check(
      typeof file.aeskey === "string" && /^[\da-f]{32}$/i.test(file.aeskey),
    );
    key = Buffer.from(file.aeskey, "hex");
  } else if (media.aes_key) {
    check(typeof media.aes_key === "string" && media.aes_key.length <= 44);
    key = Buffer.from(media.aes_key, "base64");
    check(key.toString("base64") === media.aes_key);
    if (key.length === 32 && /^[\da-f]{32}$/i.test(key.toString("latin1")))
      key = Buffer.from(key.toString("latin1"), "hex");
    check(key.length === 16);
  }
  check(image || key);
  let url = media.full_url;
  if (!url) {
    const query = media.encrypt_query_param;
    check(typeof query === "string" && query.length && query.length <= 8192);
    url =
      "https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=" +
      encodeURIComponent(query);
  }
  // Unlike file_item.len, video_size includes the final AES padding block.
  if (video) {
    const wireSize = file.video_size;
    if (wireSize != null)
      check(
        Number.isSafeInteger(wireSize) && wireSize > 0 && wireSize % 16 === 0,
      );
    if (file.video_md5)
      check(
        typeof file.video_md5 === "string" &&
          /^[a-f0-9]{32}$/i.test(file.video_md5),
      );
    return { video, url, wireSize, md5: file.video_md5, key };
  }
  return {
    image,
    url,
    name: file.file_name,
    size: file.len,
    md5: file.md5,
    key,
  };
}

const images = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
// Source files and patches are always stored with a .txt extension.
const sourceText = new Set(
  "diff patch py ts js tsx jsx mjs cjs css html go rs java c h cpp sql toml ini".split(
    " ",
  ),
);
const texts = new Set([
  ...sourceText,
  "txt",
  "md",
  "csv",
  "tsv",
  "json",
  "log",
  "yaml",
  "yml",
  "xml",
]);
const office = {
  docx: "word/document.xml",
  xlsx: "xl/workbook.xml",
  pptx: "ppt/presentation.xml",
};
function describe(channel, item, group) {
  let file;
  if (channel === "weixin") file = weixin(item);
  else {
    const mime = item.content_type?.toLowerCase();
    const image = mime?.startsWith("image/");
    const video =
      mime === "video/mp4" || mime === "video" || mime === "application/mp4";
    if (image) check(images.has(mime.slice(6)), unsupported);
    check(
      !mime || image || video || /^(?:application\/|text\/|file$)/.test(mime),
      unsupported,
    );
    file = {
      image,
      video,
      url: item.url,
      name: item.filename,
      size: item.size,
    };
  }
  const { name, size } = file;
  check(file.image || file.video || name, unsupported);
  if (name) {
    check(
      typeof name === "string" &&
        name.isWellFormed() &&
        name.length <= 255 &&
        !/[\\/:<>"|?*\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(name),
    );
    file.ext = path.extname(name).slice(1).toLowerCase();
    if (images.has(file.ext)) file.image = true;
  }
  if (file.video || file.ext === "mp4") {
    check(!group, "MP4 视频仅支持私聊。");
    check(!file.image && (!file.ext || file.ext === "mp4"));
    file.video = true;
  }
  check(
    file.image ||
      file.video ||
      file.ext === "pdf" ||
      texts.has(file.ext) ||
      Object.hasOwn(office, file.ext),
    unsupported,
  );
  if (size != null) {
    check(
      (typeof size === "number" || typeof size === "string") &&
        /^\d{1,12}$/.test(String(size)),
    );
  }
  file.url = cdnURL(channel, file.url);
  return file;
}

function ascii(data, start, length) {
  return data.toString("latin1", start, start + length);
}
function picture(type, width, height) {
  check(width > 0 && height > 0);
  check(
    width <= 8192 && height <= 8192 && width * height <= 20_000_000,
    "图片尺寸过大，请缩小至 2,000 万像素以内且单边不超过 8,192 像素。",
  );
  return type;
}

// Inspect headers without invoking an image decoder. Reject animated inputs.
function imageFormat(data) {
  check(data.length >= 10);
  if (data.readUInt16BE() === 0xffd8) {
    check(data.lastIndexOf(Buffer.of(0xff, 0xd9)) > 10);
    for (let i = 2; i + 10 <= data.length;) {
      check(data[i++] === 0xff);
      while (data[i] === 0xff) i++;
      const marker = data[i++];
      check(i + 2 <= data.length);
      const length = data.readUInt16BE(i);
      check(length >= 2 && i + length <= data.length);
      if (marker >= 0xc0 && marker <= 0xc2) {
        check(length >= 8);
        return picture(
          "jpg",
          data.readUInt16BE(i + 5),
          data.readUInt16BE(i + 3),
        );
      }
      check(marker !== 0xda && marker !== 0xd9);
      i += length;
    }
  }
  if (ascii(data, 0, 8) === "\x89PNG\r\n\x1a\n") {
    check(data.length >= 33);
    check(data.readUInt32BE(8) === 13 && ascii(data, 12, 4) === "IHDR");
    for (let i = 33; i + 12 <= data.length;) {
      const type = ascii(data, i + 4, 4);
      i += 12 + data.readUInt32BE(i);
      check(i <= data.length);
      check(type !== "acTL", unsupported);
      if (type === "IDAT")
        return picture("png", data.readUInt32BE(16), data.readUInt32BE(20));
    }
  }
  if (ascii(data, 0, 4) === "RIFF" && ascii(data, 8, 4) === "WEBP") {
    for (let i = 12; i + 8 <= data.length;) {
      const type = ascii(data, i, 4);
      const len = data.readUInt32LE(i + 4);
      i += 8;
      check(i + len <= data.length);
      if (type === "VP8X") {
        check(len >= 10 && !(data[i] & 2), unsupported);
        picture(
          "webp",
          1 + data.readUIntLE(i + 4, 3),
          1 + data.readUIntLE(i + 7, 3),
        );
      }
      if (type === "VP8 ") {
        check(len >= 10 && ascii(data, i + 3, 3) === "\x9d\x01\x2a");
        return picture(
          "webp",
          data.readUInt16LE(i + 6) & 16383,
          data.readUInt16LE(i + 8) & 16383,
        );
      }
      if (type === "VP8L") {
        check(len >= 5 && data[i] === 0x2f);
        const bits = data.readUInt32LE(i + 1);
        return picture("webp", 1 + (bits & 16383), 1 + ((bits >>> 14) & 16383));
      }
      i += len + (len & 1);
    }
  }
  if (/^GIF8[79]a$/.test(ascii(data, 0, 6))) {
    const table = (flags) => (flags & 128 ? 6 << (flags & 7) : 0);
    let frames = 0;
    for (let i = 13 + table(data[10]); i < data.length;) {
      const block = data[i++];
      if (block === 0x3b && frames === 1)
        return picture("gif", data.readUInt16LE(6), data.readUInt16LE(8));
      if (block === 0x2c) {
        check(++frames === 1, unsupported);
        check(i + 10 <= data.length);
        picture("gif", data.readUInt16LE(i + 4), data.readUInt16LE(i + 6));
        i += 10 + table(data[i + 8]);
      } else {
        check(block === 0x21);
        i++;
      }
      while (data[i]) i += 1 + data[i];
      i++;
    }
  }
  throw new AttachmentError(invalid);
}

// Sending a native preview is explicit. Never infer the type just from a name.
export function validatePreview({ name, bytes }) {
  check(previewCandidate(name, bytes.length));
  const ext = path.extname(name).slice(1).toLowerCase();
  check(imageFormat(bytes) === (ext === "jpeg" ? "jpg" : ext));
  check(
    ext === "png"
      ? ascii(bytes, bytes.length - 8, 4) === "IEND"
      : bytes.readUInt16BE(bytes.length - 2) === 0xffd9,
  );
}

export function validateVideo({ name, bytes }, channel) {
  check(
    videoCandidate(name, bytes.length, channel) && isMP4Video(bytes),
    channel === "qq"
      ? "请发送含视频轨道且不超过 30 MB 的 MP4。也可用 /file 发送原件。"
      : "请发送含视频轨道的 MP4。也可用 /file 发送原件。",
  );
}

// Verify the Open XML directory and declared expansion budget. Never extract,
// execute or choose a path from member names. Reject encrypted/macro packages.
function validateOffice(data, main) {
  const end = data.lastIndexOf("PK\x05\x06", undefined, "latin1");
  check(
    end >= 0 && end + 22 <= data.length && data.readUInt32LE() === 0x04034b50,
  );
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  let size = 0;
  const names = new Set();
  check(count <= 4096 && offset + data.readUInt32LE(end + 12) === end);
  for (let n = 0; n < count; n++) {
    check(data.readUInt32LE(offset) === 0x02014b50);
    check(!(data.readUInt16LE(offset + 8) & 1));
    check([0, 8].includes(data.readUInt16LE(offset + 10)));
    size += data.readUInt32LE(offset + 24);
    check(size <= MAX_FILE_BYTES, unsupported);
    const length = data.readUInt16LE(offset + 28);
    check(length > 0 && length < 1024);
    const name = ascii(data, offset + 46, length);
    check(
      !names.has(name) &&
        !/(?:^\/|\\|:|\x00|(?:^|\/)\.\.(?:\/|$)|vbaproject\.bin$)/i.test(name),
    );
    names.add(name);
    const start = data.readUInt32LE(offset + 42);
    check(
      data.readUInt32LE(start) === 0x04034b50 &&
        !(data.readUInt16LE(start + 6) & 1) &&
        data.readUInt16LE(start + 8) === data.readUInt16LE(offset + 10) &&
        start +
          30 +
          length +
          data.readUInt16LE(start + 28) +
          data.readUInt32LE(offset + 20) <=
          data.readUInt32LE(end + 16) &&
        data.readUInt16LE(start + 26) === length &&
        ascii(data, start + 30, length) === name,
    );
    offset +=
      46 +
      length +
      data.readUInt16LE(offset + 30) +
      data.readUInt16LE(offset + 32);
    check(offset <= end);
  }
  check(offset === end && names.has("[Content_Types].xml") && names.has(main));
}

async function validate(file, bytes, signal) {
  check(bytes.length > 0);
  if (file.md5)
    check(
      typeof file.md5 === "string" &&
        (await fileDigests(bytes, signal, "md5"))[0] === file.md5.toLowerCase(),
    );
  if (file.image) return imageFormat(bytes);
  if (Number(file.size)) check(bytes.length === Number(file.size));
  if (file.video) {
    check(isMP4Video(bytes), "请发送包含视频轨道的完整 MP4 文件。");
    return "mp4";
  }
  if (file.ext === "pdf")
    check(
      /^%PDF-[12]\.\d/.test(ascii(bytes, 0, 8)) &&
        bytes.subarray(-1024).includes("%%EOF"),
    );
  else if (texts.has(file.ext)) check(isUtf8(bytes) && !bytes.includes(0));
  else validateOffice(bytes, office[file.ext]);
  return sourceText.has(file.ext) ? "txt" : file.ext;
}

export async function loadAttachments(
  channel,
  items,
  taskSignal,
  fetcher = fetch,
  { group = false, isolated = group } = {},
) {
  const signal = transferSignal(taskSignal);
  // Groups are open to all members; use a smaller shared transfer budget.
  const maxMiB = group ? 50 : MAX_FILE_MIB;
  const limit = maxMiB * 1024 * 1024;
  const tooLarge = `一次最多接收 ${maxItems} 个附件，合计不超过 ${maxMiB} MiB。请分开发送。`;
  const files = [];
  const created = [];
  let dir, original, snapshot;
  async function cleanup() {
    if (!dir) return;
    // The task can rename files. Never descend into a replacement directory
    // or delete any paths other than the files written by this invocation.
    const current = await lstat(dir, { bigint: true }).catch(() => null);
    if (
      !current?.isDirectory() ||
      current.isSymbolicLink() ||
      current.dev !== original?.dev ||
      current.ino !== original?.ino
    )
      return;
    for (const target of created)
      await unlink(target).catch((e) => {
        if (e.code !== "ENOENT")
          throw new AttachmentError("临时附件未能清理。");
      });
    await rmdir(dir).catch(() => {});
    dir = undefined;
  }
  try {
    signal.throwIfAborted();
    check(channel === "qq" || channel === "weixin");
    check(
      Array.isArray(items) && items.length && items.length <= maxItems,
      tooLarge,
    );
    const sources = items.map((item) => describe(channel, item, group));
    const minimum = (file) =>
      file.wireSize ? Math.max(1, file.wireSize - 16) : Number(file.size || 0);
    let reserved = sources.reduce((n, file) => n + minimum(file), 0);
    check(reserved <= limit, tooLarge);
    let budget = limit;
    let inline = 64 * 1024;
    if (isolated) {
      let declared = 0;
      for (const file of sources) {
        if (file.image) continue;
        declared += Number(file.size || 0);
        check(texts.has(file.ext) && declared <= inline, isolatedHint);
      }
    }
    for (const file of sources) {
      signal.throwIfAborted();
      reserved -= minimum(file);
      check(budget > reserved, tooLarge);
      const onlyText = isolated && !file.image;
      if (onlyText) check(inline > 0, isolatedHint);
      const bytes = await receive(
        channel,
        file,
        onlyText ? Math.min(inline, budget - reserved) : budget - reserved,
        signal,
        fetcher,
        onlyText ? isolatedHint : tooLarge,
      );
      snapshot = bytes.buffer;
      budget -= bytes.length;
      const ext = await validate(file, bytes, signal);
      signal.throwIfAborted();
      if (!dir) {
        const temp = tmpdir();
        check(path.isAbsolute(temp) && !/^[\\/]{2}/.test(temp), unavailable);
        dir = await mkdtemp(path.join(temp, "codex-im-in-"));
        original = await lstat(dir, { bigint: true });
        check(
          original.isDirectory() && !original.isSymbolicLink(),
          unavailable,
        );
      }
      const filename = "attachment-" + (files.length + 1) + "." + ext;
      const target = path.join(dir, filename);
      const result = {
        path: target,
        name: file.name || filename,
        kind: file.image ? "image" : file.video ? "video" : "document",
        size: bytes.length,
      };
      if (texts.has(ext) && bytes.length <= inline) {
        result.text = bytes.toString("utf8");
        inline -= bytes.length;
      }
      const output = await open(target, "wx", 0o600);
      created.push(target);
      try {
        await output.writeFile(bytes, { signal });
      } finally {
        await output.close();
      }
      // Don't retain an idle listener's last large download until the next GC.
      snapshot.resize(0);
      snapshot = undefined;
      files.push(result);
    }
    signal.throwIfAborted();
    return { files, cleanup };
  } catch (err) {
    snapshot?.resize(0);
    await cleanup();
    taskSignal?.throwIfAborted();
    if (err instanceof AttachmentError) throw err;
    throw new AttachmentError(unavailable);
  }
}
