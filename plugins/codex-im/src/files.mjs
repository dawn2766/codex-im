import path from "node:path";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { file, codexHome, defaultWorkspace } from "./config.mjs";
import { sameOrInside, scopedDirectory } from "./permissions.mjs";

export class FileSelectionError extends Error {}
const MiB = 1024 * 1024;
export const fileLimitMiB = (cfg, channel) => {
  const cap = cfg.fileMaxMiB ?? 20;
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > 100)
    throw Error("fileMaxMiB must be an integer from 1 to 100.");
  return Math.min(cap, channel === "qq" ? 20 : 100);
};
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
export async function readExport(cfg, channel, request) {
  try {
    return await selectExport(cfg, channel, request);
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
async function selectExport(cfg, channel, request) {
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
    const max = fileLimitMiB(cfg, channel) * MiB;
    if (before.size > max || before.size < 1)
      throw Error(
        "File must contain 1 byte to " +
          fileLimitMiB(cfg, channel) +
          " MiB for this channel.",
      );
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
