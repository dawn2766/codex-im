// Local control-room domain. Never exposes provider responses, credentials, or owner IDs.
import { access, realpath, rename, unlink } from "node:fs/promises";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import {
  config as read,
  file,
  validId,
  acquire,
  channels,
} from "../src/config.mjs";
import {
  presetName,
  permissionName,
  modelName,
  scopedDirectory,
  sameOrInside,
} from "../src/permissions.mjs";
import {
  validFilenameRequest,
  fileLimitMiB,
  exportDirectory,
} from "../src/files.mjs";
import { turnBudget } from "../src/codex.mjs";
import { detectCodex, persistSetup } from "../src/setup.mjs";
import { provisionQQ, pairQQ } from "../src/qq.mjs";
import { login } from "../src/weixin.mjs";
import { reapDeadDesktopLock } from "./supervisor.mjs";

const require = createRequire(import.meta.url);
export class SettingsError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "SettingsError";
    this.statusCode = statusCode;
  }
}
const bad = (message, statusCode) => {
  throw new SettingsError(message, statusCode);
};
function record(obj, keys, optional = []) {
  if (
    !obj ||
    typeof obj !== "object" ||
    Array.isArray(obj) ||
    Object.keys(obj).some((k) => !keys.includes(k) && !optional.includes(k)) ||
    keys.some((k) => !Object.hasOwn(obj, k))
  )
    bad("Invalid or missing settings field.");
}
function selectChannel(c) {
  if (!channels.includes(c)) bad("Choose QQ or WeChat.");
  return c;
}
function safeString(s, limit = 4096) {
  if (
    typeof s !== "string" ||
    s.length > limit ||
    /[\u0000-\u001f\u007f]/u.test(s)
  )
    bad("Invalid text or path.");
  return s.trim();
}
const fields = [
  "workspace",
  "codexPath",
  "filesEnabled",
  "fileRoot",
  "fileMaxMiB",
  "turnTimeoutMinutes",
  ...channels,
];
function publicConfig(c) {
  const channel = (n) => ({
    permission: c[n].permission,
    preset: c[n].preset,
    model: c[n].model || "",
  });
  return {
    workspace: c.workspace,
    codexPath: c.codexPath,
    filesEnabled: c.filesEnabled === true,
    fileRoot: c.fileRoot,
    fileMaxMiB: c.fileMaxMiB,
    turnTimeoutMinutes: c.turnTimeoutMinutes,
    qq: channel("qq"),
    weixin: channel("weixin"),
  };
}
async function exists(name) {
  try {
    await access(file(name));
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
async function directory(s) {
  const v = safeString(s);
  if (!v) return "";
  try {
    return await scopedDirectory(validFilenameRequest(v));
  } catch {
    bad(
      "Select an existing, dedicated local folder (not the drive or home folder).",
    );
  }
}
async function validate(input, prior, detect) {
  record(input, fields);
  for (const n of channels) record(input[n], ["permission", "preset", "model"]);
  if (typeof input.filesEnabled !== "boolean")
    bad("Choose whether file export is enabled.");
  const workspace = await directory(input.workspace),
    fileRoot = await directory(input.fileRoot);
  if (workspace) {
    const home = await realpath(path.dirname(file("config.json")));
    if (sameOrInside(workspace, home) || sameOrInside(home, workspace))
      bad(
        "Choose a workspace separate from Ternpost's private settings and credentials.",
      );
  }
  if (input.filesEnabled && !workspace && !fileRoot)
    bad("Choose an export directory before enabling file delivery.");
  const codexPath = safeString(input.codexPath);
  if (codexPath) {
    const win = process.platform === "win32",
      base = path.basename(codexPath);
    try {
      validFilenameRequest(codexPath);
    } catch {
      bad("Choose a local Codex executable, not a network or device path.");
    }
    if (
      !path.isAbsolute(codexPath) ||
      (win ? base.toLowerCase() !== "codex.exe" : base !== "codex") ||
      (await detect(codexPath)) !== codexPath
    )
      bad("Select an existing Codex executable or leave it empty to use PATH.");
  }
  const next = {
    ...prior,
    workspace,
    codexPath,
    filesEnabled: input.filesEnabled,
    fileRoot,
    fileMaxMiB: input.fileMaxMiB,
    turnTimeoutMinutes: input.turnTimeoutMinutes,
  };
  if (next.filesEnabled) {
    try {
      await exportDirectory({
        ...next,
        fileRoot: input.fileRoot.trim(),
        workspace: input.workspace.trim(),
      });
    } catch {
      bad(
        "Choose a dedicated export directory outside credential, metadata and Ternpost private-state folders.",
      );
    }
  }
  // Changing a project releases only this bridge's thread reference. The native
  // Codex conversations, provider reply cursor and receipt deduplication survive.
  const previous = prior.workspace
    ? await realpath(prior.workspace).catch(() => prior.workspace)
    : "";
  const moved =
    !!previous && (!workspace || path.relative(previous, workspace) !== "");
  const epoch = moved ? randomUUID() : "";
  try {
    fileLimitMiB(next, "weixin");
    turnBudget(next);
    for (const n of channels) {
      for (const k of ["permission", "preset", "model"])
        if (typeof input[n][k] !== "string") throw Error();
      next[n] = {
        ...prior[n],
        ...(moved ? { threadId: "", conversationEpoch: epoch } : {}),
        permission: permissionName(input[n].permission),
        preset: presetName(input[n].preset),
        model: modelName(input[n].model),
      };
    }
  } catch {
    bad(
      "Check the permission, role, model, file limit (1–100 MiB), and turn timeout (1–180 minutes).",
    );
  }
  return next;
}
async function lock(channel) {
  const take = async (name) => {
    const owner = { managedId: randomUUID() };
    try {
      return await acquire(name, owner);
    } catch (e) {
      if (e.code !== "ELISTENERLOCK" || !(await reapDeadDesktopLock(name)))
        throw e;
      return acquire(name, owner);
    }
  };
  let qq;
  try {
    if (channel) return await take(channel);
    qq = await take("qq");
    const wx = await take("weixin");
    return async () => {
      try {
        await wx();
      } finally {
        await qq();
      }
    };
  } catch {
    if (qq) await qq();
    bad(
      channel
        ? "Stop this channel's listener and finish any other setup first."
        : "Stop both listeners and finish any other setup before changing shared settings.",
      409,
    );
  }
}
// Capture the real QR modules locally. The SVG contains numeric rectangles only,
// never provider markup, the sign-in URL as text, or third-party network assets.
export function qrImage(raw, channel) {
  const s = safeString(raw, 1700);
  let u;
  try {
    u = new URL(s);
  } catch {
    bad("The provider returned an invalid pairing link.");
  }
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    (channel === "qq" && u.origin !== "https://q.qq.com")
  )
    bad("The provider returned an invalid pairing link.");
  const QR = require("qrcode-terminal/vendor/QRCode");
  const levels = require("qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel");
  const code = new QR(-1, levels.L);
  code.addData(s);
  code.make();
  const size = code.getModuleCount() + 8,
    p = [];
  for (const [i, row] of code.modules.entries())
    for (let j = 0; j < row.length; j++)
      if (row[j]) p.push("M" + (j + 4) + " " + (i + 4) + "h1v1h-1z");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    size +
    " " +
    size +
    '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path fill="#102a2b" d="' +
    p.join("") +
    '"/></svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

// Stage private state without reading it. Restore it if the corresponding config
// update fails; a newly bound owner never inherits old cursors, replies or threads.
async function changeBinding(args, remove, commit) {
  const staged = [];
  let saved = false;
  try {
    for (const suffix of remove
      ? [".auth.json", ".state.json"]
      : [".state.json"]) {
      const src = file(args.channel + suffix),
        bak = src + "." + randomUUID() + ".tmp";
      try {
        await rename(src, bak);
        staged.push([src, bak]);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    await commit(args);
    saved = true;
  } finally {
    for (const [dst, bak] of staged.reverse()) {
      if (saved) await unlink(bak);
      else await rename(bak, dst);
    }
  }
}
export function createSettings(overrides = {}) {
  // Dependencies are a programmatic test seam, never accepted from a browser.
  const ops = {
    read,
    detect: detectCodex,
    persist: persistSetup,
    lock,
    qq: provisionQQ,
    qqOwner: pairQQ,
    weixin: login,
    ...overrides,
  };
  const revisionKey = randomBytes(32);
  const revision = (c) =>
    createHmac("sha256", revisionKey).update(JSON.stringify(c)).digest("hex");
  let job,
    writing = false,
    closed = false,
    finishEdit,
    editDone;
  function idle() {
    if (closed || writing || job?.running)
      bad("Finish or cancel the current operation first.", 409);
  }
  async function edit(fn, { background = false, channel } = {}) {
    idle();
    writing = true;
    editDone = new Promise((resolve) => {
      finishEdit = resolve;
    });
    let release;
    try {
      release = await ops.lock(channel);
      if (closed) bad("The manager is closing.", 409);
      const result = await fn();
      if (!background) return result;
      const { startJob, j } = result,
        finish = release;
      release = undefined;
      j.task = startJob()
        .finally(async () => {
          try {
            await finish();
          } finally {
            j.running = false;
          }
        })
        .catch(() => {
          j.view = {
            channel: j.channel,
            status: "failed",
            message: "Check the local listener locks before retrying.",
          };
        });
      return { ok: true };
    } finally {
      try {
        await release?.();
      } finally {
        writing = false;
        finishEdit();
      }
    }
  }
  function waitInput(j, type, signal) {
    signal.throwIfAborted();
    j.view = { channel: j.channel, status: "waiting", prompt: type };
    return new Promise((resolve, reject) => {
      const stop = () => finish(reject, signal.reason);
      const finish = (fn, v) => {
        signal.removeEventListener("abort", stop);
        j.submit = null;
        fn(v);
      };
      j.submit = (value) => finish(resolve, value);
      signal.addEventListener("abort", stop, { once: true });
    });
  }
  async function flow(j, prior, manual) {
    const { channel, signal } = j;
    const qr = (raw) => {
      signal.throwIfAborted();
      j.view = { channel, status: "scan", qr: qrImage(raw, channel) };
    };
    let auth,
      entry = { ...prior[channel], threadId: "" };
    if (channel === "weixin") {
      auth = await ops.weixin({
        signal,
        qrDisplay: qr,
        print: () => {},
        onStatus: (s) => {
          if (s === "scaned" || s === "scaned_but_redirect")
            j.view = {
              channel,
              status: "waiting",
              message: "Scanned. Confirm on your phone.",
            };
        },
        readPin: (subSignal) => waitInput(j, "pin", subSignal || signal),
      });
      if (
        !validId(auth?.owner) ||
        typeof auth?.token !== "string" ||
        !auth.token
      )
        throw Error();
    } else {
      const r = manual || (await ops.qq({ signal, onQR: qr }));
      if (!validId(r?.appId) || typeof r.secret !== "string" || !r.secret)
        throw Error();
      let owner = r.owner;
      if (validId(owner)) {
        await waitInput(j, "confirm", signal);
      } else {
        owner = await ops.qqOwner(r.appId, r.secret, {
          signal,
          print: (text) => {
            const phrase = /\bbind [a-f0-9]{24}$/.exec(text)?.[0];
            if (!phrase) throw Error();
            j.view = { channel, status: "waiting", prompt: "phrase", phrase };
          },
        });
        if (!validId(owner)) throw Error();
      }
      auth = { secret: r.secret };
      entry = { ...entry, appId: r.appId, owner };
    }
    signal.throwIfAborted();
    j.view = { channel, status: "saving" };
    await changeBinding(
      { prior, next: { ...prior, [channel]: entry }, channel, auth },
      false,
      ops.persist,
    );
  }
  async function cancel() {
    const j = job;
    if (!j) return { ok: true };
    if (j.running && j.view.status === "saving")
      bad("The confirmed binding is being saved. Wait for completion.", 409);
    j.ac.abort();
    await j.task;
    if (job === j) job = null;
    return { ok: true };
  }
  return {
    async snapshot() {
      const c = await ops.read();
      const [qq, wx] = await Promise.all([
        exists("qq.auth.json"),
        exists("weixin.auth.json"),
      ]);
      return {
        config: publicConfig(c),
        revision: revision(c),
        bound: {
          qq:
            validId(c.qq?.owner) &&
            validId(c.qq?.appId) &&
            (qq || Boolean(process.env.TERNPOST_QQ_SECRET)),
          weixin: wx,
        },
        pairing: job?.view ? { ...job.view } : null,
      };
    },
    async detect() {
      const current = await ops.read();
      return { path: await ops.detect(current.codexPath) };
    },
    async configure(body) {
      record(body, ["config", "revision"]);
      return edit(async () => {
        const prior = await ops.read();
        if (body.revision !== revision(prior))
          bad("Settings changed. Reload before saving.", 409);
        const next = await validate(body.config, prior, ops.detect);
        await ops.persist({ prior, next, channel: "qq" });
        return { ok: true };
      });
    },
    async pair(body) {
      record(body, ["channel"], ["replace", "manual"]);
      const channel = selectChannel(body.channel);
      if (body.replace !== undefined && typeof body.replace !== "boolean")
        bad("Invalid replacement choice.");
      let manual;
      if (body.manual !== undefined) {
        record(body.manual, ["appId", "secret"]);
        const { appId, secret } = body.manual;
        if (
          channel !== "qq" ||
          typeof appId !== "string" ||
          !/^\d{1,32}$/.test(appId) ||
          typeof secret !== "string" ||
          !secret ||
          secret.length > 512 ||
          /[\s\u0000-\u001f\u007f]/u.test(secret)
        )
          bad("Enter the QQ bot's numeric AppID and its AppSecret.");
        manual = { appId, secret };
      }
      return edit(
        async () => {
          // Await acquisition before answering the HTTP request. The separate long
          // poll continues without holding a browser connection.
          const prior = await ops.read();
          const existing =
            (await exists(channel + ".auth.json")) ||
            (channel === "qq" && Boolean(prior.qq?.owner));
          if (existing && !body.replace)
            bad("Confirm replacement of the existing binding.", 409);
          const ac = new AbortController();
          const j = {
            channel,
            ac,
            signal: AbortSignal.any([
              ac.signal,
              AbortSignal.timeout(6 * 60_000),
            ]),
            running: true,
            view: { channel, status: "starting" },
          };
          job = j;
          const run = async () => {
            try {
              await flow(j, prior, manual);
              j.view = {
                channel,
                status: "done",
                message: "Binding saved. No message was sent.",
              };
            } catch {
              j.view = {
                channel,
                status: "failed",
                message:
                  "Pairing failed, expired or was cancelled. Check the official account and try again.",
              };
            } finally {
              j.submit = null;
            }
          };
          // Transfer the held locks to this background job (edit otherwise releases
          // them at the end of the short request).
          return { startJob: run, j };
        },
        { background: true, channel },
      );
    },
    async answer(body) {
      record(body, ["value"]);
      const j = job,
        prompt = j?.view.prompt;
      if (!j?.running || !j.submit)
        bad("There is no pending local confirmation.", 409);
      const v = body.value;
      if (
        typeof v !== "string" ||
        (prompt === "pin"
          ? !/^\d{2,12}$/.test(v)
          : prompt !== "confirm" || v !== "yes")
      )
        bad("Enter the digits displayed on your phone or confirm the binding.");
      j.submit(v);
      j.view = { channel: j.channel, status: "waiting" };
      return { ok: true };
    },
    cancel,
    async unbind(body) {
      record(body, ["channel"]);
      const channel = selectChannel(body.channel);
      return edit(
        async () => {
          const prior = await ops.read();
          const entry = {
            ...prior[channel],
            threadId: "",
            ...(channel === "qq" ? { appId: "", owner: "" } : {}),
          };
          await changeBinding(
            { prior, next: { ...prior, [channel]: entry }, channel },
            true,
            ops.persist,
          );
          if (job?.channel === channel) job = null;
          return { ok: true };
        },
        { channel },
      );
    },
    async close() {
      closed = true;
      await editDone;
      if (job?.view.status === "saving") await job.task;
      else await cancel();
    },
  };
}
