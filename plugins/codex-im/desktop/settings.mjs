// Local control-room domain. Never exposes provider responses, credentials, or owner IDs.
import { access, realpath } from "node:fs/promises";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { qrRequire as require } from "../src/runtime.mjs";
import { dotBindings, dotChannels, validDotPush } from "../src/dot.mjs";
import path from "node:path";
import {
  config as read,
  credential,
  defaultWorkspace,
  ensureWorkspace,
  file,
  validId,
  acquire,
  channels,
  validChannelList,
  listenerProfile,
} from "../src/config.mjs";
import {
  permissionName,
  modelName,
  effortName,
  promptText,
  scopedDirectory,
  sameOrInside,
} from "../src/permissions.mjs";
import {
  validFilenameRequest,
  fileLimitMiB,
  exportDirectory,
} from "../src/files.mjs";
import { listModels, turnBudget } from "../src/codex.mjs";
import { groupList, recentGroups } from "../src/qq-groups.mjs";
import { changeBinding, detectCodex, persistSetup } from "../src/setup.mjs";
import { provisionQQ, pairQQ } from "../src/qq.mjs";
import { login } from "../src/weixin.mjs";
import { reapDeadDesktopLock } from "./supervisor.mjs";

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
    allowApprovals: c[n].allowApprovals === true,
    engine: c[n].engine || "codex",
    model: c[n].model || "",
    effort: c[n].effort || "",
    prompt: c[n].prompt || "",
    groupPrompt: c[n].groupPrompt || "",
    ...(n === "qq"
      ? {
          groups: groupList(c.qq.groups),
          groupReplies: c.qq.groupReplies,
          groupPermission: c.qq.groupPermission,
        }
      : {}),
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
async function boundChannels(c) {
  const [qq, weixin] = await Promise.all([
    exists("qq.auth.json"),
    exists("weixin.auth.json"),
  ]);
  return {
    qq:
      validId(c.qq?.owner) &&
      validId(c.qq?.appId) &&
      (qq || Boolean(process.env.CODEX_IM_QQ_SECRET)),
    weixin,
  };
}
async function directory(s, workspace = false) {
  const v = safeString(s);
  if (!v) return "";
  try {
    validFilenameRequest(v);
    if (workspace) await ensureWorkspace(v);
    return await scopedDirectory(v);
  } catch {
    bad(
      "请选用已存在的独立目录，不能选择整个磁盘或用户目录。Choose an existing dedicated folder.",
    );
  }
}
async function validate(input, prior, detect) {
  record(input, fields);
  for (const n of channels)
    record(
      input[n],
      ["permission", "model"],
      [
        "allowApprovals",
        "prompt",
        "groupPrompt",
        "effort",
        "engine",
        ...(n === "qq" ? ["groups", "groupReplies", "groupPermission"] : []),
      ],
    );
  if (typeof input.filesEnabled !== "boolean")
    bad("Choose whether file export is enabled.");
  const workspace = await directory(input.workspace, true),
    fileRoot = await directory(input.fileRoot);
  if (workspace) {
    const privateDir = path.dirname(file("config.json"));
    const home = await realpath(privateDir).catch(() =>
      path.resolve(privateDir),
    );
    if (sameOrInside(workspace, home) || sameOrInside(home, workspace))
      bad(
        "工作区与本机凭据目录必须分开。Keep the workspace separate from IM credentials.",
      );
  }
  if (input.filesEnabled && !workspace && !fileRoot)
    bad("请先选择导出目录。Select an export directory first.");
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
      // Desktop updates can move the CLI. Listeners rediscover it at startup.
      (codexPath !== prior.codexPath && (await detect(codexPath)) !== codexPath)
    )
      bad(
        "请指定 Codex 可执行文件的绝对路径，或留空自动查找。Choose the Codex executable or leave blank.",
      );
  }
  const next = {
    ...prior,
    // Preserve an unchanged spelling (e.g. Windows 8.3 aliases). We validate
    // canonical directories above, but listeners compare persisted values.
    workspace:
      input.workspace === prior.workspace ||
      input.workspace === defaultWorkspace()
        ? input.workspace
        : workspace,
    codexPath,
    filesEnabled: input.filesEnabled,
    fileRoot: input.fileRoot === prior.fileRoot ? prior.fileRoot : fileRoot,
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
        "导出目录不能位于凭据或私有配置目录。Choose an export folder outside credential and private-state directories.",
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
      for (const k of ["permission", "model"])
        if (typeof input[n][k] !== "string") throw Error();
      const { allowApprovals = prior[n].allowApprovals === true } = input[n];
      if (typeof allowApprovals !== "boolean") throw Error();
      if (n === "qq" && input.qq.groupPermission !== undefined)
        permissionName(input.qq.groupPermission);
      const profile = {
        permission: permissionName(input[n].permission),
        engine:
          input[n].engine === undefined
            ? prior[n].engine || "codex"
            : input[n].engine,
        model: modelName(input[n].model),
        effort: effortName(
          input[n].effort === undefined ? prior[n].effort : input[n].effort,
        ),
        prompt: promptText(
          input[n].prompt === undefined ? prior[n].prompt : input[n].prompt,
        ),
      };
      if (!["codex", "dot"].includes(profile.engine)) throw Error();
      const changed = Object.keys(profile).some(
        (k) => k !== "engine" && profile[k] !== (prior[n][k] ?? ""),
      );
      next[n] = {
        ...prior[n],
        // Don't reset a lower permission selected over IM when toggling this.
        allowApprovals,
        groupPrompt: promptText(
          input[n].groupPrompt === undefined
            ? prior[n].groupPrompt
            : input[n].groupPrompt,
        ),
        ...(n === "qq"
          ? {
              groupPermission:
                input.qq.groupPermission ?? prior.qq.groupPermission,
            }
          : {}),
        ...(moved ? { threadId: "", conversationEpoch: epoch } : {}),
        ...(changed || moved ? { settingsEpoch: randomUUID() } : {}),
        ...(profile.engine !== (prior[n].engine || "codex")
          ? { engineEpoch: randomUUID() }
          : {}),
        ...profile,
      };
    }
  } catch {
    bad(
      "请检查权限、模型、推理强度、提示词（最多 2000 字）、文件大小和超时。Check model, effort, permissions, prompt and limits.",
    );
  }
  try {
    if (input.qq.groupReplies !== undefined) {
      if (typeof input.qq.groupReplies !== "boolean") throw Error();
      next.qq.groupReplies = input.qq.groupReplies;
    }
    next.qq.groups = groupList(
      input.qq.groups === undefined ? prior.qq.groups : input.qq.groups,
    );
  } catch {
    bad(
      "请核对群 OpenID 和别名，确保没有重复。Check group IDs and unique aliases.",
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

export function createSettings(overrides = {}) {
  // Dependencies are a programmatic test seam, never accepted from a browser.
  const ops = {
    read,
    detect: detectCodex,
    listModels,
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
  async function edit(fn, { background = false, channel, beforeLock } = {}) {
    idle();
    writing = true;
    editDone = new Promise((resolve) => {
      finishEdit = resolve;
    });
    let release;
    try {
      const scope = beforeLock ? await beforeLock() : channel;
      // Live edits still use the setup commit lock and revision check.
      if (scope !== null) release = await ops.lock(scope);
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
      entry = {
        ...entry,
        appId: r.appId,
        owner,
        groups: [],
        groupPermission:
          entry.groupPermission === "read-only"
            ? "read-only"
            : "workspace-write",
      };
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
  let querying;
  return {
    get writing() {
      return writing;
    },
    async snapshot() {
      const c = await ops.read();
      const bound = await boundChannels(c);
      const dot = c.dot;
      const grants = await dotChannels(c);
      return {
        dot: {
          configured: Boolean(dot?.tunnelId),
          tunnelId: dot?.tunnelId || "",
          push: dot?.push || "off",
          allowCloudflareDns: dot?.allowCloudflareDns === true,
          grants,
          status: !dot?.tunnelId
            ? "off"
            : !grants.length || !validDotPush(dot.push, grants)
              ? "unbound"
              : "ready",
        },
        config: publicConfig(c),
        defaultWorkspace: defaultWorkspace(),
        recentGroups: await recentGroups(c.qq).catch(() => []),
        revision: revision(c),
        bound,
        pairing: job?.view ? { ...job.view } : null,
      };
    },
    async detect() {
      const current = await ops.read();
      return { path: await ops.detect(current.codexPath) };
    },
    // Only run an executable from the persisted configuration or local detection.
    // Coalesce concurrent tabs, and never query the catalog on a status poll.
    async models() {
      return (querying ??= (async () => {
        try {
          const c = await ops.read();
          const codexPath = await ops.detect(c.codexPath);
          if (!codexPath) throw Error();
          return {
            models: await ops.listModels({
              codexPath,
              workspace: c.workspace
                ? await ensureWorkspace(c.workspace)
                : undefined,
            }),
          };
        } catch {
          bad(
            "无法从 Codex 获取模型。请检查可执行文件或手动填写模型 ID。Check the Codex executable or enter a model ID.",
            503,
          );
        }
      })().finally(() => {
        querying = null;
      }));
    },
    async dot(body) {
      record(
        body,
        body.disconnect === true
          ? ["revision", "disconnect"]
          : [
              "revision",
              "tunnelId",
              "key",
              "push",
              "channels",
              "allowCloudflareDns",
            ],
      );
      return edit(async () => {
        const prior = await ops.read();
        if (body.revision !== revision(prior))
          bad("配置已更新，请重新载入。Reload the updated settings.", 409);
        const next = { ...prior };
        if (body.disconnect) {
          if (channels.some((n) => prior[n].engine === "dot"))
            bad(
              "请先将默认对话对象切回 Codex。Switch default chats to Codex first.",
            );
          delete next.dot;
          for (const n of channels)
            next[n] = { ...prior[n], engineEpoch: randomUUID() };
          await changeBinding(
            { prior, next, channel: "dot" },
            true,
            ops.persist,
          );
          return { ok: true };
        }
        const { tunnelId, push, allowCloudflareDns, channels: selected } = body;
        if (
          typeof tunnelId !== "string" ||
          !/^tunnel_[a-zA-Z0-9_-]{10,110}$/.test(tunnelId) ||
          typeof allowCloudflareDns !== "boolean" ||
          !Array.isArray(selected) ||
          !selected.length ||
          selected.length > channels.length ||
          new Set(selected).size !== selected.length
        )
          bad(
            "请核对隧道 ID 和私聊选择。Check the tunnel ID and private channels.",
          );
        const available = await dotBindings(prior);
        if (
          selected.some((n) => !channels.includes(n) || !available[n]) ||
          !validDotPush(push, selected) ||
          channels.some(
            (n) => prior[n].engine === "dot" && !selected.includes(n),
          )
        )
          bad(
            "请先绑定选中的私聊，并检查默认对话对象和推送目标。Check pairings and default chats.",
          );
        const bindings = Object.fromEntries(
          channels
            .filter((n) => selected.includes(n))
            .map((n) => [n, available[n]]),
        );
        const same =
          prior.dot?.tunnelId === tunnelId &&
          isDeepStrictEqual(bindings, prior.dot.bindings);
        const id = same ? prior.dot.id : randomUUID();
        let saved;
        if (prior.dot?.tunnelId === tunnelId) {
          try {
            saved = await credential("dot");
          } catch {
            /* explicit replacement is possible */
          }
          if (saved?.id !== prior.dot.id) saved = undefined;
        }
        const key = body.key === "" ? saved?.key : body.key;
        if (
          typeof key !== "string" ||
          !/^sk-(?!admin-)[a-zA-Z0-9_-]{30,512}$/.test(key)
        )
          bad(
            "请输入仅获准读取和使用隧道的运行密钥。Use a restricted tunnel runtime key.",
          );
        if (same && !saved?.vault)
          bad(
            "现有连接凭据不可用，请先断开后重连。Disconnect and reconnect Dot.",
          );
        next.dot = { id, tunnelId, bindings, push, allowCloudflareDns };
        const vault = same ? saved.vault : randomBytes(32).toString("base64");
        if (!same)
          for (const n of channels)
            next[n] = { ...prior[n], engineEpoch: randomUUID() };
        const change = {
          prior,
          next,
          channel: "dot",
          auth: { id, key, vault },
        };
        if (same) await ops.persist(change);
        else await changeBinding(change, false, ops.persist);
        return { ok: true };
      });
    },
    async configure(body, supervisor) {
      record(body, ["config", "revision"], [
        "restart",
        "allowFull",
        "confirmApprovals",
      ]);
      const { restart = [], confirmApprovals = [] } = body;
      if (
        !validChannelList(restart) ||
        !validChannelList(confirmApprovals) ||
        (body.allowFull !== undefined && typeof body.allowFull !== "boolean")
      )
        bad("Invalid local confirmation.");
      let prior,
        next,
        committed = false;
      const stopped = [],
        restartFailed = [];
      const prepare = async () => {
        prior = await ops.read();
        if (body.revision !== revision(prior))
          bad(
            "本机配置已更新，请重新载入。Settings changed. Reload before saving.",
            409,
          );
        next = await validate(body.config, prior, ops.detect);
        const grants = await dotChannels(prior);
        if (
          channels.some((n) => next[n].engine === "dot" && !grants.includes(n))
        )
          bad(
            "请先在 Dot 设置中授权此私聊。Authorize this channel in Dot first.",
          );
        const old = publicConfig(prior),
          updated = publicConfig(next);
        const shared = fields.some(
          (k) => !channels.includes(k) && old[k] !== updated[k],
        );
        const affected = channels.filter(
          (n) =>
            shared ||
            !isDeepStrictEqual(
              listenerProfile(updated, n),
              listenerProfile(old, n),
            ),
        );
        for (const n of channels) {
          if (affected.includes(n)) continue;
          next[n] = {
            ...prior[n],
            groupPrompt: updated[n].groupPrompt,
            ...(n === "qq" ? { groups: updated.qq.groups } : {}),
          };
        }
        if (
          channels.some(
            (n) =>
              confirmApprovals.includes(n) !==
              (updated[n].allowApprovals && !old[n].allowApprovals),
          )
        )
          bad(
            "请先在本机确认开启私聊审批。Confirm private chat approvals on this computer.",
          );
        if (confirmApprovals.length) {
          const bound = await boundChannels(prior);
          if (confirmApprovals.some((n) => !bound[n]))
            bad("请先绑定本人账号。Pair your own account before enabling approvals.");
        }
        if (
          !body.allowFull &&
          (channels.some(
            (n) =>
              next[n].permission === "danger-full-access" &&
              prior[n].permission !== next[n].permission,
          ) ||
            (next.qq.groupPermission === "danger-full-access" &&
              (prior.qq.groupPermission !== next.qq.groupPermission ||
                (next.qq.groupReplies && !prior.qq.groupReplies))))
        )
          bad(
            "请先在本机确认完全权限风险。Confirm full access on this computer.",
          );
        // Stop only explicitly acknowledged, managed channels, after validation.
        // The exclusive locks and persistSetup's revision check guard the commit.
        if (supervisor) {
          const pause = [];
          for (const n of affected) {
            const { state } = await supervisor.status(n);
            if (["stopped", "error"].includes(state)) continue;
            if (
              !restart.includes(n) ||
              !["running", "retrying", "starting"].includes(state)
            )
              bad(
                "接收状态已变化或由其他进程管理，请刷新确认。Listener changed or is externally managed.",
                409,
              );
            pause.push(n);
          }
          for (const n of pause) {
            await supervisor.stop(n);
            stopped.push(n);
          }
        }
        // Group aliases and channel group prompts are read live.
        if (!affected.length && !isDeepStrictEqual(updated, old)) return null;
        return affected.length === 1 ? affected[0] : undefined;
      };
      try {
        await edit(
          async () => {
            if (revision(await ops.read()) !== body.revision)
              bad(
                "本机配置已更新，请重新载入。Settings changed. Reload before saving.",
                409,
              );
            await ops.persist({ prior, next, channel: "qq" });
            committed = true;
          },
          { beforeLock: prepare },
        );
      } finally {
        // Restore even after a failed save, unless another process replaced the
        // confirmed settings, the user chose send-only mode, or we're closing.
        const expected = committed ? next : prior;
        if (!closed && expected?.workspace)
          for (const n of stopped) {
            try {
              if (!isDeepStrictEqual(await ops.read(), expected)) throw Error();
              await supervisor.start(n);
            } catch {
              restartFailed.push(n);
            }
          }
      }
      return { ok: true, restartFailed };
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
            ...(channel === "qq" ? { appId: "", owner: "", groups: [] } : {}),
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
