// Read just the installed Codex IM native plugin and its server tool inventory.
// Does not run a model turn, call send tools, or open a conversation.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { RPC } from "../plugins/codex-im/src/codex.mjs";

const bin = process.argv[2] || "codex";
const expectedVersion = process.argv[3];
const home = await mkdtemp(path.join(tmpdir(), "codex-im-native-smoke-"));
const env = { ...process.env, CODEX_IM_HOME: home };
delete env.CODEX_IM_QQ_SECRET;
const exec = promisify(execFile);
const rpc = new RPC(bin, (binary, args, opts) =>
  spawn(binary, args, { ...opts, env }),
);
try {
  const { stdout } = await exec(
    bin,
    ["plugin", "list", "-m", "codex-im-labs", "--json"],
    { env, windowsHide: true },
  );
  const installed = JSON.parse(stdout).installed?.find(
    (p) => p.pluginId === "codex-im@codex-im-labs",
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
    (p) => p.name === "codex-im-labs",
  )?.root;
  assert.ok(loc, "Marketplace not configured");
  const { plugin } = await rpc.request("plugin/read", {
    pluginName: "codex-im",
    marketplacePath: path.join(loc, ".agents", "plugins", "marketplace.json"),
  });
  assert.ok(
    plugin?.mcpServers?.includes("codex-im"),
    "Native plugin does not declare codex-im stdio server",
  );
  assert.equal(plugin.summary.id, "codex-im@codex-im-labs");
  assert.equal(plugin.summary.interface.displayName, "Codex IM");
  assert.equal(plugin.onboardingSkill?.name, "codex-im:codex-im-setup");
  assert.equal(plugin.summary.interface.defaultPrompt?.length, 3);
  assert.equal(plugin.summary.interface.screenshots?.length, 2);
  const manifest = JSON.parse(
    await readFile(path.join(source, ".codex-plugin", "plugin.json"), "utf8"),
  );
  assert.equal(manifest.interface.displayName, "Codex IM");
  assert.equal(manifest.name, "codex-im");
  assert.equal(manifest.version, installed.version);
  const ui = plugin.summary.interface;
  const installedIcon = path.join(source, manifest.interface.logo);
  assert.equal(ui.logoDark, ui.logo);
  assert.equal(ui.composerIcon, ui.logo);
  assert.match(path.basename(ui.logo), /^codex-im-[a-f0-9]{8}\.png$/);
  assert.deepEqual(await readFile(ui.logo), await readFile(installedIcon));
  assert.equal(plugin.skills.length, 2);
  for (const skill of plugin.skills) {
    assert.equal(skill.interface.iconLarge, ui.logo);
    assert.equal(path.basename(skill.interface.iconSmall), "codex-im.svg");
    assert.deepEqual(
      await readFile(skill.interface.iconSmall),
      await readFile(path.join(source, "assets", "codex-im.svg")),
    );
  }
  assert.equal(manifest.homepage, "https://github.com/dawn2766/codex-im");
  assert.equal(manifest.repository, manifest.homepage);
  const expected = [
    "ask_owner",
    "notify",
    "notify_file",
    "notify_group",
    "open_settings",
    "status",
  ];
  let tools = [];
  // Codex versions may qualify plugin-contributed servers with a namespace.
  for (const name of ["codex-im", "plugin_codex-im_codex-im"]) {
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
    "Native Codex app-server verified: Codex IM (codex-im@codex-im-labs) " +
      installed.version +
      " enabled; " +
      tools.join(", ") +
      ". No model turn or message.",
  );
} finally {
  rpc.close();
  await rm(home, { recursive: true, force: true });
}
