// A tiny Windows Forms message loop waits for desktop launches and process exits.
// No resident Node/PowerShell process while Codex is closed. The compiler ships
// with .NET Framework on Windows and is only used on a cache miss.
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, readFile, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { file, readJSON, save } from "../src/config.mjs";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("windows/Follow.cs", import.meta.url));
const launcher = fileURLToPath(new URL("launch.mjs", import.meta.url));
const hash = (data) =>
  createHash("sha256").update(data).digest("hex").slice(0, 20);
const exists = (p) =>
  access(p).then(
    () => true,
    () => false,
  );

export async function compileWatcher(input, output) {
  const compiler = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  const tmp = output + "." + randomUUID() + ".exe";
  try {
    await exec(
      compiler,
      ["/nologo", "/target:winexe", "/optimize+", "/out:" + tmp, input],
      { windowsHide: true, cwd: path.dirname(compiler), timeout: 15000 },
    );
    try {
      await rename(tmp, output);
    } catch (e) {
      if (!(await exists(output))) throw e; // concurrent startup
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

export async function followCodex(
  enabled,
  { resume = false, drain = false } = {},
) {
  if (
    process.platform !== "win32" ||
    process.env.CODEX_IM_TEST_STARTUP_DIR === "1"
  )
    return;
  const home = await realpath(path.dirname(file("desktop-login.json")));
  const key = hash(home.toLowerCase());
  // A plugin upgrade can change the launcher directory even with identical C#.
  // Keep only a cache id, never an executable path supplied via settings.
  const cache = "desktop-follow.json";
  const previous = await readJSON(cache, null).catch(() => null);
  const executable = (id) => path.join(home, "desktop-follow-" + id + ".exe");
  const old =
    typeof previous === "string" && /^[a-f0-9]{20}$/.test(previous)
      ? executable(previous)
      : null;
  const stop = (exe, wait) =>
    exec(exe, wait ? [key] : [key, "detach"], {
      windowsHide: true,
      cwd: home,
      timeout: 35000,
    });
  if (!enabled) {
    if (old && (await exists(old))) await stop(old, drain);
    return;
  }
  const id = hash(
    JSON.stringify([hash(await readFile(source)), process.execPath, launcher]),
  );
  const exe = executable(id);
  if (!(await exists(exe))) await compileWatcher(source, exe);
  if (previous !== id) {
    if (old) await stop(exe, true); // release the old process and its launcher before switching
    await save(cache, id);
  }
  await new Promise((resolve, reject) => {
    const args = [
      key,
      process.execPath,
      launcher,
      resume ? "resume" : "attach",
    ];
    const p = spawn(exe, args, {
      detached: true,
      cwd: home, // an upgrade must be able to replace the installation
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const finish = (ok) => {
      clearTimeout(timer);
      p.removeListener("exit", exited);
      p.stdout.destroy();
      p.unref();
      if (ok) resolve();
      else {
        if (p.pid && p.exitCode === null) p.kill();
        reject(Error("Codex desktop watcher unavailable."));
      }
    };
    const exited = (code) => finish(code === 0); // or an existing session owns the watcher
    const timer = setTimeout(() => finish(false), 35000);
    p.once("error", () => finish(false));
    p.once("exit", exited);
    p.stdout.once("data", () => finish(true)); // one ready signal after shell registration
  });
  // The process releases its mutex shortly before Windows unmaps its image.
  if (old && old !== exe) {
    await unlink(old).catch(async (e) => {
      if (!["EBUSY", "EPERM"].includes(e.code)) return;
      await pause(300);
      await unlink(old).catch(() => {});
    });
  }
}
