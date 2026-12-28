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
function bundle(manifest) {
  const deps = Object.entries(manifest.packages).filter(([name]) => name);
  const key = createHash("sha256")
    .update(JSON.stringify(deps))
    .digest("hex")
    .slice(0, 20);
  return { manifest, deps, cache: () => file("runtime-" + key) };
}
const sdk = bundle(lock);
function installed(root, { deps }) {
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
const local = installed(checkout, sdk);
const directory = () => (local ? checkout : sdk.cache());
const load = (relative) =>
  import(pathToFileURL(path.join(directory(), "node_modules", relative)).href);
export const loadBot = () =>
  load("@tencent-connect/qqbot-nodejs/dist/index.js");
export const loadConnector = () =>
  load("@tencent-connect/qqbot-connector/dist/esm/index.js");
export const qrRequire = (name) =>
  createRequire(path.join(directory(), "package.json"))(name);

async function prepare(stage, manifest) {
  const win = process.platform === "win32";
  const exe = win ? process.execPath : "npm";
  const args = win
    ? [path.join(path.dirname(exe), "node_modules/npm/bin/npm-cli.js")]
    : [];
  const blank = path.join(stage, "empty-npmrc");
  await writeFile(blank, "");
  await writeFile(
    path.join(stage, "package.json"),
    JSON.stringify({ ...manifest.packages[""], private: true }),
  );
  await writeFile(
    path.join(stage, "package-lock.json"),
    JSON.stringify(manifest),
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/^(?:NPM_|NODE_OPTIONS$|CODEX_IM_|NODE_AUTH_TOKEN$)/i.test(name),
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
async function ensure(bundle, install = prepare) {
  const target = bundle.cache();
  if (installed(target, bundle)) return;
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(file(".runtime-"));
  try {
    await install(stage, bundle.manifest);
    if (!installed(stage, bundle))
      throw Error("Incomplete Codex IM dependencies.");
    try {
      await rename(stage, target);
    } catch (error) {
      if (!installed(target, bundle)) throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
export async function ensureRuntime(install) {
  if (!local) await ensure(sdk, install);
}
let mail;
function mailBundle() {
  return (mail ??= bundle(
    JSON.parse(
      readFileSync(new URL("../mail-lock.json", import.meta.url), "utf8"),
    ),
  ));
}
// Explicit local setup is the only place that can install the optional mail SDK.
export async function ensureMail(install) {
  await ensure(mailBundle(), install);
}
export async function loadMail() {
  const b = mailBundle(),
    root = b.cache();
  if (!installed(root, b)) throw Error("Verify Dot mail in local settings.");
  const require = createRequire(path.join(root, "package.json"));
  return {
    ImapFlow: require("imapflow").ImapFlow,
    nodemailer: require("nodemailer"),
    PostalMime: require("postal-mime"),
  };
}
export async function openSettings(openBrowser = true) {
  const { openControl, isRunning } = await import("../desktop/launch.mjs");
  if (!local && !installed(sdk.cache(), sdk)) {
    if (!(await isRunning())) await ensureRuntime();
  }
  await openControl({ openBrowser }); // Never expose the one-time URL to the model or logs.
  return "已请求在本机浏览器打开 Codex IM 设置。请在本机完成扫码和授权。";
}
