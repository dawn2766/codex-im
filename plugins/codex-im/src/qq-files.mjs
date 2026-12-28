import { MAX_FILE_BYTES, MAX_FILE_MIB } from "./config.mjs";
import { fileChunks, fileDigests, transferSignal } from "./files.mjs";
import { ApiError, pause } from "./net.mjs";

// @tencent-connect/qqbot-nodejs 1.1.0, protocol/api/media-chunked.ts.
// The QQ API receives metadata. Only the pre-signed COS URLs receive parts.
const directLimit = 5 * 1024 * 1024;
const prefixSize = 10_002_432; // QQ's md5_10m prefix, not 10 MiB.

function partUrls(ticket, size) {
  const { block_size, parts, upload_id } = ticket;
  const invalid = () => Error("QQ returned an invalid file upload plan.");
  if (
    typeof upload_id !== "string" ||
    !upload_id.trim() ||
    !Number.isSafeInteger(block_size) ||
    block_size <= 0 ||
    !Array.isArray(parts) ||
    parts.length > 1024 ||
    parts.length !== Math.ceil(size / block_size)
  )
    throw invalid();
  const urls = [];
  for (const part of parts) {
    const { index, presigned_url: raw } = part ?? {};
    if (
      !Number.isSafeInteger(index) ||
      index < 1 ||
      index > parts.length ||
      urls[index - 1] ||
      typeof raw !== "string" ||
      raw.length > 8192 ||
      !URL.canParse(raw)
    )
      throw invalid();
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !url.search ||
      !/^[a-z0-9-]+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(url.hostname)
    )
      throw invalid();
    urls[index - 1] = url.href;
  }
  return urls;
}

// QQ's SDK designates 40093001 as a pending part receipt. Poll that one
// receipt only, within the upload deadline. No repeat PUT or message send.
async function finishPart(send, part, timeout, signal) {
  const seconds = Number.isFinite(timeout) && timeout > 0 ? timeout : 120;
  const deadline = Date.now() + Math.min(120, seconds) * 1000;
  for (;;) {
    try {
      return await send("upload_part_finish", part);
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        Number(error.code) !== 40093001 ||
        Date.now() + 1000 > deadline
      )
        throw error;
      await pause(1000, signal);
      if (Date.now() > deadline) throw error;
    }
  }
}

async function uploadParts(name, bytes, send, fetcher, signal, file_type) {
  const [whole, sha1] = await fileDigests(bytes, signal, "md5", "sha1");
  const ticket = await send("upload_prepare", {
    file_type,
    file_name: name,
    file_size: bytes.length,
    md5: whole,
    sha1,
    md5_10m:
      bytes.length <= prefixSize
        ? whole
        : (await fileDigests(bytes.subarray(0, prefixSize), signal, "md5"))[0],
  });
  const { upload_id, block_size } = ticket;
  const urls = partUrls(ticket, bytes.length);
  // Serial PUTs bound memory and respect even a single-slot upload plan.
  for (const [i, url] of urls.entries()) {
    signal.throwIfAborted();
    const block = bytes.subarray(i * block_size, (i + 1) * block_size);
    try {
      const receipt = await fetcher(url, {
        method: "PUT",
        headers: { "Content-Length": String(block.length) },
        body: fileChunks(block, signal),
        duplex: "half",
        redirect: "error",
        credentials: "omit",
        signal,
      });
      await receipt.body?.cancel().catch(() => {});
      if (!receipt.ok || receipt.redirected) throw Error();
    } catch {
      signal.throwIfAborted();
      throw Error("QQ part upload failed. No attachment message was sent.");
    }
    const part = {
      upload_id,
      part_index: i + 1,
      block_size: block.length,
      md5: (await fileDigests(block, signal, "md5"))[0],
    };
    await finishPart(send, part, ticket.retry_timeout, signal);
  }
  return send("files", { file_type, upload_id });
}

export async function uploadQQFile(
  file,
  dm,
  post,
  fetcher,
  signal,
  image = false,
  video = false,
) {
  const { name, bytes } = file ?? {};
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_FILE_BYTES)
    throw Error(
      `QQ file upload requires a nonempty file up to ${MAX_FILE_MIB} MiB.`,
    );
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name === "." ||
    name === ".." ||
    /[\\/\x00-\x1f\x7f]/u.test(name) ||
    Buffer.byteLength(name, "utf8") > 255
  )
    throw Error("QQ file upload needs a plain filename up to 255 UTF-8 bytes.");
  const abort = transferSignal(signal);
  abort.throwIfAborted();
  if (image && video) throw Error("Choose either an image or video preview.");
  if (image) (await import("./inbound.mjs")).validatePreview(file);
  if (video) (await import("./inbound.mjs")).validateVideo(file, "qq");
  const file_type = image ? 1 : video ? 2 : 4;
  const send = (path, data) => post(dm + "/" + path, data, 60_000, abort);
  const result =
    bytes.length > directLimit
      ? await uploadParts(name, bytes, send, fetcher, abort, file_type)
      : await send("files", {
          file_type,
          file_name: name,
          file_data: bytes.toString("base64"),
          srv_send_msg: false,
        });
  abort.throwIfAborted();
  if (typeof result?.file_info !== "string" || !result.file_info.trim())
    throw Error(
      "QQ did not confirm the file upload; no attachment message was sent.",
    );
  return result.file_info;
}
