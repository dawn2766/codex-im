// Validate a release outside the checkout with a disposable Codex installation.
// This touches the npm registry but never pairs a bot or starts an IM listener.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { mkdtemp, mkdir, realpath, rm, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { version } from "../plugins/codex-im/src/version.mjs";

const zip = await realpath("dist/Codex-IM-Marketplace-" + version + ".zip");
const bin = process.argv[2] || "codex";
const temp = await mkdtemp(path.join(tmpdir(), "codex-im-marketplace-"));
const root = path.join(temp, "local");
const home = path.join(temp, "profile");
const exec = promisify(execFile);
let stop;
try {
  await mkdir(root);
  process.env.CODEX_HOME = path.join(temp, "codex");
  await mkdir(process.env.CODEX_HOME);
  process.env.CODEX_IM_HOME = home;
  delete process.env.CODEX_IM_QQ_SECRET;
  const opts = { windowsHide: true, timeout: 60000 };
  await exec("tar", ["-xf", zip, "-C", root], opts);
  await exec(bin, ["plugin", "marketplace", "add", root], opts);
  const { stdout } = await exec(
    bin,
    ["plugin", "add", "codex-im@codex-im-labs", "--json"],
    opts,
  );
  const { installedPath, version: installed } = JSON.parse(stdout);
  assert.equal(installed, version);
  assert.ok(path.isAbsolute(installedPath));
  const smoke = await exec(
    process.execPath,
    ["scripts/smoke-codex-plugin.mjs", bin, version],
    opts,
  );
  console.log(smoke.stdout.trim());
  const moduleFromCache = (rel) =>
    import(pathToFileURL(path.join(installedPath, rel)).href);
  const runtime = await moduleFromCache("src/runtime.mjs");
  const launch = await moduleFromCache("desktop/launch.mjs");
  stop = launch.stopControl;
  const { handle } = await moduleFromCache("src/mcp.mjs");
  let opened;
  const openSettings = () =>
    runtime.openSettings((url) => {
      opened = url;
    });
  const reply = await handle(
    { id: 1, method: "tools/call", params: { name: "open_settings" } },
    { openSettings },
  );
  assert.ok(!reply.result.isError);
  assert.match(opened, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.ok(reply.result.content[0].text.endsWith(opened));
  const response = await fetch(opened);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Codex IM/);
  const fallback = await runtime.openSettings(() => {
    throw Error("Browser unavailable");
  });
  assert.match(fallback, /手动打开/);
  assert.ok(fallback.endsWith(opened));
  assert.equal(typeof (await runtime.loadBot()).QQBot, "function");
  assert.equal(
    typeof (await runtime.loadConnector()).startQrConnect,
    "function",
  );
  const { qrImage } = await moduleFromCache("desktop/settings.mjs");
  assert.match(qrImage("https://q.qq.com/fixture", "qq"), /^data:image\/svg/);
  await runtime.ensureRuntime(() => assert.fail("SDK cache was not reused"));
  // Import the private bridge without installing a client or using a credential.
  const { startTunnel } = await moduleFromCache("src/tunnel.mjs");
  assert.equal(typeof startTunnel, "function");
  const { EVENT } = await moduleFromCache("src/dot-mcp.mjs");
  assert.equal(EVENT, "message.created");
  assert.ok(
    !(await readdir(home)).some(
      (n) => n.endsWith(".lock") || n.includes(".auth."),
    ),
  );
  console.log(
    "PASS: installed marketplace ZIP, local setup, direct loopback address, cached SDKs, Dot event support and QR rendering.",
  );
} finally {
  await stop?.();
  await rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 200,
  });
}
