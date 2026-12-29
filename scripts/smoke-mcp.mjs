// Exercise installed stdio MCP with a disposable profile and no network calls.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const cli = process.argv[2] || "plugins/codex-im/src/cli.mjs";
const home = await mkdtemp(path.join(tmpdir(), "codex-im-mcp-"));
const env = { ...process.env, CODEX_IM_HOME: home };
delete env.CODEX_IM_QQ_SECRET;
await writeFile(
  path.join(home, "config.json"),
  JSON.stringify({
    qq: { prompt: "PRIVATE_FIXTURE", groupPrompt: "GROUP_FIXTURE" },
  }),
);
const proc = spawn(process.execPath, [cli, "mcp"], {
  env,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});
const data = [];
const timer = setTimeout(() => proc.kill(), 8000);
const lines = createInterface({ input: proc.stdout });
lines.on("line", (l) => data.push(JSON.parse(l)));
const wait = new Promise((resolve, reject) => {
  proc.on("error", reject);
  proc.on("close", resolve);
});
for (const [id, method, params] of [
  [
    1,
    "initialize",
    {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "smoke", version: "1" },
    },
  ],
  [null, "notifications/initialized", {}],
  [2, "tools/list", {}],
  [3, "tools/call", { name: "status", arguments: {} }],
])
  proc.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) +
      "\n",
  );
proc.stdin.end();
try {
  assert.equal(await wait, 0);
  assert.equal(data[0].result.serverInfo.name, "codex-im");
  assert.deepEqual(
    data[1].result.tools.map((x) => x.name),
    [
      "status",
      "notify",
      "notify_file",
      "notify_group",
      "ask_owner",
      "open_settings",
    ],
  );
  const group = data[1].result.tools.find((x) => x.name === "notify_group");
  assert.deepEqual(group.inputSchema.required, ["text"]);
  assert.equal(group.inputSchema.properties.groupOpenid.type, "string");
  assert.equal(group.inputSchema.properties.alias.type, "string");
  assert.ok(!data[2].result.isError);
  const status = JSON.parse(data[2].result.content[0].text);
  assert.deepEqual(status.identityPromptConfigured, {
    qq: true,
    weixin: false,
  });
  assert.deepEqual(status.groupIdentityPromptConfigured, { qq: true });
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_FIXTURE|GROUP_FIXTURE/);
  console.log(
    "MCP initialized, six tools discovered, private status redacted.",
  );
} finally {
  clearTimeout(timer);
  proc.kill();
  await rm(home, { recursive: true, force: true });
}
