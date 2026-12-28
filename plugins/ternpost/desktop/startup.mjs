// Windows user opt-in only. No services, scheduled tasks, machine-wide settings or implicit channel selection.
import { execFile } from "node:child_process";
import { stat, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { config, file, readJSON, save, channels } from "../src/config.mjs";
const pref = "desktop-login.json";
function message(publicMessage) {
  return Object.assign(Error(publicMessage), { publicMessage });
}
export function loginShortcut(
  enabled,
  launch = fileURLToPath(new URL("./windows/Launch.vbs", import.meta.url)),
  testFolder,
) {
  // Use a known-folder lookup (supports redirected Startup) and verify the marker AND exact launch target.
  const code =
    "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.UTF8Encoding]::new($false);$p=[Console]::In.ReadToEnd()|ConvertFrom-Json;$w=New-Object -ComObject WScript.Shell;" +
    "$folder=if($p.testFolder){$p.testFolder}else{$w.SpecialFolders.Item('Startup')};$l=Join-Path $folder 'Ternpost Listener.lnk';$x=$w.CreateShortcut($l);" +
    "$exe=Join-Path $env:SystemRoot 'System32\\wscript.exe';$argsText=([char]34)+$p.launch+([char]34)+' --login';$marker='Ternpost desktop: opt-in listener';" +
    "$exists=[IO.File]::Exists($l);if($exists -and ($x.Description -ne $marker -or $x.TargetPath -ne $exe -or $x.Arguments -ne $argsText)){throw 'Name in use'};" +
    "if($p.enabled){$x.TargetPath=$exe;$x.Arguments=$argsText;$x.Description=$marker;$x.WorkingDirectory=[IO.Path]::GetDirectoryName($p.launch);$x.WindowStyle=7;$x.Save()}elseif($exists){[IO.File]::Delete($l)}";
  const exe = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return new Promise((ok, fail) => {
    const child = execFile(
      exe,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", code],
      { windowsHide: true, timeout: 15000 },
      (err) =>
        err
          ? fail(
              message(
                "无法更改当前用户的登录快捷方式。Could not update the user login shortcut.",
              ),
            )
          : ok(),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ enabled, launch, testFolder }));
  });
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
        c[channel],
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
    return { supported, enabled: enabled.length > 0, channels: enabled };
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
