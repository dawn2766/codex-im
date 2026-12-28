import test from "node:test";
import assert from "node:assert/strict";
import {
  createStartup,
  loginShortcut,
} from "../plugins/ternpost/desktop/startup.mjs";
function sample({ broken = false, platform = "win32" } = {}) {
  let prefs = {},
    links = [],
    starts = [],
    running = { qq: "running", weixin: "external" },
    scopes = { qq: "owner-a", weixin: "owner-b" };
  const s = createStartup(
    {
      status: async (c) => ({ state: running[c] }),
      start: async (c) => {
        starts.push(c);
      },
    },
    {
      platform,
      edit: async (flag) => {
        if (broken) throw Error("denied");
        links.push(flag);
      },
      scope: async (c) => scopes[c],
      read: async () => prefs,
      write: async (p) => {
        prefs = p;
      },
      clear: async () => {
        prefs = {};
      },
    },
  );
  return { s, links, starts, running, scopes };
}
test("login restore is opt-in with only explicitly managed live channels; turning it off doesn't stop any worker", async () => {
  const { s, links, starts } = sample();
  await s.restore();
  assert.deepEqual(starts, []);
  await s.set({ enabled: true });
  assert.deepEqual(await s.snapshot(), {
    supported: true,
    enabled: true,
    channels: ["qq"],
  });
  await s.restore();
  assert.deepEqual(starts, ["qq"]);
  await s.set({ enabled: false });
  await s.restore();
  assert.deepEqual(starts, ["qq"]);
  assert.deepEqual(links, [true, false]);
});
test("changed account, project or permission footprint cannot resume its channel automatically", async () => {
  const { s, starts, scopes, running } = sample();
  await s.set({ enabled: true });
  scopes.qq = "owner-changed";
  await s.restore();
  assert.deepEqual(starts, []);
  running.qq = "external";
  await assert.rejects(s.set({ enabled: true }));
});
test("failed Windows shortcut install rolls back preferences; other platforms have no startup changes", async () => {
  const { s } = sample({ broken: true });
  await assert.rejects(s.set({ enabled: true }));
  assert.equal((await s.snapshot()).enabled, false);
  const a = sample({ platform: "linux" });
  await assert.rejects(a.s.set({ enabled: true }));
  await a.s.restore();
  assert.deepEqual(a.links, []);
});

test(
  "Windows login entry: create, verify ownership and remove a real Unicode shortcut in an isolated folder",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { mkdtemp, writeFile, stat, rm, mkdir } =
      await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = (await import("node:path")).default;
    const temp = await mkdtemp(path.join(tmpdir(), "ternpost-login-optin-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const startup = path.join(temp, "启动 测试"),
      launcher = path.join(temp, "燕邮 Launch.vbs"),
      shortcut = path.join(startup, "Ternpost Listener.lnk");
    await mkdir(startup);
    await writeFile(launcher, "' inert fixture");
    await loginShortcut(true, launcher, startup);
    assert.ok((await stat(shortcut)).size > 100);
    await loginShortcut(true, launcher, startup);
    await loginShortcut(false, launcher, startup);
    await assert.rejects(stat(shortcut), { code: "ENOENT" });
  },
);
