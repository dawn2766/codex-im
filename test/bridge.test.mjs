import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Codex, RPC } from "../plugins/codex-im/src/codex.mjs";
import { Bridge, makeStore } from "../plugins/codex-im/src/bridge.mjs";
import {
  acquire,
  defaults,
  save,
  config,
  boundedText,
} from "../plugins/codex-im/src/config.mjs";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
const id = "11111111-2222-3333-4444-555555555555",
  fixture = fileURLToPath(
    new URL("../scripts/fixtures/appserver.mjs", import.meta.url),
  );
const client = (workspace = process.cwd(), turnMs = 1500) =>
  new Codex(
    { workspace },
    {
      turnMs,
      factory: () =>
        new RPC(process.execPath, (_bin, _args, opts) =>
          spawn(process.execPath, [fixture], opts),
        ),
    },
  );
const store = () => ({
  data: { seen: [] },
  async update(p) {
    Object.assign(this.data, typeof p === "function" ? p(this.data) : p);
  },
});
test("real stdio handshake, new and resumed thread, only final text even if event comes before turn response", async (t) => {
  const c = client();
  t.after(() => c.close());
  let created;
  assert.equal(
    await c.run("", "early", (x) => {
      created = x;
    }),
    "Final: early",
  );
  assert.equal(created, id);
  assert.equal(await c.run(created, "approval", () => {}), "denied=true");
  await assert.rejects(
    c.run(created, "fail", () => {}),
    /failed/,
  );
});
test("different workspace and invalid thread ID rejected before resume", async (t) => {
  const d = await mkdtemp(path.join(os.tmpdir(), "codex-im-work-")),
    c = client(d);
  t.after(async () => {
    c.close();
    await rm(d, { recursive: true, force: true, maxRetries: 4 });
  });
  await assert.rejects(
    c.run(id, "do not run", () => {}),
    /different workspace/,
  );
  await assert.rejects(
    c.run("bad", "no", () => {}),
    /Invalid local/,
  );
});
test("turn timeout and abrupt disconnect are terminal, not replayed", async (t) => {
  const c = client(process.cwd(), 100);
  t.after(() => c.close());
  await assert.rejects(
    c.run("", "hang", () => {}),
    /timed out/,
  );
  await assert.rejects(
    c.run(id, "disconnect", () => {}),
    /closed|disconnect/,
  );
});
test("owner-only bridge + actual JSONL child + mock QQ HTTP provider delivers once", async (t) => {
  const c = client(),
    s = store(),
    sent = [];
  t.after(() => c.close());
  const service = qqChannel(
    { owner: "o", appId: "app" },
    {
      secret: "test",
      fetcher: async (u, o) => {
        if (u.endsWith("/app/getAppAccessToken"))
          return Response.json({ access_token: "a", expires_in: 900 });
        sent.push(JSON.parse(o.body));
        return Response.json({ id: "a" });
      },
    },
  );
  const b = new Bridge({ service, store: s, codex: c });
  await b.accept({ sender: "foreign", id: "fake", text: "x" });
  assert.equal(s.data.seen.length, 0);
  const m = { sender: "o", id: "mid", text: "early", reply: "mid" };
  await Promise.all([b.accept(m), b.accept(m)]);
  await b.active;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, "Final: early");
  assert.equal(s.data.thread, id);
  assert.deepEqual(s.data.seen, ["mid"]);
});
test("busy gives a response without parallel Codex turns; status, bounds and interrupted receipt", async () => {
  let finish,
    runs = 0;
  const out = [],
    s = store();
  const b = new Bridge({
    store: s,
    service: {
      owner: "o",
      async send(v) {
        out.push(v);
      },
    },
    codex: {
      async run() {
        runs++;
        return new Promise((r) => (finish = r));
      },
    },
  });
  const m = (id, text) => ({ sender: "o", id, text });
  await b.accept(m("1", "first"));
  await b.accept(m("2", "while busy"));
  await b.accept(m("3", "/status"));
  assert.equal(runs, 1);
  assert.match(out.at(-1), /执行中.*\n.*\n\/stop/);
  finish("result");
  await b.active;
  await b.accept(m("4", "x".repeat(6001)));
  assert.equal(runs, 1);
  const interrupted = new Bridge({
    store: s,
    service: {
      owner: "o",
      async send() {
        throw Error();
      },
    },
    codex: {
      run() {
        throw Error("never replay");
      },
    },
  });
  await interrupted.accept(m("1", "first"));
  assert.equal(interrupted.active, null);
});
test("private status stays brief and config does not reveal identity text or thread IDs", async () => {
  const replies = [];
  const bridge = new Bridge({
    store: store(),
    service: { owner: "owner", send: async (text) => replies.push(text) },
    configuredThread: "private-thread",
    permission: "workspace-write",
    model: "fixture-model",
    effort: "high",
    prompt: "private-prompt",
  });
  const command = async (text) => {
    await bridge.accept({ sender: "owner", id: text, text });
    return replies.at(-1);
  };
  const status = await command("/status");
  assert.match(status, /^Codex IM: .*就绪/);
  assert.doesNotMatch(status, /fixture-model/);
  const config = await command("/config");
  assert.match(config, /已固定/);
  assert.match(config, /fixture-model.*high/);
  assert.match(config, /工作区可写/);
  assert.match(config, /身份提示词 已设置/);
  const help = await command("/help");
  assert.match(help, /\/engine dot/);
  assert.match(help, /\/more 继续阅读长回复/);
  assert.match(await command("/prompt"), /\/prompt clear/);
  assert.match(await command("/new"), /固定对话/);
  assert.match(await command("/file test.pdf"), /无法发送文件/);
  assert.doesNotMatch(replies.join(" "), /private-prompt|private-thread/);
});

test("local state initialization, serial updates, restart identity partition and per-channel lock", async (t) => {
  const previous = process.env.CODEX_IM_HOME;
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "codex-im-test-"));
  process.env.CODEX_IM_HOME = tempHome;
  t.after(async () => {
    if (previous == null) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = previous;
    await rm(tempHome, { recursive: true, force: true, maxRetries: 4 });
  });
  await save("config.json", defaults, true);
  assert.deepEqual(await config(), defaults);
  await assert.rejects(save("config.json", {}, true), { code: "EEXIST" });
  const unlock = await acquire("qq");
  await assert.rejects(acquire("qq"), /already running/);
  await unlock();
  const s = await makeStore("qq", "identity");
  await Promise.all([s.update({ thread: id }), s.update({ seen: ["m1"] })]);
  const route = { engine: "codex", epoch: "current" };
  await s.update({ route });
  const saved = s.data;
  await s.update({ route: { ...route } });
  assert.equal(s.data, saved);
  // A queued reset may look redundant until the preceding update commits.
  await Promise.all([s.update({ route: null }), s.update({ route })]);
  assert.deepEqual((await makeStore("qq", "identity")).data.route, route);
  assert.deepEqual((await makeStore("qq", "identity")).data.seen, ["m1"]);
  assert.equal((await makeStore("qq", "other")).data.thread, undefined);
});
test("MCP declares six tools, denies arbitrary destinations and does not acknowledge failures", async () => {
  const req = (method, params) => ({ id: 1, method, params }),
    api = {
      status: async () => ({ ready: false }),
      notify: async () => {
        throw Error("secret value");
      },
    };
  assert.equal(
    (await handle(req("initialize", { protocolVersion: "2025-03-26" }))).result
      .protocolVersion,
    "2025-03-26",
  );
  assert.deepEqual(
    await handle(req("tools/list")).then((x) =>
      x.result.tools.map((t) => t.name),
    ),
    [
      "status",
      "notify",
      "notify_file",
      "notify_group",
      "ask_owner",
      "open_settings",
    ],
  );
  assert.ok(
    (
      await handle(
        req("tools/call", {
          name: "notify",
          arguments: { channel: "qq", text: "hey", recipient: "stranger" },
        }),
        api,
      )
    ).error,
  );
  const r = await handle(
    req("tools/call", {
      name: "notify",
      arguments: { channel: "qq", text: "hey" },
    }),
    api,
  );
  assert.ok(r.result.isError);
  assert.ok(!JSON.stringify(r).includes("secret value"));
  assert.throws(() => boundedText("🚀".repeat(1801)));
});
