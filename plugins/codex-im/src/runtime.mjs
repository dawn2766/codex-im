// Marketplace installs contain the plugin directory alone. Resolve SDKs from
// the packaged app/source checkout or a private, content-addressed npm install.
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import lock from "../runtime-lock.json" with { type: "json" };
import { file } from "./config.mjs";

const checkout = fileURLToPath(new URL("../../../", import.meta.url));
const deps = Object.entries(lock.packages).filter(([name]) => name);
const key = createHash("sha256")
  .update(JSON.stringify(deps))
  .digest("hex")
  .slice(0, 20);
const cache = () => file("runtime-" + key);
function installed(root) {
  try {
    return deps.every(
      ([name, info]) =>
        JSON.parse(readFileSync(path.join(root, name, "package.json"), "utf8"))
          .version === info.version,
    );
  } catch {
    return false;
  }
}
const local = installed(checkout);
const directory = () => (local ? checkout : cache());
const load = (relative) =>
  import(pathToFileURL(path.join(directory(), "node_modules", relative)).href);
export const loadBot = () =>
  load("@tencent-connect/qqbot-nodejs/dist/index.js");
export const loadConnector = () =>
  load("@tencent-connect/qqbot-connector/dist/esm/index.js");
export const qrRequire = (name) =>
  createRequire(path.join(directory(), "package.json"))(name);

async function prepare(stage) {
  const win = process.platform === "win32";
  const exe = win ? process.execPath : "npm";
  const args = win
    ? [path.join(path.dirname(exe), "node_modules/npm/bin/npm-cli.js")]
    : [];
  const blank = path.join(stage, "empty-npmrc");
  await writeFile(blank, "");
  await writeFile(
    path.join(stage, "package.json"),
    JSON.stringify({ ...lock.packages[""], private: true }),
  );
  await writeFile(path.join(stage, "package-lock.json"), JSON.stringify(lock));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/^(?:NPM_|NODE_OPTIONS$|CODEX_IM_|NODE_AUTH_TOKEN$|OPENAI_|CONTROL_PLANE_|MCP_)/i.test(name),
    ),
  );
  await promisify(execFile)(
    exe,
    [
      ...args,
      "ci",
      "--omit=dev",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--no-bin-links",
      "--fetch-retries=1",
      "--fetch-timeout=18000",
      "--replace-registry-host=never",
      "--registry=https://registry.npmjs.org",
      "--userconfig=" + blank,
      "--globalconfig=" + path.join(stage, "empty-global"),
    ],
    { cwd: stage, env, timeout: 48000, windowsHide: true },
  );
}

// Only explicit setup can install. Never run npm on MCP initialization or status.
export async function ensureRuntime(install = prepare) {
  const target = cache();
  if (local || installed(target)) return;
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(file(".runtime-"));
  try {
    await install(stage, lock);
    if (!installed(stage)) throw Error("Incomplete Codex IM dependencies.");
    try {
      await rename(stage, target);
    } catch (error) {
      if (!installed(target)) throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
export async function openSettings(openBrowser) {
  const { openControl, isRunning, openURL } =
    await import("../desktop/launch.mjs");
  const { refreshPluginStartup } = await import("../desktop/startup.mjs");
  if (!local && !installed(cache())) {
    if (!(await isRunning())) await ensureRuntime();
  }
  // A failed startup repair must never block manual access to the settings.
  await refreshPluginStartup(ensureRuntime).catch(() => {});
  const url = await openControl({ openBrowser: false });
  try {
    await (openBrowser ?? openURL)(url);
    return "已请求在本机浏览器打开 Codex IM 设置。当前地址为 " + url;
  } catch {
    return "请在本机浏览器手动打开 Codex IM 设置 " + url;
  }
}
