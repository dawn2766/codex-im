// Local, interactive provisioning. No network access occurs until the owner chooses Pair.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { access, stat, copyFile, open, rename, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { PERMISSIONS, promptText, scopedDirectory } from "./permissions.mjs";
import {
  config,
  defaults,
  acquire,
  save,
  saveCredential,
  file,
  validId,
  defaultWorkspace,
  ensureWorkspace,
  channels,
} from "./config.mjs";

const exec = promisify(execFile);
const abortError = () => new DOMException("Setup cancelled.", "AbortError");

// Inspect installation paths only. Never open a Codex account file or invoke a discovered executable.
export async function detectCodex(
  existing = "",
  {
    platform = process.platform,
    env = process.env,
    canRun,
    windowsRunning,
  } = {},
) {
  const win = platform === "win32",
    p = win ? path.win32 : path.posix;
  const usable =
    canRun ||
    (async (candidate) => {
      try {
        if (!(await stat(candidate)).isFile()) return false;
        await access(candidate, win ? constants.F_OK : constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  const valid = (s) =>
    typeof s === "string" &&
    p.isAbsolute(s) &&
    (!win || p.basename(s).toLowerCase() === "codex.exe");
  const scan = async (paths) => {
    for (const name of paths)
      if (valid(name) && (await usable(name))) return name;
    return "";
  };
  if (valid(existing) && (await usable(existing))) return existing;
  const pathCandidates = (env.PATH || env.Path || "")
    .split(p.delimiter)
    .map((x) => x.replace(/^"|"$/g, ""))
    .filter((x) => p.isAbsolute(x))
    .map((d) => p.join(d, win ? "codex.exe" : "codex"));
  const onPath = await scan(pathCandidates);
  if (onPath || !win) return onPath;
  const inspect =
    windowsRunning ||
    (async () => {
      // A fixed, non-interpolated query limited to the relevant process's executable path.
      const { stdout } = await exec(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-Process -Name Codex -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -ErrorAction SilentlyContinue",
        ],
        { windowsHide: true, timeout: 4000 },
      );
      return stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => /\\resources\\codex\.exe$/i.test(s));
    });
  try {
    return await scan(await inspect());
  } catch {
    return "";
  }
}

function terminalUI(signal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error(
      "setup 需要本机交互终端。Open an interactive terminal to run setup.",
    );
  const print = (msg) => process.stderr.write(String(msg) + "\n");
  async function ask(
    label,
    { secret = false, signal: questionSignal = signal } = {},
  ) {
    questionSignal?.throwIfAborted();
    const hidden = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    const rl = createInterface({
      input: process.stdin,
      output: secret ? hidden : process.stderr,
      terminal: true,
      historySize: 0,
    });
    const cancelled = new AbortController(),
      stop = () => cancelled.abort();
    rl.on("SIGINT", stop);
    rl.once("close", stop);
    try {
      if (secret) process.stderr.write(label + " ");
      return (
        await rl.question(secret ? "" : label + " ", {
          signal: questionSignal
            ? AbortSignal.any([questionSignal, cancelled.signal])
            : cancelled.signal,
        })
      ).trim();
    } finally {
      rl.off("close", stop);
      rl.off("SIGINT", stop);
      rl.close();
      if (secret) process.stderr.write("\n");
    }
  }
  function qr(url) {
    // Official providers return a temporary sign-in link. No external QR service is used.
    if (
      typeof url !== "string" ||
      url.length > 4096 ||
      /[\x00-\x1f\x7f]/.test(url)
    )
      throw Error("扫码服务返回了无效链接。");
    try {
      createRequire(import.meta.url)("qrcode-terminal").generate(
        url,
        { small: true },
        (s) => print(s),
      );
    } catch {
      print(
        "本机未加载二维码组件；可在私有终端使用下方临时链接（从源码目录运行 npm ci --ignore-scripts 可显示二维码）。",
      );
    }
    print("仅供本人扫码，请勿转发：" + url);
  }
  return { print, ask, qr };
}

// Stage private state without reading it. Restore it if the corresponding config
// update fails; a newly bound owner never inherits old cursors, replies or threads.
export async function changeBinding(args, remove, commit = persistSetup) {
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
    // A new DM binding needs its own local approval grant. Changing the
    // separate Dot connection never changes a local chat's permissions.
    const { channel, next } = args;
    if (channels.includes(channel) && next[channel]?.allowApprovals)
      args = {
        ...args,
        next: {
          ...next,
          [channel]: { ...next[channel], allowApprovals: false },
        },
      };
    await commit(args);
    saved = true;
  } finally {
    for (const [dst, bak] of staged.reverse()) {
      if (saved) await unlink(bak);
      else await rename(bak, dst);
    }
  }
}

// The CLI and desktop share the same state reset and rollback on re-pairing.
export function persistPairing(args) {
  return args.auth ? changeBinding(args, false) : persistSetup(args);
}

// Commit the encrypted/account-local credential and config together as far as the
// filesystem permits. The wizard never parses or decrypts an existing credential.
// The short write lock prevents two simultaneous wizard commits from losing edits.
export async function persistSetup({ prior, next, channel, auth }) {
  const lockfile = file("setup-commit.lock"),
    target = file(channel + ".auth.json"),
    backup = target + "." + randomUUID() + ".tmp";
  let handle,
    saved = false,
    hadExisting = false,
    preserveBackup = false;
  try {
    try {
      handle = await open(lockfile, "wx", 0o600);
    } catch (e) {
      if (e.code === "EEXIST")
        throw Error(
          "另一个配置保存正在运行，或上次意外退出。确认所有向导已停止后再检查 setup-commit.lock。",
        );
      throw e;
    }
    if (!isDeepStrictEqual(prior, await config()))
      throw Error("配置已被其他进程更改。为保留双方设置，请重开向导。");
    if (auth) {
      try {
        await copyFile(target, backup, constants.COPYFILE_EXCL);
        hadExisting = true;
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      saved = true;
      await saveCredential(channel, auth);
    }
    await save("config.json", next);
  } catch (e) {
    if (saved) {
      try {
        if (hadExisting) await rename(backup, target);
        else
          await unlink(target).catch((e) => {
            if (e.code !== "ENOENT") throw e;
          });
      } catch {
        preserveBackup = true;
        throw Error(
          "保存失败，旧凭据未能自动恢复。请检查本地配置和私有备份；不要共享这些文件。",
        );
      }
    }
    throw e;
  } finally {
    if (hadExisting && !preserveBackup) await unlink(backup).catch(() => {});
    if (handle) {
      await handle.close();
      await unlink(lockfile);
    }
  }
}
const defaultOps = {
  read: config,
  lock: async () => {
    // Setup can change the shared project and export root; neither channel may
    // keep a stale permission snapshot during changes.
    const unlockQQ = await acquire("qq");
    try {
      const unlockWx = await acquire("weixin");
      return async () => {
        try {
          await unlockWx();
        } finally {
          await unlockQQ();
        }
      };
    } catch (error) {
      await unlockQQ();
      throw error;
    }
  },
  persist: persistPairing,
  paired: async (name, c) =>
    name === "qq"
      ? !!c.qq?.owner
      : access(file("weixin.auth.json")).then(
          () => true,
          (e) => {
            if (e.code === "ENOENT") return false;
            throw e;
          },
        ),
  detect: detectCodex,
  dir: async (value) => scopedDirectory(await ensureWorkspace(value)),
  weixin: async (opts) => (await import("./weixin.mjs")).login(opts),
  qqQR: async (opts) => (await import("./qq.mjs")).provisionQQ(opts),
  qqOwner: async (...args) => (await import("./qq.mjs")).pairQQ(...args),
};

// Injection is only a programmatic test seam; no remote command selects dependencies or paths.
export async function runSetup({
  signal,
  ui,
  ops = {},
  cwd = defaultWorkspace(),
} = {}) {
  const api = { ...defaultOps, ...ops };
  const io = ui || terminalUI(signal);
  const ask = (q, options) => io.ask(q, options);
  const say = (msg) => io.print(msg);
  const yes = async (q) =>
    /^(?:y|yes|是)$/i.test((await ask(q + " [y/N]")).trim());
  const pick = async (label, values, fallback) => {
    for (;;) {
      const v = (await ask(label + " [" + fallback + "]")).trim() || fallback;
      if (values.includes(v)) return v;
      say("请选择：" + values.join(" / "));
    }
  };
  const directory = async (
    label,
    previous,
    { customFileRoot = false, sendOnly = false } = {},
  ) => {
    for (;;) {
      const v =
        (await ask(label + (previous ? " [" + previous + "]" : ""))).trim() ||
        previous;
      if (customFileRoot && (!v || v === "=")) return "";
      if (sendOnly && v === "-") return "";
      if (!v) {
        say("未选择项目目录。");
        continue;
      }
      try {
        return await api.dir(v.replace(/^"(.*)"$/, "$1"));
      } catch {
        say(
          "请选择现有项目或独立导出目录的绝对路径，不可选磁盘根目录、整个用户目录或普通文件。",
        );
      }
    }
  };
  signal?.throwIfAborted();
  say(
    "Codex IM · 本机接入向导 / Local setup\n扫码只绑定你自己的私聊，不需要公网端口；Ctrl+C 可取消。",
  );
  const chan =
    (await pick("渠道：1 微信 / 2 QQ", ["1", "2"], "1")) === "2"
      ? "qq"
      : "weixin";
  // Same lock as pair/listen: no active listener can acquire different credentials mid-turn.
  const unlock = await api.lock(chan);
  let result;
  try {
    const prior = await api.read();
    const old = prior[chan] || {};
    const paired = await api.paired(chan, prior);
    say(
      paired
        ? "当前渠道已有绑定，默认保留；不会读取或显示现有密钥。"
        : "此渠道尚未绑定。",
    );
    const suggestion = prior.workspace || cwd;
    const workspace = await directory(
      "Codex 工作区绝对路径（回车确认所示目录；输入 - 仅发通知）",
      suggestion,
      { sendOnly: true },
    );
    let codexPath = prior.codexPath || "";
    if (workspace) {
      const detected = await api.detect(codexPath);
      if (detected) {
        codexPath = detected;
        say(
          "Codex CLI: " +
            codexPath +
            "（未检查账号；手机发任务需已在本机登录）",
        );
      } else {
        const entered = (
          await ask(
            "未识别到 Codex CLI。输入 Codex 可执行文件绝对路径，或回车取消以便安装后再试：",
          )
        )
          .trim()
          .replace(/^"(.*)"$/, "$1");
        if (!entered) throw abortError();
        codexPath = await api.detect(entered);
        if (!codexPath)
          throw Error(
            "此路径不可用；请指定真实 Codex CLI，而非桌面界面或启动脚本。",
          );
      }
    }
    let permission = PERMISSIONS.includes(old.permission)
      ? old.permission
      : "read-only";
    let prompt = promptText(old.prompt);
    let groupPrompt = promptText(old.groupPrompt);
    let fileRoot = prior.fileRoot || "";
    let filesEnabled = prior.filesEnabled === true;
    say(
      "权限 " +
        permission +
        " · 身份提示词" +
        (prompt ? "已设置" : "未设置") +
        " · 文件发送 " +
        (filesEnabled ? "已启用" : "关闭") +
        "。不会自动发送文件。",
    );
    if (await yes("更改此渠道的私聊权限、私聊身份或群聊身份提示词？")) {
      permission =
        PERMISSIONS[
          Number(
            await pick(
              "权限：1 只读 / 2 编辑工作区 / 3 完全访问（仅限本人私聊）",
              ["1", "2", "3"],
              String(PERMISSIONS.indexOf(permission) + 1),
            ),
          ) - 1
        ];
      if (
        permission === "danger-full-access" &&
        permission !== old.permission &&
        !(await yes(
          "完全权限会关闭 Codex 沙箱和命令审批，可读写工作区以外的文件并联网。确认允许？",
        ))
      )
        throw abortError();
      const entered = (
        await ask(
          "私聊身份提示词（最多 2000 字，回车保留，输入 - 清除，不要填写密钥）",
        )
      ).trim();
      if (entered) prompt = entered === "-" ? "" : promptText(entered);
      const shared = (
        await ask(
          (chan === "qq"
            ? "QQ 群聊身份提示词"
            : "微信群聊身份提示词预设（目前仅支持私聊）") +
            "（本渠道所有群共用，最多 2000 字，回车保留，输入 - 清除）",
        )
      ).trim();
      if (shared) groupPrompt = shared === "-" ? "" : promptText(shared);
    }
    // Migrated v0.1 installations never gain file egress implicitly.
    const fileChoice = await pick(
      "允许按本人明确要求发送本机原生文件？1 关闭 / 2 开启",
      ["1", "2"],
      filesEnabled ? "2" : "1",
    );
    filesEnabled = fileChoice === "2";
    if (filesEnabled) {
      fileRoot = workspace
        ? await directory(
            "允许发送文件的目录（回车保留，= 表示随工作区：" + workspace + "）",
            fileRoot,
            { customFileRoot: true },
          )
        : await directory(
            "仅通知模式：请填写明确授权的文件发送目录",
            fileRoot,
            {},
          );
      say(
        "文件仅可从 " +
          (fileRoot || workspace) +
          " 内选取。开启此功能不等于同意自动发送。",
      );
    }
    if (permission === "workspace-write")
      say("工作区内可以直接改文件。请只绑定可信私聊。");
    const next = {
      ...defaults,
      ...prior,
      workspace,
      codexPath,
      fileRoot,
      filesEnabled,
      fileMaxMiB: prior.fileMaxMiB ?? defaults.fileMaxMiB,
      [chan]: { ...old, permission, prompt, groupPrompt },
    };
    if (old.permission !== permission || old.prompt !== prompt)
      next[chan].settingsEpoch = randomUUID();
    if (prior.workspace && prior.workspace !== workspace) {
      for (const key of channels)
        next[key] = {
          ...next[key],
          threadId: "",
          conversationEpoch: randomUUID(),
          settingsEpoch: randomUUID(),
        };
    }
    if (
      ((prior.workspace && prior.workspace !== workspace) ||
        (prior.fileRoot && prior.fileRoot !== fileRoot) ||
        ((prior.filesEnabled === true) !== filesEnabled && prior.workspace)) &&
      (paired || (await api.paired(chan === "qq" ? "weixin" : "qq", prior))) &&
      !(await yes(
        "工作区和文件发送设置是两个渠道共享的；确认修改？更新后请重新启动所需监听器。",
      ))
    )
      throw abortError();
    const rebind = paired ? await yes("替换现有绑定？回车保留当前主人") : true;
    if (old.allowApprovals === true && !rebind)
      say("此渠道已开启私聊审批。请核对编号和详情后再批准单次操作或本轮额外权限。");
    else
      say("私聊审批默认关闭，换绑后需重新开启。可在本机「私聊设置」中按渠道确认开启。");
    let auth;
    if (rebind) {
      signal?.throwIfAborted();
      if (chan === "weixin") {
        say("用你自己的微信扫描下面的临时二维码，在手机上确认。");
        auth = await api.weixin({
          signal,
          qrDisplay: (url) => io.qr(url),
          print: say,
          onStatus: (state) => {
            const labels = {
              wait: "等待扫码",
              scaned: "已扫码，等待手机确认",
              need_verifycode: "等待手机验证码",
              confirmed_but_need_verifycode: "等待手机验证码",
              confirmed: "已确认",
              scaned_but_redirect: "正在刷新官方连接",
            };
            if (labels[state]) say(labels[state]);
          },
          readPin: (s) =>
            ask("微信在手机上显示的验证数字（隐藏）:", {
              secret: true,
              signal: s,
            }),
        });
      } else {
        let method = await pick(
          "QQ 接入：1 官方二维码 / 2 手工连接已有机器人",
          ["1", "2"],
          "1",
        );
        let appId, secret, owner;
        if (method === "1") {
          try {
            say(
              "请用你自己的 QQ 扫描官方授权码并核对机器人；进入授权页后按平台提示完成。",
            );
            const r = await api.qqQR({ signal, onQR: (url) => io.qr(url) });
            appId = r.appId;
            secret = r.secret;
            owner = r.owner;
            if (!validId(appId) || typeof secret !== "string" || !secret)
              throw Error("invalid provisioning result");
          } catch (e) {
            signal?.throwIfAborted();
            if (e.name === "AbortError") throw e;
            say(
              "官方扫码未成功。可稍后重试，或在 QQ 开放平台创建机器人，按平台要求打开私聊/发送、测试成员与 IP 权限。",
            );
            if (!(await yes("现在改用手工 AppID + AppSecret？")))
              throw abortError();
            method = "2";
          }
        }
        if (method === "2") {
          say(
            "请只在本机输入，不要在聊天或命令历史中粘贴 AppSecret。开放平台：https://q.qq.com/",
          );
          appId =
            (
              await ask(
                "QQ 机器人 AppID" +
                  (old.appId ? " [" + old.appId + "]" : "") +
                  ":",
              )
            ).trim() || old.appId;
          if (!validId(appId)) throw Error("无效 AppID。");
          secret = await ask("QQ 机器人 AppSecret（隐藏）:", { secret: true });
          if (!secret) throw abortError();
          owner = undefined;
        }
        if (validId(owner)) {
          if (
            !(await yes(
              "手机上确认的是你本人的 QQ 和所选机器人，现在保存这个私聊绑定？",
            ))
          )
            throw abortError();
        } else {
          say(
            "QQ 未提供经确认的用户标识。请用自己的 QQ 私聊该机器人，发送即将显示的一次性短语。",
          );
          owner = await api.qqOwner(appId, secret, { signal, print: say });
          if (!validId(owner))
            throw Error("未获得经确认的 QQ 私聊身份，配置未更改。");
        }
        next.qq = { ...next.qq, appId, owner };
        auth = { secret };
      }
    }
    if (rebind) {
      next[chan] = {
        ...next[chan],
        threadId: "",
        conversationEpoch: randomUUID(),
        settingsEpoch: randomUUID(),
        ...(chan === "qq"
          ? {
              groups: [],
              groupPermission:
                prior.qq.groupPermission === "read-only"
                  ? "read-only"
                  : "workspace-write",
            }
          : {}),
      };
    }
    signal?.throwIfAborted();
    await api.persist({ prior, next, channel: chan, auth });
    say(
      "已保存 · " +
        (chan === "qq" ? "QQ" : "微信") +
        "。向导未发送任何测试消息。",
    );
    const command = "npm run im -- listen " + chan;
    const startListener =
      Boolean(workspace) &&
      (await yes("现在开始接收该私聊的任务？保持此终端开启，Ctrl+C 停止"));
    say(
      workspace
        ? "今后无需重新绑定，运行 " + command + " 即可接收任务。"
        : chan === "qq"
          ? "仅通知模式。请在 QQ 机器人资料卡开启「允许主动发消息」。"
          : "仅通知模式。微信请在本人最近一次私聊后的 24 小时内接收通知。长任务建议选 QQ。",
    );
    result = { channel: chan, startListener };
  } finally {
    await unlock();
  }
  return result;
}
