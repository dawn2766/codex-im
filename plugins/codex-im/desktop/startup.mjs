// Per-user startup. Only channels the user starts in this manager can be remembered.
import { execFile } from "node:child_process";
import {
  stat,
  lstat,
  mkdir,
  unlink,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { followCodex } from "./follow.mjs";
import {
  config,
  file,
  readJSON,
  save,
  channels,
  listenerProfile,
} from "../src/config.mjs";
const pref = "desktop-login.json";
export async function followsDesktop() {
  if (process.platform !== "win32") return false;
  const p = await readJSON(pref, null).catch(() => null);
  return (
    p?.version === 1 &&
    p.enabled === true &&
    p.mode === "codex" &&
    channels.some((name) => !!p.channels?.[name])
  );
}
function message(publicMessage) {
  return Object.assign(Error(publicMessage), { publicMessage });
}
// Non-ASCII paths must not pass through Windows PowerShell's legacy console
// input code page or ANSI shortcut automation. Windows Script Host reads this
// fixed windowed entry as UTF-16LE. No credentials, user commands or network.
async function startupFolder() {
  // The offline GUI fixture must never reach the Windows Startup folder.
  if (process.env.CODEX_IM_TEST_STARTUP_DIR === "1") {
    if (!path.isAbsolute(process.env.CODEX_IM_HOME || ""))
      throw message("The startup fixture requires an isolated home.");
    const dir = file("startup-fixture");
    await mkdir(dir, { recursive: true });
    return dir;
  }
  const exe = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return new Promise((ok, fail) =>
    execFile(
      exe,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);[Console]::Write([Environment]::GetFolderPath('Startup'))",
      ],
      { windowsHide: true, encoding: "utf8", timeout: 15000 },
      (e, value) =>
        e || !path.win32.isAbsolute(value.trim())
          ? fail(message("Windows Startup folder unavailable."))
          : ok(value.trim()),
    ),
  );
}
const launcher = fileURLToPath(
  new URL("./windows/Launch.vbs", import.meta.url),
);
const plugin =
  /^(.*[\\/]plugins[\\/]cache[\\/]codex-im-labs[\\/]codex-im[\\/])(\d+\.\d+\.\d+)[\\/]desktop[\\/]windows[\\/]Launch\.vbs$/i;
function loginScript(launch) {
  return Buffer.from(
    "\ufeff' Codex IM desktop: explicit per-user login opt-in\r\nOption Explicit\r\n" +
      'CreateObject("Shell.Application").ShellExecute WScript.FullName, Chr(34) & "' +
      launch +
      '" & Chr(34) & " --login", "", "open", 0\r\n',
    "utf16le",
  );
}
export async function loginShortcut(
  enabled,
  launch = launcher,
  testFolder,
  upgrade,
) {
  const dir = testFolder ?? (await startupFolder()),
    target = path.join(dir, "Codex IM Listener.vbs");
  if (!path.isAbsolute(launch) || /[\x00-\x1f"]/u.test(launch))
    throw message("Invalid desktop installation path.");
  const script = loginScript(launch);
  // Never overwrite or remove a same-named entry owned by another installation.
  if (enabled && !upgrade) {
    try {
      await writeFile(target, script, { flag: "wx", mode: 0o600 });
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  let st;
  try {
    st = await lstat(target);
  } catch (e) {
    if ((!enabled || upgrade) && e.code === "ENOENT") return;
    throw e;
  }
  if (st.isFile() && !st.isSymbolicLink() && st.size <= script.length + 128) {
    const bytes = await readFile(target);
    if (script.equals(bytes)) {
      if (!enabled) await unlink(target);
      return;
    }
    // Marketplace versions are siblings, e.g. <cache>/codex-im/0.12.0/.
    // Match the entire generated script and the exact same marketplace.
    const oldPath = bytes
      .toString("utf16le")
      .match(/ & "([^"\r\n]+)" & Chr\(34\) & " --login"/)?.[1];
    const old = oldPath?.match(plugin),
      next = launch.match(plugin);
    if (
      old &&
      next &&
      !path.relative(old[1], next[1]) &&
      loginScript(oldPath).equals(bytes)
    ) {
      if (!enabled) return unlink(target);
      if (next[2].localeCompare(old[2], "en", { numeric: true }) > 0) {
        if (upgrade) {
          await upgrade(); // npm is only allowed during explicit setup
          if (!bytes.equals(await readFile(target))) return;
        }
        const temp = target + "." + randomUUID() + ".tmp";
        try {
          await writeFile(temp, script, { flag: "wx", mode: 0o600 });
          await rename(temp, target);
          return true;
        } finally {
          await unlink(temp).catch(() => {});
        }
      }
    }
  }
  throw message(
    "同名登录启动项不属于此安装。Another login entry already uses that name.",
  );
}
// Opening the new plugin explicitly may advance an existing startup entry,
// even when the previous plugin's manager still owns the live session.
export async function refreshPluginStartup(prepare) {
  if (process.platform !== "win32" || !plugin.test(launcher)) return;
  const p = await readJSON(pref, null);
  if (
    p?.version !== 1 ||
    p.enabled === false ||
    !channels.some((n) => p.channels?.[n])
  )
    return;
  const moved = await loginShortcut(true, launcher, undefined, prepare);
  if (moved && (await followsDesktop())) await followCodex(true);
}
export async function listenerFootprint(channel, { legacy = false } = {}) {
  const c = await config();
  const s = await stat(file(channel + ".auth.json")).catch(() => null);
  if (!s?.isFile() || !c.workspace) return null; // Environment-only CLI credentials are not logon credentials.
  let profile = listenerProfile(c, channel);
  if (legacy) {
    // Before 0.17.1 only opt-ins included this key, immediately after permission.
    const previous = {};
    for (const [key, value] of Object.entries(profile)) {
      previous[key] = value;
      if (key === "permission") previous.allowApprovals = true;
    }
    profile = previous;
  }
  // Pin the binding and runtime settings without opening credential bytes.
  return createHash("sha256")
    .update(
      JSON.stringify([
        s.size,
        s.mtimeMs,
        c.workspace,
        c.codexPath,
        // Retain pre-upgrade fingerprint slots for existing startup entries.
        c.filesEnabled ?? false,
        c.fileRoot ?? "",
        c.fileMaxMiB ?? 100,
        c.turnTimeoutMinutes,
        profile,
        ...(c.dot?.id ? [c.dot.id] : []),
      ]),
    )
    .digest("hex");
}
export function createStartup(
  supervisor,
  {
    platform = process.platform,
    edit = loginShortcut,
    watch = followCodex,
    scope = listenerFootprint,
    read = () =>
      readJSON(pref, {
        version: 1,
        enabled: true,
        mode: "codex",
        channels: {},
      }),
    write = (p) => save(pref, p),
  } = {},
) {
  const supported = platform === "win32";
  let tail = Promise.resolve(),
    failed = false;
  const one = (f) => {
    const p = tail.then(f);
    tail = p.catch(() => {
      failed = true;
    });
    return p;
  };
  // Existing version 1 lists predate the enabled flag. A missing file opts in
  // future manual starts, but invalid data must never authorize a listener.
  async function saved() {
    const p = await read().catch(() => null);
    if (
      p?.version === 1 &&
      (p.enabled === undefined || typeof p.enabled === "boolean") &&
      (p.mode === undefined || (p.mode === "codex" && p.enabled === true)) &&
      p.channels &&
      typeof p.channels === "object" &&
      !Array.isArray(p.channels) &&
      Object.entries(p.channels).every(
        ([name, value]) =>
          channels.includes(name) &&
          typeof value === "string" &&
          value.length > 0,
      )
    )
      return p;
    failed = true;
    return { version: 1, enabled: false, channels: {} };
  }
  async function enrolled(name, saved) {
    const current = await scope(name);
    if (!current || saved === current) return current;
    // Accept the old fingerprint only while the current binding stays unchanged.
    if (
      saved === (await scope(name, { legacy: true })) &&
      current === (await scope(name))
    )
      return current;
  }
  async function snapshot() {
    if (!supported) return { supported: false, enabled: false, channels: [] };
    const p = await saved();
    const enabled = p.enabled !== false;
    const names = enabled ? channels.filter((c) => p.channels[c]) : [];
    const ready = [];
    for (const c of names) {
      if (await enrolled(c, p.channels[c]).catch(() => false)) ready.push(c);
    }
    return {
      supported,
      enabled,
      ...(p.mode ? { mode: p.mode } : {}),
      channels: ready,
      ...(ready.length !== names.length ? { stale: true } : {}),
      ...(failed ? { error: true } : {}),
    };
  }
  async function apply(previous, enabled, chosen, mode) {
    // Persist an explicit off even if the OS refuses to remove the shortcut.
    // An empty list needs no shortcut and must not launch an idle manager.
    const follow = mode === "codex";
    await write({
      version: 1,
      enabled,
      ...(follow ? { mode } : {}),
      channels: chosen,
    });
    const hadEntries = Object.keys(previous.channels).length > 0;
    if (Object.keys(chosen).length) {
      try {
        await edit(true);
        if (follow) await watch(true);
      } catch (e) {
        await write(previous);
        if (!hadEntries && follow) await edit(false).catch(() => {});
        throw e;
      }
      if (!follow && previous.mode === "codex" && hadEntries)
        await watch(false);
    } else if (hadEntries) {
      await Promise.all([
        edit(false),
        previous.mode === "codex" ? watch(false) : undefined,
      ]);
    }
    failed = false;
  }
  function set({ enabled, mode = enabled ? "login" : "manual" }) {
    return one(async () => {
      if (!supported) throw message("此功能仅适用于 Windows。Windows only.");
      if (!["codex", "login", "manual"].includes(mode))
        throw Error("Invalid startup mode.");
      const previous = await saved(),
        chosen = {};
      enabled = mode !== "manual";
      if (enabled) {
        for (const name of channels) {
          const value = supervisor.runningScope(name);
          if (value && value === (await scope(name))) chosen[name] = value;
        }
      }
      await apply(previous, enabled, chosen, mode);
      return { ok: true };
    });
  }
  // Called only by the explicit Start action. A settings restart, login or
  // automatic retry is never allowed to expand the persisted list.
  function start(name) {
    if (!supported) return supervisor.start(name);
    return supervisor.start(name, {
      onReady(value) {
        if (!value) return;
        void one(async () => {
          const p = await saved();
          if (p.enabled === false || value !== (await scope(name))) return;
          await apply(p, true, { ...p.channels, [name]: value }, p.mode);
        });
      },
    });
  }
  // Only authenticated local IPC can request an automatic restore.
  function restore(trigger = "login") {
    return one(async () => {
      if (!supported) return;
      const p = await saved();
      if (p.enabled === false || trigger !== (p.mode ?? "login")) return;
      for (const name of channels) {
        if (!p.channels[name]) continue;
        try {
          const expected = await enrolled(name, p.channels[name]);
          if (expected) await supervisor.start(name, { expected });
        } catch {
          /* A stale/external lock or changed binding never authorizes an automatic replacement. */
        }
      }
    });
  }
  return { snapshot, set, start, restore, idle: () => tail };
}
