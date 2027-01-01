import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const moduleURL = new URL("../plugins/codex-im/src/uninstall.mjs", import.meta.url);
test("uninstall defaults to a dry-run and refuses destructive flags without confirmation", { concurrency: false }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "codex-im-uninstall-"));
  const data = path.join(home, "custom-profile");
  process.env.CODEX_IM_HOME = data;
  try {
    const { uninstall } = await import(moduleURL.href + "?dry-run=" + Date.now());
    const plan = await uninstall();
    assert.equal(plan.dryRun, true);
    assert.equal(plan.data, path.resolve(data));
    await assert.rejects(uninstall({ purgeData: true }), /--confirm/);
    await assert.rejects(uninstall({ removeCompanion: true }), /--confirm/);
  } finally {
    delete process.env.CODEX_IM_HOME;
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("confirmed purge removes only the selected custom profile", { concurrency: false }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "codex-im-uninstall-"));
  const data = path.join(home, "custom-profile");
  await fs.mkdir(data);
  await fs.writeFile(path.join(data, "sentinel"), "keep scope test");
  process.env.CODEX_IM_HOME = data;
  try {
    const { uninstall } = await import(moduleURL.href + "?purge=" + Date.now());
    const result = await uninstall({
      confirm: true,
      purgeData: true,
      stopManager: async () => {},
      stopCompanion: async () => {},
      removeStartupEntry: async () => {},
      shortcutCleanup: async () => {},
    });
    assert.equal(result.dryRun, false);
    assert.equal(await fs.stat(data).then(() => true, () => false), false);
  } finally {
    delete process.env.CODEX_IM_HOME;
    await fs.rm(home, { recursive: true, force: true });
  }
});
