import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  link,
  symlink,
  truncate,
  realpath,
  rm,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  readExport,
  FileSelectionError,
} from "../plugins/codex-im/src/files.mjs";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { config, save, readState } from "../plugins/codex-im/src/config.mjs";
import { notifyFile } from "../plugins/codex-im/src/services.mjs";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
const fixture = Buffer.from("%PDF-1.4\noriginal payload\n%%EOF");
async function make(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), "codex-im-export-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, "out");
  await mkdir(root);
  await writeFile(path.join(root, "report.pdf"), fixture);
  await writeFile(path.join(base, "outside.txt"), "shared");
  return {
    root,
    base,
    cfg: { workspace: root },
  };
}
test("upgrades keep the saved DM permission, owner, thread and unknown settings", async (t) => {
  const { base, root } = await make(t);
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = path.join(base, "state");
  t.after(() =>
    old === undefined
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = old),
  );
  await save("config.json", {
    workspace: root,
    qq: {
      appId: "a",
      owner: "o",
      threadId: "old",
      preset: "reviewer",
      permission: "read-only",
    },
    extra: { x: 1 },
  });
  const c = await config();
  assert.ok(!("filesEnabled" in c));
  assert.equal(c.weixin.permission, "danger-full-access");
  assert.equal(c.qq.permission, "read-only");
  assert.equal(c.weixin.prompt, "");
  assert.ok(!("preset" in c.qq));
  await save("qq.state.json", {
    identity: "owner",
    presetBase: "assistant",
    preset: "developer",
    overrides: { values: { preset: "reviewer", prompt: "custom" } },
  });
  assert.deepEqual(await readState("qq", "owner"), {
    identity: "owner",
    overrides: { values: { prompt: "custom" } },
  });
  assert.equal(c.qq.owner, "o");
  assert.equal(c.qq.threadId, "old");
  assert.deepEqual(c.extra, { x: 1 });
  assert.deepEqual((await readExport(c, "qq", "report.pdf")).bytes, fixture);
});
test("MCP and file selection ignore retired export options on both channels", async (t) => {
  const { base, root } = await make(t);
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = path.join(base, "state");
  t.after(() =>
    old === undefined
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = old),
  );
  await save("config.json", {
    workspace: root,
    filesEnabled: false,
    fileMaxMiB: 1,
    fileRoot: path.join(base, "removed"),
  });
  const { result } = await handle({
    id: 1,
    method: "tools/call",
    params: { name: "status", arguments: {} },
  });
  const status = JSON.parse(result.content[0].text);
  assert.ok(!("nativeFilesEnabled" in status));
  assert.deepEqual(status.fileLimitMiB, { qq: 200, weixin: 200 });
  const cfg = await config();
  const target = path.join(base, "outside.txt");
  await truncate(target, 1024 * 1024 + 1);
  for (const channel of ["weixin", "qq"]) {
    const selected = await readExport(cfg, channel, target);
    assert.equal(selected.bytes.length, 1024 * 1024 + 1);
    assert.deepEqual(
      (await readExport(cfg, channel, "report.pdf")).bytes,
      fixture,
    );
  }
});
test("preview export checks names and size before allocating a snapshot", async (t) => {
  const { root, cfg } = await make(t);
  const preview = (name) => readExport(cfg, "qq", name, { image: true });
  await assert.rejects(preview("report.pdf"), /PNG or JPEG/);
  const target = path.join(root, "photo.JPEG");
  await writeFile(target, "photo");
  assert.equal((await preview("photo.JPEG")).bytes.toString(), "photo");
  await truncate(target, 20 * 1024 * 1024 + 1);
  await assert.rejects(preview("photo.JPEG"), /20 MiB/);
});
test("relative and absolute local paths return exact original filename and bytes", async (t) => {
  const { root, cfg } = await make(t);
  for (const request of ["report.pdf", path.join(root, "report.pdf")]) {
    const x = await readExport(cfg, "qq", request);
    assert.equal(x.name, "report.pdf");
    assert.deepEqual(x.bytes, fixture);
  }
  const workspace = await realpath(root);
  assert.equal(
    (await readExport({ workspace }, "weixin", "report.pdf")).name,
    "report.pdf",
  );
});
test("outside paths work with either channel, and absolute paths need no workspace", async (t) => {
  const { cfg, base } = await make(t);
  const outside = path.join(base, "资料 1.txt");
  await writeFile(outside, "shared");
  for (const channel of ["weixin", "qq"]) {
    for (const workspace of ["", cfg.workspace, path.join(base, "missing")])
      assert.equal(
        (await readExport({ workspace }, channel, outside)).bytes.toString(),
        "shared",
      );
    assert.equal(
      (await readExport(cfg, channel, "../outside.txt")).bytes.toString(),
      "shared",
    );
    await assert.rejects(
      readExport({ workspace: "" }, channel, "report.pdf"),
      /absolute/,
    );
  }
});
test("owner DMs accept quoted absolute paths outside the workspace and send only to the original chat", async (t) => {
  const { cfg, base } = await make(t);
  const target = path.join(base, "月度 报告.pdf");
  await writeFile(target, fixture);
  for (const channel of ["qq", "weixin"]) {
    const sent = [];
    const bridge = new Bridge({
      service: {
        owner: "me",
        identity: channel + ":fixture:me",
        send: async () => {},
        sendFile: async (file, reply) => sent.push({ ...file, reply }),
      },
      store: {
        data: {},
        async update(patch) {
          Object.assign(this.data, patch(this.data));
        },
      },
      prepareFile: (path, options) => readExport(cfg, channel, path, options),
    });
    const message = {
      sender: "me",
      text: '/file "' + target + '"',
      reply: "source",
    };
    for (const [index, extra] of [
      { sender: "another" },
      { group: "team" },
      { forwarded: true },
      { quote: "quote" },
    ].entries())
      await bridge.accept({ ...message, id: String(index), ...extra });
    await bridge.accept({ ...message, id: "request" });
    await bridge.active;
    assert.deepEqual(sent, [
      { name: "月度 报告.pdf", bytes: fixture, reply: "source" },
    ]);
  }
});
test("rejects directories, secret names, hard links and junctions without provider requests", async (t) => {
  const { base, root, cfg } = await make(t);
  await writeFile(path.join(root, ".env"), "synthetic-only");
  await mkdir(path.join(root, ".git"));
  await writeFile(path.join(root, ".git", "config"), "test");
  for (const input of [
    path.join(root, ".env"),
    ".",
    ".env",
    ".git/config",
    null,
  ])
    await assert.rejects(readExport(cfg, "weixin", input), FileSelectionError);
  await link(path.join(root, "report.pdf"), path.join(root, "linked.pdf"));
  await assert.rejects(readExport(cfg, "qq", "linked.pdf"), /hard link/);
  const j = path.join(root, "junction");
  await symlink(base, j, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(
    readExport(cfg, "weixin", "junction/outside.txt"),
    /outside|link/,
  );
  if (process.platform === "win32") {
    await assert.rejects(
      readExport(cfg, "qq", "D:report.pdf"),
      /without a drive letter/,
    );
    await assert.rejects(
      readExport(cfg, "qq", "report.pdf:private"),
      /alternate-stream/,
    );
  }
});
test("empty and oversized files fail before transfer on either channel", async (t) => {
  const { root, cfg } = await make(t);
  await writeFile(path.join(root, "empty"), Buffer.alloc(0));
  await assert.rejects(readExport(cfg, "qq", "empty"), /1 byte/);
  const big = path.join(root, "big.dat");
  await writeFile(big, "x");
  await truncate(big, 200 * 1024 * 1024 + 1);
  for (const channel of ["qq", "weixin"])
    await assert.rejects(readExport(cfg, channel, "big.dat"), /200 MiB/);
});
test("native MCP and direct notification integrate guarded file snapshot with fixed identity and WeChat context", async (t) => {
  const { root, cfg, base } = await make(t);
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = path.join(base, "state");
  t.after(() =>
    old === undefined
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = old),
  );
  await save("weixin.state.json", { identity: "bound-one", reply: "ctx" });
  let sent;
  const serviceFactory = async (name) => ({
    identity: "bound-one",
    owner: "owner",
    async sendFile(d, context) {
      sent = { name, d, context };
    },
  });
  const api = {
    notifyFile: (name, request) =>
      notifyFile(name, request, { cfg, serviceFactory }),
  };
  const req = (a) => ({
    id: 42,
    method: "tools/call",
    params: { name: "notify_file", arguments: a },
  });
  assert.ok(
    (
      await handle(
        req({ channel: "weixin", path: "report.pdf", recipient: "foreign" }),
        api,
      )
    ).error,
  );
  assert.equal(sent, undefined);
  let res = await handle(
    req({ channel: "weixin", path: path.join(base, "outside.txt") }),
    api,
  );
  assert.ok(!res.result.isError);
  assert.equal(sent.d.bytes.toString(), "shared");
  res = await handle(req({ channel: "weixin", path: "report.pdf" }), api);
  assert.ok(!res.result.isError);
  assert.equal(sent.name, "weixin");
  assert.equal(sent.context, "ctx");
  assert.deepEqual(sent.d.bytes, fixture);
  await assert.rejects(
    notifyFile("qq", "report.pdf", {
      cfg,
      serviceFactory: async () => ({
        identity: "owner",
        sendFile: async () => {
          throw Error("undelivered");
        },
      }),
    }),
    /undelivered/,
  );
});

test("absolute paths cannot reach credentials or aliased private service directories", async (t) => {
  const { root, base, cfg } = await make(t);
  const priv = path.join(root, ".codex");
  await mkdir(priv);
  await writeFile(path.join(priv, "ordinary.txt"), "test");
  await assert.rejects(
    readExport(cfg, "qq", path.join(priv, "ordinary.txt")),
    /credential/,
  );
  const state = path.join(base, "state");
  await mkdir(state);
  await writeFile(path.join(state, "ordinary.txt"), "test");
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = state;
  t.after(() =>
    old === undefined
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = old),
  );
  const alias = path.join(root, "stateAlias");
  await symlink(
    state,
    alias,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(
    readExport(cfg, "weixin", path.join(alias, "ordinary.txt")),
    /private state/,
  );
});
test("the configured workspace alias works and other junctions stay blocked", async (t) => {
  const { base, root } = await make(t);
  const spelling = path.join(base, "out-alias");
  await symlink(
    root,
    spelling,
    process.platform === "win32" ? "junction" : "dir",
  );
  const d = await readExport(
    { workspace: spelling },
    "qq",
    path.join(spelling, "report.pdf"),
  );
  assert.deepEqual(d.bytes, fixture);
  const unrelated = path.join(base, "other-alias");
  await symlink(
    root,
    unrelated,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(
    readExport(
      { workspace: spelling },
      "qq",
      path.join(unrelated, "report.pdf"),
    ),
    /link/,
  );
});
