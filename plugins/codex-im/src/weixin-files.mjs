import { createCipheriv, randomBytes } from "node:crypto";
import { MAX_FILE_BYTES, MAX_FILE_MIB } from "./config.mjs";
import { fileChunks, fileDigests, transferSignal } from "./files.mjs";

const legacyCdn = "https://novac2c.cdn.weixin.qq.com/c2c/upload";

function uploadUrl(ticket, fileKey) {
  if (
    typeof ticket?.upload_full_url === "string" &&
    ticket.upload_full_url.trim()
  ) {
    let u;
    try {
      u = new URL(ticket.upload_full_url);
    } catch {}
    if (
      !u ||
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      u.hash ||
      !/(^|\.)weixin\.qq\.com$/.test(u.hostname)
    ) {
      throw Error("Unrecognized WeChat CDN address; file was not uploaded.");
    }
    return u.toString();
  }
  if (typeof ticket?.upload_param !== "string" || !ticket.upload_param.trim())
    throw Error("WeChat did not issue an attachment upload ticket.");
  const u = new URL(legacyCdn);
  u.searchParams.set("encrypted_query_param", ticket.upload_param);
  u.searchParams.set("filekey", fileKey);
  return u.toString();
}

// The caller supplies an already-authorized byte snapshot, never a user-supplied URL or path.
// Wire field formats follow Tencent/openclaw-weixin's file upload and sendFileMessageWeixin.
export async function uploadAttachment(
  file,
  owner,
  call,
  fetcher,
  signal,
  image = false,
  video = false,
) {
  const { name, bytes } = file || {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    /^[.]{1,2}$/.test(name) ||
    /[\\/\x00-\x1f\x7f]/u.test(name) ||
    !Buffer.isBuffer(bytes) ||
    !bytes.length ||
    bytes.length > MAX_FILE_BYTES
  )
    throw Error(
      `WeChat needs a nonempty local attachment up to ${MAX_FILE_MIB} MiB with a plain filename.`,
    );
  const uploadSignal = transferSignal(signal);
  uploadSignal.throwIfAborted();
  if (image && video) throw Error("Choose either an image or video preview.");
  if (image) (await import("./inbound.mjs")).validatePreview(file);
  if (video) (await import("./inbound.mjs")).validateVideo(file, "weixin");
  const [rawfilemd5] = await fileDigests(bytes, uploadSignal, "md5");
  const key = randomBytes(16);
  const keyHex = key.toString("hex");
  const fileKey = randomBytes(16).toString("hex");
  const filesize = bytes.length - (bytes.length % 16) + 16;
  const ticket = await call(
    "getuploadurl",
    {
      filekey: fileKey,
      media_type: image ? 1 : video ? 2 : 3,
      to_user_id: owner,
      rawsize: bytes.length,
      rawfilemd5,
      filesize,
      no_need_thumb: true,
      aeskey: keyHex,
    },
    uploadSignal,
  );
  const url = uploadUrl(ticket, fileKey);
  const cipher = createCipheriv("aes-128-ecb", key, null);
  uploadSignal.throwIfAborted();
  let receipt;
  try {
    // The CDN gets ciphertext only. Never copy iLink Authorization or reply context here.
    receipt = await fetcher(url, {
      method: "POST",
      redirect: "error",
      signal: uploadSignal,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(filesize),
      },
      duplex: "half",
      body: fileChunks(bytes, uploadSignal, cipher),
    });
  } catch {
    signal?.throwIfAborted();
    throw Error("WeChat CDN upload did not finish; the DM was not sent.");
  }
  const param = receipt.headers.get("x-encrypted-param");
  // There is no response body in the protocol. Discard it even on an HTTP error.
  await receipt.body?.cancel().catch(() => {});
  uploadSignal.throwIfAborted();
  if (receipt.status !== 200 || !param?.trim())
    throw Error(
      "WeChat CDN did not confirm the attachment (HTTP " +
        receipt.status +
        "); the DM was not sent.",
    );
  const media = {
    encrypt_query_param: param,
    // The protocol expects Base64 of ASCII hex (not Base64 of the 16 raw bytes).
    aes_key: Buffer.from(keyHex, "ascii").toString("base64"),
    encrypt_type: 1,
  };
  if (image) return { type: 2, image_item: { media, mid_size: filesize } };
  if (video) return { type: 5, video_item: { media, video_size: filesize } };
  return {
    type: 4,
    file_item: { file_name: name, len: String(bytes.length), media },
  };
}
