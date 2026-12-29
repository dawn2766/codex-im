import path from "node:path";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { channelName, file, codexHome, MAX_FILE_MIB } from "./config.mjs";
import { sameOrInside } from "./permissions.mjs";

export class FileSelectionError extends Error {}
const MiB = 1024 * 1024;
export const previewCandidate = (name, size) =>
  size > 0 &&
  size <= 20 * MiB &&
  Buffer.byteLength(name) <= 255 &&
  /^\.(?:png|jpe?g)$/i.test(path.extname(name));
// Above 30 MB QQ may silently change a requested video into a file card.
export const videoCandidate = (name, size, channel) =>
  size > 0 &&
  size <= (channel === "qq" ? 30_000_000 : MAX_FILE_MIB * MiB) &&
  Buffer.byteLength(name) <= 255 &&
  path.extname(name).toLowerCase() === ".mp4";

// Lightweight ISO BMFF inspection. Skip media data by length and only descend
// through moov/trak/mdia to a real video handler. Never decode user media.
export function isMP4Video(bytes) {
  let boxes = 0,
    video = false,
    payload = false;
  const tag = (i) => bytes.toString("latin1", i, i + 4);
  const boxPath = ["moov", "trak", "mdia", "hdlr"];
  function scan(start, end, level) {
    while (start < end) {
      if (++boxes > 65536 || end - start < 8) return false;
      let size = bytes.readUInt32BE(start);
      const type = tag(start + 4);
      let body = start + 8;
      if (size === 1) {
        if (end - body < 8) return false;
        size = Number(bytes.readBigUInt64BE(body));
        body += 8;
      } else if (size === 0) size = end - start;
      const next = start + size;
      if (next < body || next > end) return false;
      if (start === 0) {
        const len = next - body;
        if (type !== "ftyp" || len < 8 || len > 4096 || len % 4) return false;
        let mp4 = false;
        for (let i = body; i < next; i += 4)
          if (
            i !== body + 4 &&
            /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(tag(i))
          )
            mp4 = true;
        if (!mp4) return false;
      } else if (level === 0 && type === "mdat" && next > body) payload = true;
      else if (type === boxPath[level]) {
        if (type === "hdlr") {
          if (next - body >= 12 && tag(body + 8) === "vide") video = true;
        } else if (!scan(body, next, level + 1)) return false;
      }
      start = next;
    }
    return true;
  }
  return scan(0, bytes.length, 0) && video && payload;
}
export const FILE_TRANSFER_MS = 300_000;
export function transferSignal(signal) {
  const deadline = AbortSignal.timeout(FILE_TRANSFER_MS);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}
// Yield between blocks so a large checksum does not stall the chat listener.
export async function fileDigests(bytes, signal, ...algorithms) {
  const hashes = algorithms.map((name) => createHash(name));
  const step = 4 * MiB;
  for (let start = 0; start < bytes.length; start += step) {
    if (start) await setImmediate();
    signal.throwIfAborted();
    const block = bytes.subarray(start, start + step);
    for (const hash of hashes) hash.update(block);
  }
  return hashes.map((hash) => hash.digest("hex"));
}
// Give fetch a native stream. Passing a Buffer or async iterator to Request
// would copy the entire snapshot or copy each block a second time.
export function fileChunks(bytes, signal, cipher) {
  let start = 0;
  return new ReadableStream({
    async pull(controller) {
      if (start && start % (4 * MiB) === 0) await setImmediate();
      signal.throwIfAborted();
      if (start === bytes.length) {
        if (cipher) controller.enqueue(cipher.final());
        controller.close();
        return;
      }
      const chunk = bytes.subarray(start, start + 256 * 1024);
      controller.enqueue(cipher ? cipher.update(chunk) : chunk);
      start += chunk.length;
    },
  });
}
function sensitive(relative) {
  return relative
    .split(/[\\/]/)
    .some((part) =>
      /^(?:\.env(?:\..+)?|\.git|\.hg|\.svn|\.ssh|\.gnupg|\.codex|\.aws|\.kube|\.npmrc|\.git-credentials|auth\.json|[^.]+\.auth\.json|credentials?(?:\..+)?|secrets?(?:\..+)?|id_(?:rsa|ecdsa|ed25519)(?:\..+)?|.*\.(?:key|p12|pfx|pem|kdbx))$/i.test(
        part,
      ),
    );
}
export function validFilenameRequest(s) {
  if (
    typeof s !== "string" ||
    !s.trim() ||
    s.length > 4096 ||
    /[\x00-\x1f\x7f]/u.test(s)
  )
    throw Error("Provide one ordinary file path.");
  if (process.platform === "win32") {
    // D:file.txt may resolve against the drive's current directory.
    if (/^[a-z]:(?![\\/])/i.test(s))
      throw Error(
        "Use an absolute path or a workspace-relative path without a drive letter.",
      );
    if (/^[\\/]{2}/.test(s) || s.replace(/^[a-z]:/i, "").includes(":"))
      throw Error(
        "Network/device and alternate-stream file paths are not supported.",
      );
  }
  return s;
}
// Only owner DMs use this path. Capture the bytes once before provider requests.
export async function readExport(
  cfg,
  channel,
  request,
  { image = false, video = false } = {},
) {
  try {
    if (image && video) throw Error("Choose either an image or video preview.");
    return await selectExport(cfg, channel, request, image, video);
  } catch (e) {
    throw new FileSelectionError(
      e instanceof FileSelectionError
        ? e.message
        : e.code
          ? "Could not read the selected export file."
          : e.message,
    );
  }
}
// Only the dedicated im subdirectory is eligible inside CODEX_HOME.
function checkLocation(candidate, home, privateDir) {
  if (sameOrInside(privateDir, candidate))
    throw Error("Codex IM private state cannot be sent.");
  const workspace = path.join(home, "im");
  const inCodex = sameOrInside(home, candidate);
  const base = inCodex ? workspace : path.parse(candidate).root;
  if (
    (inCodex && !sameOrInside(workspace, candidate)) ||
    sensitive(path.relative(base, candidate))
  )
    throw Error("Cannot send a credential or metadata file.");
}

async function selectExport(cfg, channel, request, image, video) {
  channelName(channel);
  // Windows “Copy as path” includes quotes around the selected path.
  const raw = validFilenameRequest(
    typeof request === "string"
      ? request.replace(/^"([^"]+)"$/, "$1")
      : request,
  );
  const workspace = cfg.workspace;
  if (!path.isAbsolute(raw) && !path.isAbsolute(workspace || ""))
    throw Error("Use an absolute file path when no workspace is set.");
  const requested = path.resolve(workspace || "", raw);
  validFilenameRequest(requested);
  const privateDir = path.resolve(path.dirname(file("config.json")));
  const home = codexHome();
  try {
    const [actual, realHome, realPrivate] = await Promise.all([
      realpath(requested),
      realpath(home).catch(() => home),
      realpath(privateDir).catch(() => privateDir),
    ]);
    // Windows may expand an 8.3 profile name when selecting the workspace.
    // Check the requested spelling against the matching home, then the
    // resolved path against the real directories independently.
    const requestedHome = sameOrInside(home, requested) ? home : realHome;
    checkLocation(requested, requestedHome, privateDir);
    checkLocation(actual, realHome, realPrivate);
    // A configured workspace may itself be an OS directory alias. Reject
    // links below it, including a redirected default IM workspace.
    let cursor =
      workspace && sameOrInside(workspace, requested)
        ? path.resolve(workspace)
        : path.parse(requested).root;
    if (sameOrInside(requestedHome, requested)) cursor = requestedHome;
    for (const part of path.relative(cursor, requested).split(path.sep)) {
      cursor = path.join(cursor, part);
      if ((await lstat(cursor)).isSymbolicLink())
        throw Error("Symbolic links/junctions cannot be sent.");
    }
    const before = await lstat(actual);
    if (!before.isFile() || before.nlink > 1)
      throw Error(
        "Choose an ordinary file (not a directory, device, or hard link).",
      );
    if (image && !previewCandidate(path.basename(actual), before.size))
      throw Error(
        "Choose a static PNG or JPEG up to 20 MiB with a name up to 255 UTF-8 bytes.",
      );
    if (video && !videoCandidate(path.basename(actual), before.size, channel))
      throw Error(
        channel === "qq"
          ? "Choose an MP4 video up to 30 MB or send the original file."
          : "Choose an MP4 video up to 200 MiB.",
      );
    if (before.size > MAX_FILE_MIB * MiB || before.size < 1)
      throw Error(
        `File must contain 1 byte to ${MAX_FILE_MIB} MiB for this channel.`,
      );
    const handle = await open(
      actual,
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
    );
    try {
      const now = await handle.stat();
      if (
        !now.isFile() ||
        now.ino !== before.ino ||
        now.dev !== before.dev ||
        now.nlink > 1 ||
        now.size !== before.size
      )
        throw Error("File changed before it could be opened.");
      const data = Buffer.allocUnsafe(now.size);
      let offset = 0;
      while (offset < data.length) {
        const chunk = await handle.read(
          data,
          offset,
          data.length - offset,
          offset,
        );
        if (!chunk.bytesRead) throw Error("File changed during reading.");
        offset += chunk.bytesRead;
      }
      const after = await handle.stat();
      if (
        after.size !== now.size ||
        after.mtimeMs !== now.mtimeMs ||
        after.ctimeMs !== now.ctimeMs ||
        (await realpath(requested)) !== actual
      )
        throw Error("File changed during reading. Select the finalized file.");
      if (video && !isMP4Video(data))
        throw Error("Choose an MP4 containing a video track and media data.");
      return { name: path.basename(actual), bytes: data };
    } finally {
      await handle.close();
    }
  } catch (e) {
    if (e.code) throw Error("Could not open the selected local file.");
    throw e;
  }
}
