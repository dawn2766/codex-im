import {
  chmod,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
  open,
  lstat,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

const home = () =>
  process.env.CODEX_IM_HOME ||
  path.join(
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || os.homedir()
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
    "codex-im",
  );
export const file = (name) => path.join(home(), name);
export const codexHome = () => {
  const env = process.env.CODEX_HOME;
  return env && path.isAbsolute(env) ? env : path.join(os.homedir(), ".codex");
};
export const defaultWorkspace = () => path.join(codexHome(), "im");
export async function ensureWorkspace(value) {
  if (
    typeof value === "string" &&
    path.isAbsolute(value) &&
    path.relative(defaultWorkspace(), value) === ""
  ) {
    await mkdir(value, { recursive: true, mode: 0o700 });
    const st = await lstat(value);
    if (!st.isDirectory() || st.isSymbolicLink())
      throw Error("The default IM workspace must be a dedicated directory.");
  }
  return value;
}
export const channels = ["qq", "weixin"];
export function validChannelList(value) {
  return (
    Array.isArray(value) &&
    value.length <= channels.length &&
    value.every((name) => channels.includes(name)) &&
    new Set(value).size === value.length
  );
}
export function channelName(s) {
  if (!channels.includes(s)) throw Error("Channel must be qq or weixin.");
  return s;
}
export async function readJSON(name, fallback) {
  try {
    return JSON.parse(await readFile(file(name), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT" && fallback !== undefined) return fallback;
    throw Error("Cannot read " + name + " (missing or invalid JSON).");
  }
}
async function prepare() {
  await mkdir(home(), { recursive: true, mode: 0o700 });
}
export async function save(name, value, exclusive = false) {
  await prepare();
  const data = JSON.stringify(value, null, 2) + "\n",
    target = file(name);
  if (exclusive) return writeFile(target, data, { mode: 0o600, flag: "wx" });
  const tmp = target + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await rename(tmp, target);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
export async function acquire(name, { managedId } = {}) {
  await prepare();
  const target = file(channelName(name) + ".lock");
  let handle;
  try {
    handle = await open(target, "wx", 0o600);
  } catch (e) {
    if (e.code === "EEXIST")
      throw Object.assign(
        Error("Listener already running or stale lock: " + target),
        { code: "ELISTENERLOCK" },
      );
    throw e;
  }
  try {
    await handle.writeFile(
      managedId && /^[a-f0-9-]{36}$/.test(managedId)
        ? "codex-im-desktop/1 " + process.pid + " " + managedId
        : String(process.pid),
    );
  } catch (e) {
    await handle.close();
    await unlink(target);
    throw e;
  }
  return async () => {
    await handle.close();
    await unlink(target);
  };
}
const channelDefaults = {
  threadId: "",
  engine: "codex",
  permission: "read-only",
  allowApprovals: false,
  model: "",
  effort: "",
  prompt: "",
  groupPrompt: "",
};
export const MAX_FILE_MIB = 200;
export const MAX_FILE_BYTES = MAX_FILE_MIB * 1024 * 1024;
export const defaults = {
  get workspace() {
    return defaultWorkspace();
  },
  codexPath: "",
  filesEnabled: false,
  fileRoot: "",
  fileMaxMiB: MAX_FILE_MIB,
  turnTimeoutMinutes: 60,
  qq: {
    appId: "",
    owner: "",
    groupReplies: true,
    groupPermission: "workspace-write",
    groups: [],
    ...channelDefaults,
  },
  weixin: { ...channelDefaults },
};
// Live group preferences do not restart listeners or invalidate saved
// Windows startup fingerprints, including profiles saved before groupPrompt.
export function listenerProfile(cfg, name) {
  const { groupPrompt, ...profile } = cfg[name];
  // Absence and an explicit opt-out have the same pre-upgrade fingerprint.
  if (profile.allowApprovals !== true) delete profile.allowApprovals;
  if (name === "qq") profile.groups = [];
  return profile;
}
export async function config() {
  const fresh = {};
  const c = await readJSON("config.json", fresh);
  if (!c || typeof c !== "object" || Array.isArray(c))
    throw Error("Configuration must be a JSON object.");
  // Preserve the previous implicit export grant and startup fingerprint.
  if (c !== fresh && c.fileMaxMiB === undefined) c.fileMaxMiB = 100;
  // Retired connections cannot transfer their permissions to the new transport.
  if (c.dot && !c.dot.tunnelId) {
    delete c.dot;
    for (const n of channels)
      if (c[n]) {
        c[n].engine = "codex";
        c[n].engineEpoch = "disconnected";
      }
  }
  for (const channel of channels) delete c[channel]?.preset;
  return {
    ...defaults,
    ...c,
    qq: {
      ...defaults.qq,
      groups: [],
      ...c.qq,
      allowApprovals: c.qq?.allowApprovals === true,
      // An existing binding must not start serving every member on upgrade.
      groupReplies:
        c.qq?.groupReplies === true ||
        (c.qq?.groupReplies === undefined && !c.qq?.owner),
    },
    weixin: {
      ...defaults.weixin,
      ...c.weixin,
      allowApprovals: c.weixin?.allowApprovals === true,
    },
  };
}
export function validId(s) {
  return (
    typeof s === "string" &&
    s.length >= 1 &&
    s.length <= 256 &&
    !/[\s*/\\\x00-\x1f]/u.test(s)
  );
}
export function threadId(id) {
  return (
    typeof id === "string" &&
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
  );
}
export const stateFile = (c) => channelName(c) + ".state.json";
export async function readState(c, identity) {
  const s = await readJSON(stateFile(c), {});
  if (s.identity !== identity) return { identity, seen: [] };
  delete s.dot;
  delete s.groupCandidates;
  delete s.preset;
  delete s.presetBase;
  delete s.overrides?.values?.preset;
  return s;
}
// Only the Windows current user can decrypt this blob. No secret on the command line.
export function protect(s, encrypt) {
  if (process.platform !== "win32") return s;
  const code =
    "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();" +
    (encrypt
      ? '$b=[Text.Encoding]::UTF8.GetBytes($s);[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,"CurrentUser"))'
      : '$b=[Convert]::FromBase64String($s);[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser"))');
  const r = spawnSync(
    path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", code],
    { input: s, encoding: "utf8", windowsHide: true, timeout: 15000 },
  );
  if (r.status !== 0) throw Error("Windows credential protection failed.");
  return r.stdout.trim();
}
const credentialFile = (channel) =>
  (channel === "dot" ? "dot" : channelName(channel)) + ".auth.json";
export async function saveCredential(channel, auth) {
  const name = credentialFile(channel);
  await save(name, {
    format: process.platform === "win32" ? "dpapi-user" : "private-json",
    data: protect(JSON.stringify(auth), true),
  });
  if (process.platform !== "win32") await chmod(file(name), 0o600);
}
export async function credential(channel) {
  const x = await readJSON(credentialFile(channel));
  if (
    x.format !== (process.platform === "win32" ? "dpapi-user" : "private-json")
  )
    throw Error("Unsupported credentials format; re-pair on this host.");
  return JSON.parse(protect(x.data, false));
}
export const saveWeixin = (auth) => saveCredential("weixin", auth);
export const weixinAuth = () => credential("weixin");
export function boundedText(value, max = 1800) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    Array.from(value).length > max
  )
    throw Error("Message must contain 1–" + max + " characters.");
  return value;
}
