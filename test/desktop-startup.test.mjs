import test from "node:test";
import assert from "node:assert/strict";
import {
  createStartup,
  listenerFootprint,
  loginShortcut,
} from "../plugins/codex-im/desktop/startup.mjs";
function sample({
  broken = false,
  platform = "win32",
  watch = async () => {},
  prefs = { version: 1, enabled: true, channels: {} },
} = {}) {
  const links = [],
    starts = [],
    pending = {},
    running = {},
    scopes = { qq: "owner-a", weixin: "owner-b" };
  const supervisor = {
    runningScope: (name) => running[name],
    async start(name, { expected, onReady } = {}) {
      starts.push(name);
      if (expected !== undefined) {
        assert.equal(expected, scopes[name]);
        assert.equal(onReady, undefined);
      }
      const value = scopes[name];
      pending[name] = () => {
        running[name] = value;
        onReady?.(value);
        delete pending[name];
      };
    },
  };
  function open() {
    return createStartup(supervisor, {
      platform,
      watch,
      edit: async (flag) => {
        if (broken === true || broken === (flag ? "install" : "remove"))
          throw Error("denied");
        links.push(flag);
      },
      scope: async (c) => scopes[c],
      read: async () => prefs,
      write: async (p) => {
        prefs = p;
      },
    });
  }
  return {
    s: open(),
    open,
    supervisor,
    links,
    starts,
    pending,
    running,
    scopes,
    saved: () => prefs,
  };
}
test("Codex mode uses the approved list, checks changed scopes and stays separate from sign-in", async () => {
  const watched = [];
  const { s, starts, saved, running, scopes, open } = sample({
    watch: async (on) => watched.push(on),
  });
  await s.set({ mode: "codex" });
  assert.deepEqual(
    watched,
    [],
    "No helper before any listener has been approved",
  );
  Object.assign(running, scopes);
  await s.set({ mode: "codex" });
  assert.deepEqual(watched, [true]);
  assert.deepEqual(saved().channels, scopes);
  scopes.qq = "other-owner";
  await open().restore("login");
  assert.deepEqual(starts, []);
  await open().restore("codex");
  assert.deepEqual(starts, ["weixin"]);
  await s.set({ mode: "login" });
  await open().restore("codex");
  assert.deepEqual(starts, ["weixin"]);
  await open().restore("login");
  assert.deepEqual(starts, ["weixin", "weixin"]);
  assert.deepEqual(watched, [true, false]);
  await s.set({ mode: "manual" });
  assert.equal((await s.snapshot()).enabled, false);
  assert.equal(running.qq, "owner-a");
  await assert.rejects(s.set({ mode: "invalid" }));
});
test("when the desktop helper is unavailable the manual session and old preference survive", async () => {
  const { s, links, saved, running } = sample({
    watch: async () => {
      throw Error("compiler unavailable");
    },
  });
  await s.set({ mode: "manual" });
  running.qq = "owner-a";
  await assert.rejects(s.set({ mode: "codex" }), /compiler unavailable/);
  assert.deepEqual(links, [true, false]);
  assert.equal(saved().enabled, false);
  assert.equal(running.qq, "owner-a");
});
test("Windows remembers only manual starts after READY, including a second account", async () => {
  const { s, links, starts, pending, open, saved } = sample();
  assert.deepEqual(await s.snapshot(), {
    supported: true,
    enabled: true,
    channels: [],
  });
  await s.restore();
  assert.deepEqual(starts, []);
  await s.start("qq");
  assert.deepEqual(links, []);
  pending.qq();
  await s.idle();
  assert.deepEqual((await s.snapshot()).channels, ["qq"]);
  await s.start("weixin");
  assert.deepEqual(saved().channels, { qq: "owner-a" });
  pending.weixin();
  await s.idle();
  assert.deepEqual((await open().snapshot()).channels, ["qq", "weixin"]);
  assert.deepEqual(links, [true, true]);
  starts.length = 0;
  const login = open();
  await login.restore();
  assert.deepEqual(starts, ["qq", "weixin"]);
  pending.qq();
  pending.weixin();
  await login.idle();
  assert.deepEqual(links, [true, true], "login cannot rewrite the list");
});
test("overlapping READY callbacks preserve both entries, and disabling persists across managers and late READY", async () => {
  const { s, links, starts, running, pending, open } = sample();
  await Promise.all([s.start("weixin"), s.start("qq")]);
  pending.weixin();
  pending.qq();
  await s.idle();
  assert.deepEqual((await s.snapshot()).channels, ["qq", "weixin"]);
  await s.start("qq");
  await s.set({ enabled: false });
  pending.qq();
  await s.idle();
  assert.deepEqual(running, { qq: "owner-a", weixin: "owner-b" });
  const next = open();
  starts.length = 0;
  await next.restore();
  assert.deepEqual(starts, []);
  await next.start("qq");
  pending.qq();
  await next.idle();
  assert.deepEqual(starts, ["qq"]);
  assert.deepEqual(await next.snapshot(), {
    supported: true,
    enabled: false,
    channels: [],
  });
  assert.deepEqual(links, [true, true, false]);
  delete running.weixin;
  await next.set({ enabled: true });
  assert.deepEqual((await open().snapshot()).channels, ["qq"]);
});
test("the user can turn sign-in off and back on before starting any channel", async () => {
  const { s, links, open } = sample();
  await s.set({ enabled: false });
  assert.equal((await open().snapshot()).enabled, false);
  await open().set({ enabled: true });
  assert.equal((await s.snapshot()).enabled, true);
  assert.deepEqual(links, []);
});
test("legacy sign-in lists resume only matching scopes, and a manual start can confirm a changed binding", async () => {
  const { s, starts, scopes, pending, supervisor, saved } = sample({
    prefs: { version: 1, channels: { qq: "owner-a" } },
  });
  await s.restore();
  assert.deepEqual(starts, ["qq"]);
  starts.length = 0;
  scopes.qq = "owner-changed";
  assert.deepEqual(await s.snapshot(), {
    supported: true,
    enabled: true,
    channels: [],
    stale: true,
  });
  await s.restore();
  assert.deepEqual(starts, []);
  await supervisor.start("qq"); // settings restart, not a click on Start
  pending.qq();
  await s.idle();
  assert.equal(saved().channels.qq, "owner-a");
  await s.start("qq");
  pending.qq();
  await s.idle();
  assert.equal(saved().channels.qq, "owner-changed");
  assert.deepEqual((await s.snapshot()).channels, ["qq"]);
});
test("neither delayed READY nor an old running process can silently enroll new permissions", async () => {
  const { s, scopes, pending, links } = sample();
  await s.start("qq");
  scopes.qq = "danger-full-access";
  pending.qq();
  await s.idle();
  await s.set({ enabled: true });
  assert.deepEqual((await s.snapshot()).channels, []);
  assert.deepEqual(links, []);
});
test("unreadable or malformed preferences never enroll or restore a listener", async () => {
  for (const prefs of [
    null,
    {},
    { version: 1, enabled: "false", channels: { qq: "owner-a" } },
    { version: 1, enabled: true, mode: "unknown", channels: { qq: "owner-a" } },
  ]) {
    const { s, starts, pending, links } = sample({ prefs });
    await s.restore();
    assert.deepEqual(starts, []);
    await s.start("qq");
    pending.qq();
    await s.idle();
    assert.deepEqual(links, []);
    assert.deepEqual(await s.snapshot(), {
      supported: true,
      enabled: false,
      channels: [],
      error: true,
    });
  }
});
test("a failed shortcut install leaves reception running but rolls back login authorization", async () => {
  const { s, pending, running, saved } = sample({ broken: "install" });
  await s.start("qq");
  pending.qq();
  await s.idle();
  assert.equal(running.qq, "owner-a");
  assert.deepEqual(saved().channels, {});
  assert.equal((await s.snapshot()).error, true);
  await s.set({ enabled: false });
  await assert.rejects(s.set({ enabled: true }));
  assert.equal((await s.snapshot()).enabled, false);
});
test("a failed shortcut removal still revokes sign-in for subsequent managers", async () => {
  const { s, open, pending, starts } = sample({ broken: "remove" });
  await s.start("qq");
  pending.qq();
  await s.idle();
  await assert.rejects(s.set({ enabled: false }));
  await open().restore();
  assert.deepEqual(starts, ["qq"]);
  assert.equal((await open().snapshot()).enabled, false);
});
test("other platforms never enroll listeners or touch login preferences", async () => {
  const a = sample({ platform: "linux" });
  await a.s.start("qq");
  a.pending.qq();
  await assert.rejects(a.s.set({ enabled: true }));
  await a.s.restore();
  assert.deepEqual(a.links, []);
  assert.deepEqual(a.starts, ["qq"]);
  assert.deepEqual(await a.s.snapshot(), {
    supported: false,
    enabled: false,
    channels: [],
  });
});

test("an explicit plugin upgrade only migrates a matching, unedited startup script", async (t) => {
  const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = (await import("node:path")).default;
  const dir = await mkdtemp(path.join(tmpdir(), "codex-im-upgrade-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, "Codex IM Listener.vbs");
  const target = (v, base = dir) =>
    path.join(
      base,
      "plugins",
      "cache",
      "codex-im-labs",
      "codex-im",
      v,
      "desktop",
      "windows",
      "Launch.vbs",
    );
  const old = target("0.9.0"),
    next = target("0.10.0");
  let prepared = 0;
  const upgrade = () => loginShortcut(true, next, dir, async () => prepared++);
  await upgrade();
  await assert.rejects(readFile(script), { code: "ENOENT" });
  await loginShortcut(true, old, dir);
  const previous = await readFile(script);
  await assert.rejects(
    loginShortcut(true, next, dir, async () => {
      throw Error("SDK unavailable");
    }),
    /SDK unavailable/,
  );
  assert.deepEqual(await readFile(script), previous);
  await assert.rejects(
    loginShortcut(true, target("0.11.0", dir + "-other"), dir),
  );
  await writeFile(
    script,
    Buffer.concat([previous, Buffer.from("' edits", "utf16le")]),
  );
  await assert.rejects(upgrade());
  assert.equal(prepared, 0);
  await writeFile(script, previous);
  assert.equal(await upgrade(), true);
  await upgrade();
  assert.equal(prepared, 1);
  assert.ok((await readFile(script, "utf16le")).includes(next));
  await assert.rejects(loginShortcut(true, old, dir));
  await loginShortcut(false, next, dir);
});

test("0.16 startup fingerprints survive upgrades and QQ alias edits but pin permissions and credentials", async (t) => {
  const { createHash } = await import("node:crypto");
  const { mkdtemp, stat, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = (await import("node:path")).default;
  const dir = await mkdtemp(path.join(tmpdir(), "codex-im-scope-"));
  const old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = old;
    await rm(dir, { recursive: true, force: true });
  });
  // Keep the 0.16 profile and key order independent of current defaults.
  const qq = {
    appId: "bot",
    owner: "fixture",
    groupReplies: true,
    groupPermission: "workspace-write",
    groups: [],
    threadId: "",
    engine: "codex",
    permission: "read-only",
    model: "",
    effort: "",
    prompt: "",
  };
  const settings = { workspace: dir, qq };
  const save = () =>
    writeFile(path.join(dir, "config.json"), JSON.stringify(settings));
  const auth = path.join(dir, "qq.auth.json");
  await save();
  assert.equal(await listenerFootprint("qq"), null);
  await writeFile(auth, "not a usable credential");
  const { size, mtimeMs } = await stat(auth);
  const legacy = (enabled, root, limit) =>
    createHash("sha256")
      .update(
        JSON.stringify([size, mtimeMs, dir, "", enabled, root, limit, 60, qq]),
      )
      .digest("hex");
  assert.equal(await listenerFootprint("qq"), legacy(false, "", 100));
  settings.filesEnabled = true;
  settings.fileRoot = path.join(dir, "reports");
  settings.fileMaxMiB = 32;
  await save();
  const first = await listenerFootprint("qq");
  assert.equal(first, legacy(true, settings.fileRoot, 32));
  const { model, effort, prompt, ...prefix } = qq;
  const oldGrant = { ...prefix, allowApprovals: true, model, effort, prompt };
  const enrolled = createHash("sha256")
    .update(
      JSON.stringify([
        size,
        mtimeMs,
        dir,
        "",
        true,
        settings.fileRoot,
        32,
        60,
        oldGrant,
      ]),
    )
    .digest("hex");
  const starts = [];
  const startup = createStartup(
    {
      start: async (channel, { expected }) => starts.push([channel, expected]),
    },
    {
      platform: "win32",
      read: async () => ({ version: 1, channels: { qq: enrolled } }),
    },
  );
  assert.deepEqual((await startup.snapshot()).channels, ["qq"]);
  await startup.restore();
  assert.deepEqual(starts, [["qq", first]]);
  settings.qq.groups = [{ id: "g", alias: "release" }];
  await save();
  assert.equal(await listenerFootprint("qq"), first);
  settings.qq.permission = "danger-full-access";
  await save();
  const second = await listenerFootprint("qq");
  assert.notEqual(second, first);
  assert.deepEqual((await startup.snapshot()).channels, []);
  await startup.restore();
  assert.equal(starts.length, 1);
  await writeFile(auth, "replacement");
  assert.notEqual(await listenerFootprint("qq"), second);
});

test(
  "Windows login entry: create, verify ownership and remove a real Unicode Windows Script Host login entry in an isolated folder",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { mkdtemp, writeFile, stat, rm, mkdir } =
      await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = (await import("node:path")).default;
    const temp = await mkdtemp(path.join(tmpdir(), "codex-im-login-optin-"));
    t.after(() =>
      rm(temp, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 125,
      }),
    );
    const startup = path.join(temp, "启动 测试"),
      launcher = path.join(temp, "私聊 Launch.vbs"),
      shortcut = path.join(startup, "Codex IM Listener.vbs");
    await mkdir(startup);
    const receipt = path.join(temp, "login-receipt.txt");
    const command =
      'If WScript.Arguments(0) = "--login" Then CreateObject("Scripting.FileSystemObject").CreateTextFile("' +
      receipt +
      '", True).Close';
    await writeFile(
      launcher,
      Buffer.from("\ufeff" + command + "\r\n", "utf16le"),
    );
    await loginShortcut(true, launcher, startup);
    assert.ok((await stat(shortcut)).size > 100);
    await loginShortcut(true, launcher, startup);
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { setTimeout: wait } = await import("node:timers/promises");
    await promisify(execFile)(
      path.join(process.env.SystemRoot, "System32", "wscript.exe"),
      ["//B", shortcut],
      { windowsHide: true, timeout: 15000 },
    );
    const end = Date.now() + 8000;
    let delivered = false;
    do {
      try {
        await stat(receipt);
        delivered = true;
        break;
      } catch {}
      await wait(75);
    } while (Date.now() < end);
    assert.ok(delivered, "Only the inert temporary launcher received --login");
    await loginShortcut(false, launcher, startup);
    await assert.rejects(stat(shortcut), { code: "ENOENT" });
  },
);
