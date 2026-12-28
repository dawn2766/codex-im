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
  fileLimitMiB,
  FileSelectionError,
} from "../plugins/codex-im/src/files.mjs";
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
  await writeFile(path.join(base, "outside.txt"), "not allowed");
  return {
    root,
    base,
    cfg: {
      filesEnabled: true,
      workspace: root,
      fileRoot: root,
      fileMaxMiB: 20,
    },
  };
}
test("v0.1 config upgrades without granting file export or changing owner/thread or unknown settings", async (t) => {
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
    qq: { appId: "a", owner: "o", threadId: "old", preset: "reviewer" },
    extra: { x: 1 },
  });
  const c = await config();
  assert.equal(c.filesEnabled, false);
  assert.equal(c.fileMaxMiB, 100);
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
  await assert.rejects(readExport(c, "qq", "report.pdf"), /not enabled/);
});
test("MCP reports the new default for both chats and preserves explicit export limits", async (t) => {
  const { base, root } = await make(t);
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = path.join(base, "state");
  t.after(() =>
    old === undefined
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = old),
  );
  assert.equal((await config()).fileMaxMiB, 200);
  for (const cap of [undefined, 20, 3, 100, 150, 200]) {
    const expected = cap ?? 100;
    await save("config.json", {
      workspace: root,
      filesEnabled: true,
      fileMaxMiB: cap,
    });
    assert.equal((await config()).fileMaxMiB, expected);
    const { result } = await handle({
      id: 1,
      method: "tools/call",
      params: { name: "status", arguments: {} },
    });
    assert.deepEqual(JSON.parse(result.content[0].text).fileLimitMiB, {
      qq: expected,
      weixin: expected,
    });
  }
});
test("preview export checks names and both size limits before allocating a snapshot", async (t) => {
  const { root, cfg } = await make(t);
  cfg.fileMaxMiB = 200;
  const preview = (name) => readExport(cfg, "qq", name, { image: true });
  await assert.rejects(preview("report.pdf"), /PNG or JPEG/);
  const target = path.join(root, "photo.JPEG");
  await writeFile(target, "photo");
  assert.equal((await preview("photo.JPEG")).bytes.toString(), "photo");
  await truncate(target, 20 * 1024 * 1024 + 1);
  await assert.rejects(preview("photo.JPEG"), /20 MiB/);
  cfg.fileMaxMiB = 1;
  await truncate(target, 2 * 1024 * 1024);
  await assert.rejects(preview("photo.JPEG"), /1 MiB/);
});
test("approved relative and absolute export paths return exact original filename and bytes", async (t) => {
  const { root, cfg } = await make(t);
  for (const request of ["report.pdf", path.join(root, "report.pdf")]) {
    const x = await readExport(cfg, "qq", request);
    assert.equal(x.name, "report.pdf");
    assert.deepEqual(x.bytes, fixture);
  }
  const folder = await realpath(root);
  assert.equal(
    (
      await readExport(
        { ...cfg, fileRoot: "", workspace: folder },
        "weixin",
        "report.pdf",
      )
    ).name,
    "report.pdf",
  );
});
test("rejects traversal, outside paths, directories, secret names, hard links and junctions without provider requests", async (t) => {
  const { base, root, cfg } = await make(t);
  await writeFile(path.join(root, ".env"), "synthetic-only");
  await mkdir(path.join(root, ".git"));
  await writeFile(path.join(root, ".git", "config"), "test");
  for (const input of [
    "../outside.txt",
    path.join(base, "outside.txt"),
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
  if (process.platform === "win32")
    await assert.rejects(
      readExport(cfg, "qq", "report.pdf:private"),
      /alternate-stream/,
    );
});
test("limits enforce local consent, zero-length, per-platform cap and invalid config before transfer", async (t) => {
  const { root, cfg } = await make(t);
  assert.equal(fileLimitMiB({ ...cfg, fileMaxMiB: 100 }, "qq"), 100);
  assert.equal(fileLimitMiB({}, "qq"), 200);
  assert.equal(fileLimitMiB({ ...cfg, fileMaxMiB: 100 }, "weixin"), 100);
  await writeFile(path.join(root, "empty"), Buffer.alloc(0));
  await assert.rejects(readExport(cfg, "qq", "empty"), /1 byte/);
  const big = path.join(root, "big.dat");
  await writeFile(big, "x");
  await truncate(big, 1024 * 1024 + 1);
  await assert.rejects(
    readExport({ ...cfg, fileMaxMiB: 1 }, "qq", "big.dat"),
    /1 MiB/,
  );
  await truncate(big, 100 * 1024 * 1024 + 1);
  for (const channel of ["qq", "weixin"])
    await assert.rejects(
      readExport({ ...cfg, fileMaxMiB: 100 }, channel, "big.dat"),
      /100 MiB/,
    );
  await assert.rejects(
    readExport({ ...cfg, fileMaxMiB: 250 }, "weixin", "report.pdf"),
    /fileMaxMiB/,
  );
  await assert.rejects(
    readExport({ ...cfg, fileRoot: os.homedir() }, "qq", "report.pdf"),
    /narrower/,
  );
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
  let res = await handle(
    req({ channel: "weixin", path: "../outside.txt" }),
    api,
  );
  assert.ok(res.result.isError);
  assert.equal(sent, undefined);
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

test("export root itself cannot be a credential directory or aliased private service directory", async (t) => {
  const { root, base, cfg } = await make(t);
  const priv = path.join(root, ".codex");
  await mkdir(priv);
  await writeFile(path.join(priv, "ordinary.txt"), "test");
  await assert.rejects(
    readExport({ ...cfg, fileRoot: priv }, "qq", "ordinary.txt"),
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
    readExport({ ...cfg, fileRoot: alias }, "weixin", "ordinary.txt"),
    /private-state/,
  );
});
test("absolute export through the exact configured directory alias is mapped safely", async (t) => {
  const { base, root, cfg } = await make(t);
  const spelling = path.join(base, "out-alias");
  await symlink(
    root,
    spelling,
    process.platform === "win32" ? "junction" : "dir",
  );
  const d = await readExport(
    { ...cfg, fileRoot: spelling },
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
      { ...cfg, fileRoot: spelling },
      "qq",
      path.join(unrelated, "report.pdf"),
    ),
    /outside/,
  );
});
