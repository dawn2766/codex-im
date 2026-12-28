import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  realpath,
  rm,
  writeFile,
  readFile,
  symlink,
  link,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  groupFile,
  groupFolder,
} from "../plugins/codex-im/src/group-files.mjs";
const write = (path, text = "群协作") => ({ action: "write", path, text });
const read = (path) => ({ action: "read", path });

async function fixture(t) {
  const workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "codex-im-group-test-")),
  );
  t.after(() => rm(workspace, { recursive: true, force: true }));
  return {
    workspace,
    qq: { appId: "test", owner: "fixture", groupPermission: "workspace-write" },
  };
}

test("members share UTF-8 files only in their own group and binding", async (t) => {
  const cfg = await fixture(t);
  const list = { action: "list" };
  const name = "资料/计划.md";
  assert.deepEqual(await groupFile(cfg, "first", list), []);
  await groupFile(cfg, "first", write(name));
  assert.deepEqual(await groupFile(cfg, "first", list), ["资料/"]);
  assert.equal(await groupFile(cfg, "first", read(name)), "群协作");
  await groupFile(cfg, "first", write(name, "已修改"));
  await assert.rejects(groupFile(cfg, "second", read(name)));
  cfg.qq.groupPermission = "read-only";
  assert.equal(await groupFile(cfg, "first", read(name)), "已修改");
  await assert.rejects(groupFile(cfg, "first", write(name)));
  assert.equal(await groupFile(cfg, "first", read(name)), "已修改");
  cfg.qq.owner = "replacement";
  assert.deepEqual(await groupFile(cfg, "first", list), []);
});

test("1 MiB shared text pages preserve UTF-8 boundaries and reject invalid cursors", async (t) => {
  const cfg = await fixture(t);
  const name = "大型数据.md";
  const text = ("树".repeat(21845) + "🌏").repeat(15);
  const data = text.padEnd(text.length + 1024 ** 2 - Buffer.byteLength(text), "a");
  const access = (args) => groupFile(cfg, "first", args);
  await access(write(name, data));
  let rebuilt = "", offset = 0;
  for (;;) {
    const page = await access({ ...read(name), offset });
    if (typeof page === "string") {
      rebuilt += page;
      break;
    }
    assert.ok(Buffer.byteLength(page.text) <= 32 * 1024);
    assert.equal(page.nextOffset, offset + Buffer.byteLength(page.text));
    rebuilt += page.text;
    offset = page.nextOffset;
  }
  assert.equal(rebuilt, data);
  for (const offset of [-1, 1, 0.7, 1024 ** 2 + 1, "1"])
    await assert.rejects(access({ ...read(name), offset }));
  await assert.rejects(access({ ...write(name), offset: 5 }));
});

test("group text tool refuses links, invalid names, oversized and cancelled writes", async (t) => {
  const cfg = await fixture(t);
  const source = path.join(cfg.workspace, "private.txt");
  await writeFile(source, "private");
  const access = (args, signal) => groupFile(cfg, "first", args, signal);
  for (const name of [
    "",
    "../private.txt",
    "x/../../file",
    "auth.json",
    "AGENTS.md",
    "a/.git/config",
    "/foo",
    "a\\x",
    "NUL",
    "x:stream",
    "C:/x",
    "file.",
  ]) {
    await assert.rejects(access(write(name)));
    await assert.rejects(access(read(name)));
  }
  await assert.rejects(access(write("cancelled"), AbortSignal.abort()));
  await assert.rejects(access(write("big.txt", "x".repeat(1024 * 1024 + 1))));
  await assert.rejects(access(write("invalid.txt", "a\0b")));
  await assert.rejects(access(write("invalid.txt", "\ud800")));
  await access(write("test.md"));
  const root = path.join(cfg.workspace, groupFolder(cfg.qq, "first"));
  for (const byte of [0, 255]) {
    const bad = Buffer.alloc(80 * 1024, 65);
    bad[bad.length - 1] = byte;
    await writeFile(path.join(root, "bad.txt"), bad);
    await assert.rejects(access(read("bad.txt")));
  }
  await link(source, path.join(root, "linked.txt"));
  await symlink(
    cfg.workspace,
    path.join(root, "jump"),
    process.platform === "win32" ? "junction" : "dir",
  );
  for (const name of ["linked.txt", "jump/private.txt"]) {
    await assert.rejects(access(read(name)));
    await assert.rejects(access(write(name)));
  }
  assert.equal(await readFile(source, "utf8"), "private");
});
