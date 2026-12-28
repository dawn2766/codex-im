// Read just the installed Codex IM native plugin and its server tool inventory.
// Does not run a model turn, call send tools, or open a conversation.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { RPC } from "../plugins/ternpost/src/codex.mjs";

const bin = process.argv[2] || "codex";
const expectedVersion = process.argv[3];
const home = await mkdtemp(path.join(tmpdir(), "ternpost-native-smoke-"));
const env = { ...process.env, TERNPOST_HOME: home };
delete env.TERNPOST_QQ_SECRET;
const exec = promisify(execFile);
const rpc = new RPC(bin, (binary, args, opts) =>
  spawn(binary, args, { ...opts, env }),
);
try {
  const { stdout } = await exec(
    bin,
    ["plugin", "list", "-m", "ternpost-labs", "--json"],
    { env, windowsHide: true },
  );
  const installed = JSON.parse(stdout).installed?.find(
    (p) => p.pluginId === "ternpost@ternpost-labs",
  );
  assert.ok(
    installed?.enabled && installed?.installed,
    "Codex IM is not an enabled native plugin",
  );
  if (expectedVersion) assert.equal(installed.version, expectedVersion);
  const source = installed.source.path;
  assert.ok(path.isAbsolute(source), "Missing native plugin path");
  await rpc.init();
  const { stdout: m } = await exec(
    bin,
    ["plugin", "marketplace", "list", "--json"],
    { env, windowsHide: true },
  );
  const loc = JSON.parse(m).marketplaces.find(
    (p) => p.name === "ternpost-labs",
  )?.root;
  assert.ok(loc, "Marketplace not configured");
  const { plugin } = await rpc.request("plugin/read", {
    pluginName: "ternpost",
    marketplacePath: path.join(loc, ".agents", "plugins", "marketplace.json"),
  });
  assert.ok(
    plugin?.mcpServers?.includes("ternpost"),
    "Native plugin does not declare ternpost stdio server",
  );
  assert.equal(plugin.summary.id, "ternpost@ternpost-labs");
  assert.equal(plugin.summary.interface.displayName, "Codex IM");
  assert.equal(plugin.onboardingSkill?.name, "ternpost:codex-im-setup");
  assert.equal(plugin.summary.interface.defaultPrompt?.length, 3);
  assert.equal(plugin.summary.interface.screenshots?.length, 2);
  const manifest = JSON.parse(
    await readFile(path.join(source, ".codex-plugin", "plugin.json"), "utf8"),
  );
  assert.equal(manifest.interface.displayName, "Codex IM");
  assert.equal(manifest.name, "ternpost");
  assert.equal(manifest.version, installed.version);
  assert.equal(manifest.homepage, "https://github.com/dawn2766/codex-im");
  assert.equal(manifest.repository, manifest.homepage);
  const expected = [
    "notify",
    "notify_file",
    "notify_group",
    "open_settings",
    "status",
  ];
  let tools = [];
  // Codex versions may qualify plugin-contributed servers with a namespace.
  for (const name of ["ternpost", "plugin_ternpost_ternpost"]) {
    const result = await rpc.request("mcpServerStatus/list", {
      detail: "toolsAndAuthOnly",
      serverName: name,
    });
    const server = result.data.find((s) => s.name === name);
    if (server) {
      tools = Object.values(server.tools)
        .map((t) => t.name)
        .sort();
      if (tools.length) break;
    }
  }
  assert.deepEqual(
    tools,
    expected,
    "Native Codex did not discover all Codex IM tools",
  );
  console.log(
    "Native Codex app-server verified: Codex IM (ternpost@ternpost-labs) " +
      installed.version +
      " enabled; " +
      tools.join(", ") +
      ". No model turn or message.",
  );
} finally {
  rpc.close();
  await rm(home, { recursive: true, force: true });
}
