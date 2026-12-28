// Real Codex CLI, disposable profile and two local Responses API gateways.
// The first reads a test environment key, the other uses file-based API login.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Codex, GroupCodex } from "../plugins/codex-im/src/codex.mjs";

const calls = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || !req.url.endsWith("/responses"))
    return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req.setEncoding("utf8")) body += chunk;
  const { model, input } = JSON.parse(body);
  const key = req.url.startsWith("/first/") ? "env-fixture" : "login-fixture";
  const valid = req.headers.authorization === "Bearer " + key;
  calls.push({ url: req.url, model, input: JSON.stringify(input), valid });
  if (!valid)
    return res
      .writeHead(401, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: { message: "PRIVATE_UPSTREAM_ERROR" } }));
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type, fields) =>
    res.write(
      "event: " +
        type +
        "\ndata: " +
        JSON.stringify({ type, ...fields }) +
        "\n\n",
    );
  const id = "resp_" + calls.length;
  const item = {
    id: "msg_" + calls.length,
    type: "message",
    role: "assistant",
    status: "completed",
    phase: "final_answer",
    content: [{ type: "output_text", text: "OK" }],
  };
  send("response.created", { response: { id } });
  send("response.output_item.added", { output_index: 0, item });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", {
    response: { id, status: "completed", output: [item] },
  });
  res.end();
});

const home = await mkdtemp(path.join(tmpdir(), "codex-im-provider-"));
const workspace = path.join(home, "work");
const original = process.cwd();
const cfg = { workspace, codexPath: process.argv[2], imTools: true };
const dm = new Codex(cfg, { turnMs: 15000 });
const group = new GroupCodex(cfg, { turnMs: 15000 });
const login = (key) =>
  writeFile(
    path.join(home, "auth.json"),
    JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: key }),
  );
const configure = (name, route = name) =>
  writeFile(
    path.join(home, "config.toml"),
    [
      'cli_auth_credentials_store="file"',
      'model_provider="' + name + '"',
      'model="' + name + '/custom-alias"',
      "analytics.enabled=false",
      "check_for_update_on_startup=false",
      "[model_providers." + name + "]",
      'name="' + name + '"',
      'base_url="http://127.0.0.1:' +
        server.address().port +
        "/" +
        route +
        '/v1"',
      'wire_api="responses"',
      "request_max_retries=0",
      "stream_max_retries=0",
      name === "first"
        ? 'env_key="TEST_GATEWAY_KEY"'
        : "requires_openai_auth=true",
    ].join("\n"),
  );

try {
  await mkdir(workspace);
  process.chdir(workspace);
  process.env.CODEX_HOME = home;
  delete process.env.OPENAI_API_KEY;
  delete process.env.CODEX_API_KEY;
  process.env.TEST_GATEWAY_KEY = "env-fixture";
  process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1,localhost";
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await configure("first");
  const current = async () => (await dm.models()).find((m) => m.isDefault)?.id;
  assert.equal(await current(), "first/custom-alias");
  let privateId, groupId;
  const bind = (id) => {
    privateId = id;
  };
  const remember = (id) => {
    groupId = id;
  };
  assert.equal(await dm.run(null, "FIRST_PRIVATE", bind), "OK");
  assert.equal(await group.run(null, "FIRST_GROUP", remember), "OK");
  const old = privateId,
    oldGroup = groupId;
  await login("login-fixture");
  await configure("second");
  assert.equal(await current(), "second/custom-alias");
  const pinned = new Codex({ ...cfg, pinnedThread: old });
  const helper = { schedule: assert.fail };
  try {
    await assert.rejects(pinned.run(old, "PINNED", assert.fail), {
      code: "EPROVIDERPIN",
    });
    await assert.rejects(
      pinned.run(old, "查看提醒", assert.fail, undefined, helper),
      { code: "EPROVIDERPIN" },
    );
    assert.equal(calls.length, 2);
  } finally {
    pinned.close();
  }
  assert.equal(
    await dm.run(old, "查看提醒", assert.fail, undefined, helper),
    "OK",
  );
  assert.equal(await dm.run(old, "SECOND_PRIVATE", bind), "OK");
  assert.equal(await group.run(oldGroup, "SECOND_GROUP", remember), "OK");
  assert.notEqual(privateId, old);
  assert.notEqual(groupId, oldGroup);
  assert.deepEqual(
    calls.map(({ url, model, valid }) => [url, model, valid]),
    ["first", "first", "second", "second", "second"].map((name) => [
      "/" + name + "/v1/responses",
      name + "/custom-alias",
      true,
    ]),
  );
  for (const call of calls.slice(2))
    assert.doesNotMatch(call.input, /PINNED|FIRST_PRIVATE|FIRST_GROUP/);

  // A changed endpoint for the same provider reloads the process but keeps
  // the durable conversation. A rejected key must not replay a turn.
  await configure("second", "replacement");
  assert.equal(await dm.run(privateId, "FOLLOW_UP", assert.fail), "OK");
  assert.equal(calls.at(-1).url, "/replacement/v1/responses");
  assert.match(calls.at(-1).input, /SECOND_PRIVATE/);
  await login("invalid-fixture");
  await assert.rejects(dm.run(privateId, "INVALID_KEY", assert.fail), {
    code: "EPROVIDERAUTH",
  });
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1).valid, false);
  await login("login-fixture");
  assert.equal(await dm.run(privateId, "RECOVERED", assert.fail), "OK");
  assert.equal(calls.length, 8);
  assert.equal(calls.at(-1).valid, true);
  console.log(
    "PASS: third-party gateway, API key login, provider and endpoint switches, pinned and group threads, key rotation and 401 recovery.",
  );
} finally {
  dm.close();
  group.close();
  server.close();
  process.chdir(original);
  await rm(home, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 150,
  });
}
