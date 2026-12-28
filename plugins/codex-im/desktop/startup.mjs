// Windows user opt-in only. No services, scheduled tasks, machine-wide settings or implicit channel selection.
import { execFile } from "node:child_process";
import { stat, lstat, unlink, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  config,
  file,
  readJSON,
  save,
  channels,
  listenerProfile,
} from "../src/config.mjs";
const pref = "desktop-login.json";
function message(publicMessage) {
  return Object.assign(Error(publicMessage), { publicMessage });
}
// Non-ASCII paths must not pass through Windows PowerShell's legacy console
// input code page or ANSI shortcut automation. Windows Script Host reads this
// fixed windowed entry as UTF-16LE. No credentials, user commands or network.
async function startupFolder() {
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
export async function loginShortcut(
  enabled,
  launch = fileURLToPath(new URL("./windows/Launch.vbs", import.meta.url)),
  testFolder,
) {
  const dir = testFolder ?? (await startupFolder()),
    target = path.join(dir, "Codex IM Listener.vbs");
  if (!path.isAbsolute(launch) || /[\x00-\x1f"]/u.test(launch))
    throw message("Invalid desktop installation path.");
  const script = Buffer.from(
    "\ufeff' Codex IM desktop: explicit per-user login opt-in\r\nOption Explicit\r\n" +
      'CreateObject("Shell.Application").ShellExecute WScript.FullName, Chr(34) & "' +
      launch +
      '" & Chr(34) & " --login", "", "open", 0\r\n',
    "utf16le",
  );
  // Never overwrite or remove a same-named entry owned by another installation.
  if (enabled) {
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
    if (!enabled && e.code === "ENOENT") return;
    throw e;
  }
  if (
    !st.isFile() ||
    st.isSymbolicLink() ||
    st.size !== script.length ||
    !script.equals(await readFile(target))
  )
    throw message(
      "同名登录启动项不属于此安装。Another login entry already uses that name.",
    );
  if (!enabled) await unlink(target);
}
async function footprint(channel) {
  const c = await config();
  const s = await stat(file(channel + ".auth.json")).catch(() => null);
  if (!s?.isFile() || !c.workspace) return null; // Environment-only CLI credentials are not logon credentials.
  // Never open credential bytes. A rebind or permission/workspace/model change requires explicit re-arming.
  return createHash("sha256")
    .update(
      JSON.stringify([
        s.size,
        s.mtimeMs,
        c.workspace,
        c.codexPath,
        c.filesEnabled,
        c.fileRoot,
        c.fileMaxMiB,
        c.turnTimeoutMinutes,
        listenerProfile(c, channel),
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
    scope = footprint,
    read = () => readJSON(pref, {}),
    write = (p) => save(pref, p),
    clear = () =>
      unlink(file(pref)).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      }),
  } = {},
) {
  const supported = platform === "win32";
  let tail = Promise.resolve();
  const one = (f) => {
    const p = tail.then(f);
    tail = p.catch(() => {});
    return p;
  };
  // Damaged optional login preferences must never block the GUI or authorize a listener.
  const saved = () => read().catch(() => ({}));
  async function snapshot() {
    if (!supported) return { supported: false, enabled: false, channels: [] };
    const p = await saved();
    const enabled = channels.filter(
      (c) => p?.version === 1 && typeof p?.channels?.[c] === "string",
    );
    const ready = [];
    for (const c of enabled) {
      if ((await scope(c).catch(() => null)) === p.channels[c]) ready.push(c);
    }
    return {
      supported,
      enabled: enabled.length > 0,
      channels: ready,
      ...(ready.length !== enabled.length ? { stale: true } : {}),
    };
  }
  function set({ enabled }) {
    return one(async () => {
      if (!supported) throw message("此功能仅适用于 Windows。Windows only.");
      if (!enabled) {
        await clear();
        await edit(false);
        return { ok: true };
      }
      const previous = await saved(),
        chosen = {};
      for (const name of channels) {
        if ((await supervisor.status(name)).state === "running") {
          const value = await scope(name);
          if (value) chosen[name] = value;
        }
      }
      if (!Object.keys(chosen).length)
        throw message(
          "请先启动需要在登录时恢复的已绑定监听器。Start the listeners you want to resume first.",
        );
      await write({ version: 1, channels: chosen });
      try {
        await edit(true);
      } catch (e) {
        if (previous?.version === 1) await write(previous);
        else await clear();
        throw e;
      }
      return { ok: true };
    });
  }
  // Only the authenticated local --login operation invokes this; the public HTTP surface never does.
  function restore() {
    return one(async () => {
      if (!supported) return;
      const p = await saved();
      if (p?.version !== 1) return;
      for (const name of channels) {
        const expect = p.channels?.[name];
        if (typeof expect !== "string") continue;
        try {
          if ((await scope(name)) === expect) await supervisor.start(name);
        } catch {
          /* A stale/external lock or changed binding never authorizes an automatic replacement. */
        }
      }
    });
  }
  return { snapshot, set, restore };
}
