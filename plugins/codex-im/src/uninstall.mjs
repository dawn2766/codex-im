// Safe, agent-friendly cleanup. The default is a dry run. Destructive data
// removal requires both --confirm and --purge-data.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { file, codexHome, defaultWorkspace } from "./config.mjs";
import { stopControl } from "../desktop/launch.mjs";
import { loginShortcut } from "../desktop/startup.mjs";

const product = "io.github.dawn2766.codex-im.desktop";
const exists = async (p) => fs.lstat(p).then(() => true, (e) => e.code === "ENOENT" ? false : Promise.reject(e));
const pluginRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const companionApp = process.platform === "win32" && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "Programs", "Codex IM", "app")
  : null;
const companionRoot = companionApp && path.dirname(companionApp);
const launchFor = (app) => path.join(app, "plugins", "codex-im", "desktop", "windows", "Launch.vbs");

async function ownedCompanion() {
  if (!companionRoot || !(await exists(path.join(companionRoot, ".codex-im-owner")))) return false;
  return (await fs.readFile(path.join(companionRoot, ".codex-im-owner"), "utf8")).trim() === product;
}
async function assertNoLinkedParents(target) {
  let cursor = path.resolve(target);
  while (true) {
    const st = await fs.lstat(cursor).catch((e) => e.code === "ENOENT" ? null : Promise.reject(e));
    if (st) {
      if (st.isSymbolicLink() || !st.isDirectory()) throw Error("Refusing to remove an untrusted path.");
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}
async function runShortcutCleanup(plugin) {
  if (process.platform !== "win32" || !plugin || !(await exists(plugin))) return false;
  const script = path.join(plugin, "desktop", "windows", "RemoveLegacyShortcuts.vbs");
  if (!(await exists(script))) return false;
  const wscript = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "wscript.exe");
  await new Promise((resolve, reject) => {
    const child = spawn(wscript, [script, plugin], { windowsHide: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(Error("Shortcut cleanup failed.")));
  });
  return true;
}
async function removeStartup(plugin) {
  const launch = plugin && path.join(plugin, "desktop", "windows", "Launch.vbs");
  if (process.platform !== "win32" || !launch || !(await exists(launch))) return false;
  try {
    await loginShortcut(false, launch);
    return true;
  } catch {
    // A same-named startup entry with another owner remains untouched.
    return false;
  }
}
async function stopApp(app) {
  if (!app || !(await exists(launchFor(app)))) return false;
  if (process.platform !== "win32") return false;
  const wscript = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "wscript.exe");
  await new Promise((resolve) => {
    const child = spawn(wscript, [launchFor(app), "--stop"], { windowsHide: true, stdio: "ignore" });
    child.once("error", resolve);
    child.once("exit", resolve);
  });
  return true;
}
function safeDataPath() {
  const p = path.dirname(path.resolve(file("config.json")));
  const protectedPaths = [os.homedir(), codexHome(), defaultWorkspace(), process.env.LOCALAPPDATA].filter(Boolean)
    .map((x) => path.resolve(x));
  if (!path.isAbsolute(p) || path.parse(p).root === p || protectedPaths.some((x) => p.toLowerCase() === x.toLowerCase()))
    throw Error("Refusing to remove an unsafe CODEX_IM_HOME path.");
  return p;
}

export async function uninstall({ confirm = false, purgeData = false, removeCompanion = false,
  stopManager = stopControl, stopCompanion = stopApp, removeStartupEntry = removeStartup,
  shortcutCleanup = runShortcutCleanup } = {}) {
  if (purgeData && !confirm) throw Error("Pass --confirm together with --purge-data to remove private data.");
  if (removeCompanion && !confirm) throw Error("Pass --confirm together with --remove-companion to remove the Windows companion.");
  const companionOwned = await ownedCompanion();
  const data = safeDataPath();
  const actions = [
    "Stop the Codex IM manager and remove only owned Windows login/shortcut entries.",
    "Run codex plugin remove codex-im@codex-im-labs after this command returns.",
  ];
  if (purgeData) actions.push("Delete " + data + " including credentials, state, logs, jobs and runtime cache.");
  if (removeCompanion) actions.push(companionOwned ? "Delete the marked Windows companion." : "Keep the Windows companion because its owner marker did not match.");
  if (!confirm) return { dryRun: true, actions, data, companionOwned };

  await stopManager().catch(() => {});
  if (companionApp) await stopCompanion(companionApp);
  await removeStartupEntry(pluginRoot);
  if (companionOwned) await removeStartupEntry(path.join(companionApp, "plugins", "codex-im"));
  await shortcutCleanup(pluginRoot).catch(() => {});
  if (companionOwned) await shortcutCleanup(path.join(companionApp, "plugins", "codex-im")).catch(() => {});
  if (removeCompanion && companionOwned) {
    await assertNoLinkedParents(companionRoot);
    const st = await fs.lstat(companionRoot);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error("Refusing to remove an untrusted Windows companion path.");
    await fs.rm(companionRoot, { recursive: true, force: false, maxRetries: 3 });
  }
  if (purgeData) {
    await assertNoLinkedParents(data);
    const st = await fs.lstat(data).catch(() => null);
    if (st && (!st.isDirectory() || st.isSymbolicLink())) throw Error("Refusing to remove an untrusted CODEX_IM_HOME path.");
    if (st) await fs.rm(data, { recursive: true, force: false, maxRetries: 3 });
  }
  return { dryRun: false, actions, data, companionOwned };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = new Set(process.argv.slice(2));
    const result = await uninstall({
      confirm: args.has("--confirm"),
      purgeData: args.has("--purge-data"),
      removeCompanion: args.has("--remove-companion"),
    });
    console.log((result.dryRun ? "Dry run. No files were removed.\n" : "Codex IM cleanup completed.\n") + result.actions.map((x) => "- " + x).join("\n"));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
