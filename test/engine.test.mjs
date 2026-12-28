import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { Codex, GroupCodex } from "../plugins/codex-im/src/codex.mjs";
import {
  effortName,
  promptText,
} from "../plugins/codex-im/src/permissions.mjs";

const full = "danger-full-access";
const workspace = process.cwd();
const id = "11111111-2222-3333-4444-555555555555";
function fixture() {
  const sent = [],
    runs = [];
  let seq = 0;
  const store = {
    data: {},
    async update(p) {
      Object.assign(this.data, typeof p === "function" ? p(this.data) : p);
    },
  };
  const codex = {
    async models() {
      return [
        { id: "first", efforts: ["low", "high"], isDefault: true },
        { id: "second", efforts: ["low", "medium"] },
      ];
    },
    async run(thread, text, save, signal, options) {
      runs.push({ thread, text, signal, options });
      await save(id);
      return "ok";
    },
  };
  const bridge = (opts = {}) =>
    new Bridge({
      store,
      codex,
      service: {
        owner: "owner",
        async send(text) {
          sent.push(text);
        },
      },
      ...opts,
    });
  async function send(b, text, other = {}) {
    await b.accept({ sender: "owner", id: String(++seq), text, ...other });
    return sent.at(-1);
  }
  return { bridge, sent, send, store, runs, codex };
}

test("DM commands are scoped to the owner and local revision, retaining preferences across /new and restart", async () => {
  const { bridge, sent, send, store, runs } = fixture();
  const opts = {
    permission: "workspace-write",
    prompt: "local secret",
    settingsEpoch: "1",
  };
  const b = bridge(opts);
  await send(b, "/permission read", { sender: "stranger" });
  await send(b, "/prompt foreign", { group: "g" });
  assert.equal(sent.length, 0);
  assert.deepEqual(store.data, {});
  assert.match(await send(b, "/model"), /second/);
  assert.match(await send(b, "/effort"), /high/);
  assert.match(await send(b, "/model unknown"), /没有/);
  await send(b, "/effort high");
  assert.match(await send(b, "/model second"), /不适用/);
  assert.equal(b.options.effort, "");
  assert.match(await send(b, "/effort high"), /不支持/);
  await send(b, "/effort medium");
  await send(b, "/prompt 第一行\n第二行");
  await send(b, "/permission read");
  assert.doesNotMatch(await send(b, "/prompt"), /第一行|第二行/);
  assert.doesNotMatch(await send(b, "/help"), /preset|预设角色/);
  const status = await send(b, "/config");
  assert.match(status, /second.*medium/);
  assert.doesNotMatch(status, /secret|第一行/);
  assert.doesNotMatch(JSON.stringify(store.data), /local secret/);
  await send(b, "first task");
  await b.active;
  assert.equal(store.data.thread, id);
  await send(b, "/new");
  const restarted = bridge(opts);
  await send(restarted, "second task");
  await restarted.active;
  assert.equal(runs.length, 2);
  assert.equal(runs[1].thread, null);
  assert.deepEqual(runs[1].options, {
    model: "second",
    effort: "medium",
    permission: "read-only",
    prompt: "第一行\n第二行",
  });
  assert.equal(
    bridge({ ...opts, settingsEpoch: "2" }).options.prompt,
    "local secret",
  );
  await send(restarted, "/reset");
  assert.equal(restarted.permission, "read-only");
  assert.equal(restarted.options.model, "");
  assert.equal(restarted.options.prompt, "local secret");
  assert.doesNotMatch(await send(restarted, "/prompt"), /local secret/);
  await send(restarted, "/prompt clear");
  assert.equal(bridge(opts).options.prompt, "");
  await send(restarted, "/prompt default");
  assert.equal(bridge(opts).options.prompt, "local secret");
});

test("migration drops obsolete roles but retains a lower mobile permission and a custom identity", async () => {
  const { bridge, store, send } = fixture();
  const opts = { permission: full, prompt: "desktop", settingsEpoch: "1" };
  const previous = {
    permission: full,
    preset: "reviewer",
    model: "",
    effort: "",
    prompt: opts.prompt,
  };
  store.data.overrides = {
    revision: createHash("sha256")
      .update(JSON.stringify(["1", previous]))
      .digest("hex"),
    values: { permission: "read-only", preset: "developer", prompt: "custom" },
  };
  const b = bridge(opts);
  assert.equal(b.permission, "read-only");
  assert.equal(b.options.prompt, "custom");
  assert.ok(!Object.hasOwn(b.options, "preset"));
  await send(b, "/prompt updated");
  assert.equal(bridge(opts).permission, "read-only");
  assert.doesNotMatch(JSON.stringify(store.data), /preset|desktop/);
  assert.equal(
    bridge({ ...opts, settingsEpoch: "2" }).options.prompt,
    "desktop",
  );
});

test("permission changes cannot exceed local scope or re-enable full access implicitly", async () => {
  const { bridge, send, store } = fixture();
  const read = bridge();
  assert.match(await send(read, "/permission full confirm"), /上限/);
  assert.equal(read.permission, "read-only");
  const b = bridge({ permission: full });
  await send(b, "/permission write");
  await send(b, "/reset");
  assert.equal(b.permission, "workspace-write");
  assert.match(await send(b, "/permission full confirm"), /60 秒/);
  assert.equal(b.permission, "workspace-write");
  b.confirmUntil = Date.now() - 1000;
  await send(b, "/permission full confirm");
  assert.equal(b.permission, "workspace-write");
  await send(b, "/permission read");
  await send(b, "/permission full");
  assert.equal(b.permission, "read-only");
  await send(b, "/permission full confirm");
  assert.equal(b.permission, full);
  assert.equal(bridge().permission, "read-only");
  await send(read, "/prompt hello");
  store.data.overrides.values.permission = full;
  assert.throws(() => bridge(), /exceeds/);
  const client = new Codex({ workspace });
  await assert.rejects(
    client.run("", "task", () => {}, undefined, { permission: full }),
    /exceeds/,
  );
});

test("identity bounds, catalog outage, busy edits and /stop do not produce phantom replies", async () => {
  const { bridge, send, sent, codex } = fixture();
  assert.throws(() => effortName("low\n"));
  assert.throws(() => promptText("name\x00"));
  assert.throws(() => promptText("\ud800"));
  assert.throws(() => promptText("🧩".repeat(2001)));
  assert.equal(promptText("🧩".repeat(2000)).length, 4000);
  codex.models = async () => {
    throw Error("hidden auth");
  };
  codex.run = async (_id, _text, _save, signal) =>
    new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  const b = bridge();
  assert.match(await send(b, "/model"), /暂时无法/);
  await send(b, "/model custom/alias");
  await send(b, "task");
  assert.match(await send(b, "/model other"), /已有任务/);
  assert.match(await send(b, "/stop"), /中断/);
  await b.active;
  assert.equal(b.busy, false);
  assert.equal(b.options.model, "custom/alias");
  assert.doesNotMatch(sent.join(" "), /hidden auth|未正常结束/);
});

function server(request) {
  const rpc = new EventEmitter();
  rpc.init = async (experimental) => {
    rpc.experimental = experimental;
  };
  rpc.close = () => {
    rpc.closed = true;
  };
  rpc.request = async (method, params) => {
    const value = request(method, params);
    if (method === "turn/start") {
      rpc.emit("event", {
        method: "turn/completed",
        params: {
          threadId: id,
          turn: {
            id: "turn",
            status: "completed",
            items: [{ type: "agentMessage", text: "OK" }],
          },
        },
      });
      return { turn: { id: "turn" } };
    }
    return value;
  };
  return rpc;
}

test("model pagination is cached and sanitized, full access maps to native policies, defaults undo sticky turn overrides", async () => {
  const turns = [];
  let reads = 0;
  const rpc = server((method, p) => {
    switch (method) {
      case "model/list":
        reads++;
        return p.cursor
          ? { data: [{ id: "second", hidden: true }] }
          : {
              data: [
                {
                  id: "display",
                  model: "first",
                  displayName: "First",
                  secret: "hidden",
                  isDefault: true,
                  supportedReasoningEfforts: [
                    { reasoningEffort: "medium" },
                    { reasoningEffort: "invalid" },
                  ],
                  defaultReasoningEffort: "medium",
                },
              ],
              nextCursor: "next",
            };
      case "thread/start":
        assert.equal(p.developerInstructions, undefined);
        assert.equal(p.sandbox, full);
        assert.equal(p.approvalPolicy, "never");
        return { thread: { id } };
      case "thread/read":
        return {
          thread: {
            id,
            cwd: workspace,
            status: { type: "idle" },
            model: "second",
            reasoningEffort: "high",
          },
        };
      case "thread/resume":
        assert.equal(p.developerInstructions, undefined);
        assert.equal(p.sandbox, "read-only");
        assert.equal(p.approvalPolicy, "on-request");
        break;
      case "config/read":
        return { config: { model: "first" } };
      case "turn/start":
        turns.push(p);
        break;
      default:
        assert.fail(method);
    }
  });
  const c = new Codex({ workspace, permission: full }, { factory: () => rpc });
  assert.deepEqual(await c.models(), [
    {
      id: "first",
      displayName: "First",
      efforts: ["medium"],
      defaultEffort: "medium",
      isDefault: true,
    },
  ]);
  await c.run("", "hello", () => {}, undefined, {
    model: "second",
    effort: "high",
    prompt: "Role XYZ",
  });
  assert.equal(turns[0].effort, "high");
  assert.equal(turns[0].model, "second");
  assert.equal(turns[0].approvalPolicy, "never");
  assert.deepEqual(turns[0].sandboxPolicy, { type: "dangerFullAccess" });
  assert.match(turns[0].input[0].text, /Role XYZ/);
  assert.equal(turns[0].input.length, 2);
  assert.equal(turns[0].input[1].text, "hello");
  assert.equal(turns[0].additionalContext, undefined);
  await c.run(id, "again", () => {}, undefined, { permission: "read-only" });
  assert.equal(turns[1].input[0].text, "again");
  assert.equal(turns[1].input.length, 1);
  assert.equal(turns[1].model, "first");
  assert.equal(turns[1].effort, "medium");
  assert.equal(turns[1].sandboxPolicy.type, "readOnly");
  assert.equal(reads, 2);
});

test("group message text stays out of unconfirmed sessions, resume is memory-only and never inherits DM privileges", async () => {
  let attested = false;
  const events = [];
  const rpc = server((method, p) => {
    events.push(method);
    if (method === "thread/unsubscribe") return {};
    if (method === "thread/start") {
      assert.equal(p.ephemeral, true);
      assert.deepEqual(p.dynamicTools, []);
      assert.ok(!JSON.stringify(p).includes("secret identity"));
      return {
        thread: { id, ephemeral: true, environments: [] },
        instructionSources: [],
        sandbox: { type: "readOnly", networkAccess: false },
        isolatedDynamicTools: attested,
      };
    }
    assert.equal(method, "turn/start");
    assert.equal(p.sandboxPolicy.type, "readOnly");
    assert.deepEqual(p.environments, []);
    assert.equal(p.input[0].text, "question");
    assert.equal(p.input.length, 1);
  });
  const c = new GroupCodex(
    { workspace, permission: full, prompt: "secret identity" },
    { factory: () => rpc },
  );
  await assert.rejects(
    c.run(id, "question", () => {}),
    { code: "EISOLATION" },
  );
  assert.deepEqual(events, ["thread/start", "thread/unsubscribe"]);
  assert.equal(rpc.experimental, true);
  attested = true;
  await c.run(id, "question", () => {});
  await c.run(id, "question", () => assert.fail(), undefined, {
    prompt: "secret identity",
  });
  await c.forget(id);
  await c.run(id, "question", () => {});
  assert.deepEqual(events.slice(2), [
    "thread/start",
    "turn/start",
    "turn/start",
    "thread/unsubscribe",
    "thread/start",
    "turn/start",
  ]);
});

test("private app-server discovery reports only tool counts and resumes registered threads after restart", async () => {
  const calls = [];
  const factory = () =>
    server((method, params) => {
      calls.push(method);
      switch (method) {
        case "mcpServerStatus/list":
          assert.equal(params.detail, "toolsAndAuthOnly");
          return {
            data: [
              {
                name: "notes",
                tools: { search: { description: "private" }, save: {} },
              },
              { name: "https://private", tools: { t: {} } },
              { name: "codex-im", tools: { notify: {} } },
              { name: "empty", tools: {} },
            ],
          };
        case "thread/start":
          assert.deepEqual(params.dynamicTools.map((t) => t.name).sort(), [
            "im_schedule",
            "im_send_file",
            "im_status",
          ]);
          return { thread: { id } };
        case "thread/read":
          return { thread: { id, cwd: workspace, status: { type: "idle" } } };
        case "thread/resume":
          return {};
        case "turn/start":
          assert.match(params.additionalContext.im.value, /im_schedule/);
          return {};
        default:
          assert.fail(method);
      }
    });
  const cfg = { workspace, imTools: true };
  const b = new Bridge({
    workspace,
    codex: new Codex(cfg, { factory }),
    service: {
      identity: "qq:test:owner",
      owner: "owner",
      send: async () => {},
    },
    store: {
      data: {},
      async update(p) {
        Object.assign(this.data, typeof p === "function" ? p(this.data) : p);
      },
    },
  });
  try {
    assert.deepEqual(await b.codex.mcpTools(), [{ server: "notes", count: 2 }]);
    await b.accept({ sender: "owner", id: "first", text: "打个招呼" });
    await b.active;
    assert.equal(b.store.data.toolThread, id);
    b.codex.close();
    b.codex = new Codex(
      { ...cfg, toolThread: b.store.data.toolThread },
      { factory },
    );
    await b.accept({ sender: "owner", id: "second", text: "我有哪些提醒？" });
    await b.active;
    assert.deepEqual(calls, [
      "mcpServerStatus/list",
      "thread/start",
      "turn/start",
      "thread/read",
      "thread/resume",
      "turn/start",
    ]);
    await b.accept({ sender: "owner", id: "third", text: "/new" });
    assert.equal(b.store.data.toolThread, null);
    const restricted = new GroupCodex(
      { workspace, groupPermission: "workspace-write" },
      { factory },
    );
    assert.deepEqual(await restricted.mcpTools(), []);
    assert.equal(
      calls.filter((method) => method === "mcpServerStatus/list").length,
      1,
    );
  } finally {
    b.codex.close();
    await b.jobs.close();
  }
});
