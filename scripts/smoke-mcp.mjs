// See what an installed stdio MCP client sees; only call read-only status.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const cli = process.argv[2] || "plugins/ternpost/src/cli.mjs";
const proc = spawn(process.execPath, [cli, "mcp"], {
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
  assert.equal(data[0].result.serverInfo.name, "ternpost");
  assert.deepEqual(
    data[1].result.tools.map((x) => x.name),
    ["status", "notify", "notify_file", "notify_group", "open_settings"],
  );
  assert.ok(!data[2].result.isError);
  console.log(
    "MCP initialized, all five tools discovered, read-only status:",
    data[2].result.content[0].text,
  );
} finally {
  clearTimeout(timer);
  proc.kill();
}
