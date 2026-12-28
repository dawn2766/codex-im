// Read just Ternpost's installed native plugin and its server tool inventory.
// Does not run a model turn, call send tools, or open a conversation.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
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
    "Ternpost is not an enabled native plugin",
  );
  if (expectedVersion) assert.equal(installed.version, expectedVersion);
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
  const expected = ["notify", "notify_file", "status"];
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
    "Native Codex did not discover the exact three Ternpost tools",
  );
  console.log(
    "Native Codex app-server verified: ternpost@ternpost-labs " +
      installed.version +
      " enabled; " +
      tools.join(", ") +
      ". No model turn or message.",
  );
} finally {
  rpc.close();
  await rm(home, { recursive: true, force: true });
}
