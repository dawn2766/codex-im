import path from "node:path";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import {
  channelName,
  file,
  codexHome,
  defaultWorkspace,
  MAX_FILE_MIB,
} from "./config.mjs";
import { sameOrInside, scopedDirectory } from "./permissions.mjs";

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
export const fileLimitMiB = (cfg, channel) => {
  channelName(channel);
  const cap = cfg.fileMaxMiB ?? MAX_FILE_MIB;
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > MAX_FILE_MIB)
    throw Error(`fileMaxMiB must be an integer from 1 to ${MAX_FILE_MIB}.`);
  return cap;
};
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
  if (
    process.platform === "win32" &&
    (/^[\\/]{2}/.test(s) || s.replace(/^[a-z]:/i, "").includes(":"))
  )
    throw Error(
      "Network/device and alternate-stream file paths are not supported.",
    );
  return s;
}
// Only a locally enabled export root may be used. Capture and validate the bytes
// once before any provider request; pass a descriptor, never a provider-side path.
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
const absoluteParts = (x) => path.relative(path.parse(x).root, x);
// Only the dedicated IM subtree can be exported from CODEX_HOME. The exception
// applies to the parent, never to sensitive paths inside that workspace.
async function exportScope(configuredRoot, root) {
  const home = await realpath(codexHome()).catch(() => codexHome());
  const im = path.join(home, "im");
  const spelling = sameOrInside(defaultWorkspace(), configuredRoot)
    ? defaultWorkspace()
    : im;
  if (sameOrInside(spelling, configuredRoot) && sameOrInside(im, root)) {
    let dir = spelling;
    for (const part of [
      "",
      ...path.relative(dir, configuredRoot).split(path.sep),
    ]) {
      dir = path.join(dir, part);
      if ((await lstat(dir)).isSymbolicLink())
        throw Error("Linked IM export root.");
    }
    if (!sensitive(path.relative(im, root))) return im;
  } else if (
    !sameOrInside(codexHome(), configuredRoot) &&
    !sameOrInside(home, root) &&
    !sensitive(absoluteParts(configuredRoot)) &&
    !sensitive(absoluteParts(root))
  ) {
    return path.parse(root).root;
  }
  throw Error("Cannot export from a credential or metadata directory.");
}
export async function exportDirectory(cfg) {
  if (cfg.filesEnabled !== true)
    throw Error(
      "File sending is not enabled. Run local setup and choose an export directory.",
    );
  const configuredRoot = path.resolve(
    validFilenameRequest(cfg.fileRoot || cfg.workspace),
  );
  const root = await scopedDirectory(cfg.fileRoot || cfg.workspace);
  const lexicalPrivate = path.resolve(path.dirname(file("config.json")));
  const secretDir = await realpath(lexicalPrivate).catch(() => lexicalPrivate);
  const scope = await exportScope(configuredRoot, root);
  if (sameOrInside(secretDir, root))
    throw Error(
      "Export roots in credential, metadata or Codex IM private-state directories are not allowed.",
    );
  return { configuredRoot, root, lexicalPrivate, secretDir, scope };
}
async function selectExport(cfg, channel, request, image, video) {
  const { configuredRoot, root, lexicalPrivate, secretDir, scope } =
    await exportDirectory(cfg);
  const raw = validFilenameRequest(request);
  // A configured root may be spelled through the OS's own directory alias
  // (e.g. Windows temporary directory junction). Map only an absolute path
  // lexically under that configured root; arbitrary aliases outside stay denied.
  const requested = path.resolve(root, raw);
  const candidateWithinSpelling =
    path.isAbsolute(raw) && sameOrInside(configuredRoot, requested);
  let candidate = candidateWithinSpelling
    ? path.join(root, path.relative(configuredRoot, requested))
    : requested;
  if (
    candidate === root ||
    !sameOrInside(root, candidate) ||
    sensitive(path.relative(root, candidate))
  )
    throw Error(
      "File is outside the approved export directory or is a restricted credential/metadata file.",
    );

  if (
    sameOrInside(secretDir, candidate) ||
    sameOrInside(lexicalPrivate, candidate)
  )
    throw Error("Codex IM private state cannot be exported.");
  try {
    const actual = await realpath(candidate);
    if (
      actual === root ||
      !sameOrInside(root, actual) ||
      sensitive(path.relative(scope, actual)) ||
      (scope === path.parse(root).root && sameOrInside(codexHome(), actual)) ||
      sameOrInside(secretDir, actual)
    )
      throw Error(
        "File resolves outside the approved directory or to restricted data.",
      );
    // Reject links/junctions on the selected path (including links within the root),
    // not just a final link. Preserve the explicit filename in native messages.
    let cursor = root;
    for (const segment of path.relative(root, candidate).split(path.sep)) {
      cursor = path.join(cursor, segment);
      if ((await lstat(cursor)).isSymbolicLink())
        throw Error("Symbolic links/junctions cannot be exported.");
    }
    candidate = actual;
    const before = await lstat(candidate);
    if (!before.isFile() || before.nlink > 1)
      throw Error(
        "Choose an ordinary file (not a directory, device, or hard link).",
      );
    const cap = fileLimitMiB(cfg, channel);
    if (image && !previewCandidate(path.basename(candidate), before.size))
      throw Error(
        "Choose a static PNG or JPEG up to 20 MiB with a name up to 255 UTF-8 bytes.",
      );
    if (
      video &&
      !videoCandidate(path.basename(candidate), before.size, channel)
    )
      throw Error(
        channel === "qq"
          ? "Choose an MP4 video up to 30 MB or send the original file."
          : "Choose an MP4 video within the export limit.",
      );
    if (before.size > cap * MiB || before.size < 1)
      throw Error(`File must contain 1 byte to ${cap} MiB for this channel.`);
    const handle = await open(
      candidate,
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
        (await realpath(candidate)) !== actual
      )
        throw Error("File changed during reading. Select the finalized file.");
      if (video && !isMP4Video(data))
        throw Error("Choose an MP4 containing a video track and media data.");
      return { name: path.basename(candidate), bytes: data };
    } finally {
      await handle.close();
    }
  } catch (e) {
    if (e.code)
      throw Error("File cannot be opened from the approved export directory.");
    throw e;
  }
}
