import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Codex, RPC, turnBudget } from "../plugins/codex-im/src/codex.mjs";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import {
  permissionName,
  sandboxFor,
} from "../plugins/codex-im/src/permissions.mjs";
const initialStore = () => ({
  data: { seen: [], thread: "old" },
  async update(p) {
    Object.assign(this.data, typeof p === "function" ? p(this.data) : p);
  },
});
test("native workspace-write policy only has selected root and cannot be enabled by role or arbitrary configuration", async (t) => {
  assert.throws(() => permissionName("danger-full-access", "workspace-write"));
  assert.deepEqual(sandboxFor("read-only", "ignored"), {
    type: "readOnly",
    networkAccess: false,
  });
  const c = new Codex(
    { workspace: process.cwd(), permission: "workspace-write" },
    {
      factory: () =>
        new RPC(process.execPath, (_b, _a, o) =>
          spawn(
            process.execPath,
            [
              fileURLToPath(
                new URL("../scripts/fixtures/appserver.mjs", import.meta.url),
              ),
            ],
            o,
          ),
        ),
    },
  );
  t.after(() => c.close());
  let id;
  const out = await c.run(
    "",
    "review",
    (x) => {
      id = x;
    },
    undefined,
    { prompt: "Review carefully" },
  );
  assert.ok(id);
  assert.match(out, /Review carefully/);
});
test("only the owner can change the private identity prompt, which grants no permissions", async () => {
  const s = initialStore(),
    runs = [],
    out = [];
  const service = {
    owner: "o",
    async send(v) {
      out.push(v);
    },
    async sendFile() {
      throw Error("should not export");
    },
  };
  const b = new Bridge({
    store: s,
    service,
    codex: {
      async run(id, text, save, _signal, options) {
        runs.push({ id, text, options });
        await save("new");
        return "ok";
      },
    },
  });
  const accept = (id, text, sender = "o") => b.accept({ id, text, sender });
  await accept("ext", "/prompt untrusted", "other");
  assert.equal(s.data.overrides, undefined);
  assert.equal(s.data.seen.length, 0);
  await accept("bad", "/preset reviewer");
  assert.match(out.at(-1), /未识别/);
  assert.equal(b.options.prompt, "");
  await accept("1", "/prompt Review carefully");
  assert.equal(b.options.prompt, "Review carefully");
  assert.equal(b.permission, "read-only");
  await accept("2", "/new");
  assert.equal(s.data.thread, null);
  await accept("3", "/permission workspace-write");
  assert.equal(b.permission, "read-only");
  await accept("4", "review this");
  await b.active;
  assert.equal(runs[0].id, null);
  assert.equal(runs[0].options.prompt, "Review carefully");
  const restored = new Bridge({ store: s, service, codex: {} });
  assert.equal(restored.options.prompt, "Review carefully");
  const locallyChanged = new Bridge({
    store: s,
    service,
    codex: {},
    prompt: "New local identity",
  });
  assert.equal(locallyChanged.options.prompt, "New local identity");
  const pinned = new Bridge({
    store: s,
    service,
    codex: {},
    configuredThread: "pinned",
  });
  await pinned.accept({ sender: "o", id: "5", text: "/new" });
  assert.equal(s.data.thread, "new");
  assert.match(out.at(-1), /固定对话/);
});
test("native /file receipt is owner-only and at-most-once, uses exact current reply context, stays single-flight", async () => {
  const s = initialStore(),
    receipts = [];
  let finish,
    opened = 0;
  const b = new Bridge({
    store: s,
    service: {
      owner: "o",
      async send(text) {
        receipts.push(text);
      },
      async sendFile(d, c) {
        receipts.push({ d, c });
        await new Promise((r) => (finish = r));
      },
    },
    codex: {
      run() {
        throw Error("file is a direct authorized request");
      },
    },
    prepareFile: async (p) => {
      opened++;
      assert.equal(p, "report.pdf");
      return { name: p, bytes: Buffer.from("abc") };
    },
  });
  await b.accept({ sender: "stranger", id: "bad", text: "/file report.pdf" });
  assert.equal(opened, 0);
  const m = {
    sender: "o",
    id: "1",
    text: "/file report.pdf",
    reply: "exact-context",
  };
  await Promise.all([b.accept(m), b.accept(m)]);
  await b.accept({ sender: "o", id: "2", text: "/file report.pdf" });
  assert.equal(opened, 1);
  assert.equal(receipts[0].c, "exact-context");
  assert.match(receipts[1], /已有任务/);
  finish();
  await b.active;
  assert.equal(receipts.filter((x) => typeof x === "object").length, 1);
});

test("existing listener fails closed when local scope settings change", async () => {
  const s = initialStore(),
    out = [];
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
        assert.fail("must not run");
      },
    },
    verifyConfig: async () => false,
    prepareFile: async () => assert.fail("must not read"),
  });
  await b.accept({ id: "1", sender: "o", text: "run" });
  await b.accept({ id: "2", sender: "o", text: "/file report.pdf" });
  assert.equal(out.length, 2);
  assert.ok(out.every((x) => x.includes("设置已更改")));
});
test("long tasks have bounded locally configurable turn deadlines", () => {
  assert.equal(turnBudget({}), 60 * 60000);
  assert.equal(turnBudget({ turnTimeoutMinutes: 30 }), 30 * 60000);
  assert.equal(turnBudget({ turnTimeoutMinutes: 90 }), 90 * 60000);
  assert.throws(() => turnBudget({ turnTimeoutMinutes: 181 }), /integer/);
});
