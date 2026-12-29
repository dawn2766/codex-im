import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, access } from "node:fs/promises";
import { fork, execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import {
  createSupervisor,
  recentEvents,
} from "../plugins/codex-im/desktop/supervisor.mjs";
import { createStartup } from "../plugins/codex-im/desktop/startup.mjs";
import {
  startControl,
  openControl,
  isRunning,
  stopControl,
  restoreLogin,
} from "../plugins/codex-im/desktop/launch.mjs";
import {
  file,
  protect,
  save,
  saveCredential,
} from "../plugins/codex-im/src/config.mjs";
const configModule = new URL(
  "../plugins/codex-im/src/config.mjs",
  import.meta.url,
).href;
const launchFile = fileURLToPath(
  new URL("../plugins/codex-im/desktop/launch.mjs", import.meta.url),
);
const entryVbs = fileURLToPath(
  new URL("../plugins/codex-im/desktop/windows/Launch.vbs", import.meta.url),
);
const exec = promisify(execFile);
async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codex-im-desktop-")),
    old = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = dir;
  return {
    dir,
    async close() {
      if (old === undefined) delete process.env.CODEX_IM_HOME;
      else process.env.CODEX_IM_HOME = old;
      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50,
      });
    },
  };
}
async function waitFor(fn, ms = 10000) {
  const until = Date.now() + ms;
  do {
    if (await fn()) return;
    await delay(25);
  } while (Date.now() < until);
  assert.fail("Expected background state was not reached.");
}
const configured = async () => ({
  workspaceConfigured: true,
  qqConfigured: true,
  weixinPaired: true,
});
async function fixture(dir) {
  const f = path.join(dir, "worker-fixture.mjs");
  await writeFile(
    f,
    [
      "import {acquire} from " + JSON.stringify(configModule) + ";",
      "const [name,id,mode]=process.argv.slice(2);",
      "const unlock=await acquire(name,{managedId:id});",
      "if(mode==='offline')process.exit(17);",
      "process.on('disconnect',async()=>{await unlock();process.exit(0);});",
      "process.on('message',async m=>{if(m?.type==='stop' && mode!=='stall'){await unlock();process.disconnect();process.exit(0);}});",
      "if(mode==='gateway')process.on('message',m=>{if(['ready','retrying'].includes(m.type))process.send({type:m.type});});",
      "else process.send({type:'ready'});",
      "if(mode==='crash')setTimeout(()=>process.exit(17),90);",
      "if(mode==='stall')setInterval(()=>{},10000);",
    ].join("\n"),
  );
  return f;
}
const startMock = (f, mode, children) => (c, id) => {
  const p = fork(f, [c, id, mode], {
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    execArgv: [],
  });
  children.push(p);
  return p;
};
test("managed listener starts once, stays isolated, stops gracefully and does not list secrets in events", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [];
  const m = createSupervisor({
    spawnWorker: startMock(f, "normal", kids),
    check: configured,
  });
  try {
    await Promise.all([m.start("qq"), m.start("qq")]);
    await waitFor(async () => (await m.status("qq")).state === "running");
    assert.equal(kids.length, 1);
    assert.match(
      await readFile(file("qq.lock"), "utf8"),
      /^codex-im-desktop\/1 /,
    );
    assert.equal((await m.status("weixin")).state, "stopped");
    await m.stop("qq");
    assert.equal((await m.status("qq")).state, "stopped");
    assert.ok(kids[0].exitCode !== null);
    await assert.rejects(access(file("qq.lock")));
    await m.close();
    assert.match((await recentEvents()).join("\n"), /qq started/);
    assert.doesNotMatch(
      await readFile(file("desktop-events.log"), "utf8"),
      /codex-im-desktop\/1|\.mjs|http:/,
    );
  } finally {
    await m.close();
    await tmp.close();
  }
});
test("real managed READY persists follow preferences and an opt-out in the isolated home", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [],
    links = [];
  const manager = createSupervisor({
    spawnWorker: startMock(f, "normal", kids),
    check: configured,
  });
  const open = () =>
    createStartup(manager, {
      platform: "win32",
      watch: async () => {},
      edit: async (enabled) => {
        links.push(enabled);
      },
    });
  const startup = open();
  try {
    await save("config.json", { workspace: tmp.dir });
    await save("qq.auth.json", { fixture: "synthetic" });
    assert.equal((await startup.snapshot()).enabled, true);
    assert.equal((await startup.snapshot()).mode, "codex");
    await assert.rejects(access(file("desktop-login.json")));
    await startup.start("qq");
    await waitFor(async () => (await manager.status("qq")).state === "running");
    await startup.idle();
    assert.deepEqual((await open().snapshot()).channels, ["qq"]);
    assert.deepEqual(links, [true]);
    await manager.stop("qq");
    await open().restore();
    assert.equal(kids.length, 1, "Windows sign-in alone cannot resume a Codex-only listener");
    await open().restore("codex");
    await waitFor(async () => (await manager.status("qq")).state === "running");
    await startup.set({ enabled: false });
    assert.equal((await manager.status("qq")).state, "running");
    assert.equal((await open().snapshot()).enabled, false);
    await manager.stop("qq");
    await open().restore();
    assert.equal(kids.length, 2);
    assert.deepEqual(links, [true, false]);
  } finally {
    await manager.close();
    await startup.idle();
    await tmp.close();
  }
});
test("legacy locks are reported, never reclaimed or stopped, and unbound channels never start", async (t) => {
  const tmp = await temp(t),
    m = createSupervisor({
      check: async () => ({ workspaceConfigured: true, qqConfigured: false }),
    });
  try {
    await writeFile(file("qq.lock"), String(process.pid));
    assert.equal((await m.status("qq")).state, "external");
    await assert.rejects(m.start("qq"), /locked outside/);
    await assert.rejects(m.stop("qq"), /locked outside/);
    assert.equal(await readFile(file("qq.lock"), "utf8"), String(process.pid));
    await rm(file("qq.lock"));
    await assert.rejects(m.start("qq"), /Pair this channel/);
  } finally {
    await m.close();
    await tmp.close();
  }
});
test("QQ stays starting until gateway READY and recovers from disconnection in the same worker", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [],
    ready = [];
  const manager = createSupervisor({
    spawnWorker: startMock(f, "gateway", kids),
    check: configured,
    scope: async () => "original",
  });
  try {
    await manager.start("qq", { onReady: (value) => ready.push(value) });
    await waitFor(async () =>
      access(file("qq.lock")).then(
        () => true,
        () => false,
      ),
    );
    assert.equal((await manager.status("qq")).state, "starting");
    assert.deepEqual(ready, []);
    assert.equal(manager.runningScope("qq"), undefined);
    for (const [type, state] of [
      ["ready", "running"],
      ["retrying", "retrying"],
      ["ready", "running"],
    ]) {
      kids[0].send({ type });
      await waitFor(async () => (await manager.status("qq")).state === state);
    }
    assert.equal(kids.length, 1);
    assert.deepEqual(ready, ["original"]);
    assert.equal(manager.runningScope("qq"), "original");
    await manager.stop("qq");
    assert.equal(manager.runningScope("qq"), undefined);
    assert.equal((await manager.status("qq")).state, "stopped");
    await assert.rejects(access(file("qq.lock")));
  } finally {
    await manager.close();
    await tmp.close();
  }
});
test("crashed owned workers release stale locks, retry with a finite budget, then stop", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [],
    ready = [];
  const m = createSupervisor({
    spawnWorker: startMock(f, "crash", kids),
    check: configured,
    scope: async () => "original",
    backoff: [50, 80],
    stableMs: 60000,
  });
  try {
    await m.start("qq", { onReady: (value) => ready.push(value) });
    await waitFor(async () => (await m.status("qq")).state === "error");
    assert.equal(kids.length, 3);
    assert.deepEqual(ready, ["original"], "only manual starts can enroll");
    await assert.rejects(access(file("qq.lock")));
    await m.stop("qq");
    await m.close();
    assert.match((await recentEvents()).join("\n"), /qq retrying/);
  } finally {
    await m.close();
    await tmp.close();
  }
});
test("an offline restart after a healthy session keeps the remaining reconnect budget", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [];
  const manager = createSupervisor({
    spawnWorker(name, id) {
      const mode = ["crash", "offline", "normal"][kids.length];
      return startMock(f, mode, kids)(name, id);
    },
    check: configured,
    scope: async () => "same-binding",
    backoff: [10, 10],
  });
  try {
    await manager.start("qq");
    await waitFor(async () => {
      const { state } = await manager.status("qq");
      return state === "error" || (kids.length === 3 && state === "running");
    });
    assert.equal((await manager.status("qq")).state, "running");
    assert.equal(kids.length, 3);
  } finally {
    await manager.close();
    await tmp.close();
  }
});
test("login and automatic reconnect never launch a replacement under a changed permission scope", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [];
  let fingerprint = "read-only";
  const manager = createSupervisor({
    spawnWorker: startMock(f, "crash", kids),
    check: configured,
    scope: async () => fingerprint,
    backoff: [20],
  });
  try {
    await assert.rejects(
      manager.start("qq", { expected: "stale" }),
      /settings changed/,
    );
    assert.equal(kids.length, 0);
    await manager.start("qq", {
      expected: "read-only",
      onReady: () => {
        fingerprint = "full";
      },
    });
    await waitFor(async () => (await manager.status("qq")).state === "error");
    assert.equal(kids.length, 1);
    await assert.rejects(access(file("qq.lock")));
  } finally {
    await manager.close();
    await tmp.close();
  }
});
test("unresponsive owned worker is stopped without touching unrelated processes", async (t) => {
  const tmp = await temp(t),
    f = await fixture(tmp.dir),
    kids = [];
  const m = createSupervisor({
    spawnWorker: startMock(f, "stall", kids),
    check: configured,
    stopMs: 180,
  });
  try {
    await m.start("weixin");
    await waitFor(async () => (await m.status("weixin")).state === "running");
    await m.stop("weixin");
    assert.equal((await m.status("weixin")).state, "stopped");
    await assert.rejects(access(file("weixin.lock")));
  } finally {
    await m.close();
    await tmp.close();
  }
});
test("singleton IPC returns the same local URL and still authenticates shutdown", async (t) => {
  const tmp = await temp(t);
  const url = "http://127.0.0.1:12345/";
  let manager,
    restored = 0;
  try {
    manager = await startControl({
      url,
      shutdown: () => manager.close(),
      onLogin: () => {
        restored++;
      },
    });
    await assert.rejects(startControl({ url, shutdown: () => {} }));
    assert.equal(await isRunning(), true);
    await restoreLogin();
    assert.equal(restored, 1);
    assert.equal(await openControl({ openBrowser: false }), url);
    assert.equal(await openControl({ openBrowser: false }), url);
    const name = "desktop-control.json";
    const data = await readFile(file(name), "utf8");
    assert.doesNotMatch(data, /127\.0\.0\.1|http:/);
    const control = JSON.parse(data);
    if (process.platform === "win32")
      assert.doesNotMatch(control.key, /^[0-9a-f]{64}$/);
    await save(name, { ...control, key: protect("0".repeat(64), true) });
    await assert.rejects(stopControl());
    await save(name, control);
    await stopControl();
    assert.equal(await isRunning(), false);
  } finally {
    await manager?.close();
    await tmp.close();
  }
});
test(
  "Windows VBS shortcuts start without a console, survive the launcher, and stop with no account",
  { skip: process.platform !== "win32", timeout: 55000 },
  async (t) => {
    const tmp = await temp(t);
    const wscript = path.join(
      process.env.SystemRoot,
      "System32",
      "wscript.exe",
    );
    try {
      await exec(wscript, [entryVbs, "--background"], {
        windowsHide: true,
        timeout: 24000,
      });
      assert.equal(await isRunning(), true);
      // Multiple independent launcher processes must find the same manager after the first exits.
      const { stdout } = await exec(
        process.execPath,
        [launchFile, "--status"],
        { windowsHide: true, timeout: 12000 },
      );
      assert.equal(stdout.trim(), "running");
      const { pid } = JSON.parse(
        await readFile(file("desktop-control.json"), "utf8"),
      );
      assert.ok(Number.isSafeInteger(pid) && pid > 0);
      const handle = await exec(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-Process -Id " + pid + ").MainWindowHandle.ToInt64()",
        ],
        { windowsHide: true },
      );
      assert.equal(handle.stdout.trim(), "0");
      await assert.rejects(access(file("config.json")));
      await assert.rejects(access(file("qq.lock")));
      await assert.rejects(access(file("weixin.lock")));
      await assert.rejects(access(file("qq.auth.json")));
      await exec(wscript, [entryVbs, "--stop"], {
        windowsHide: true,
        timeout: 20000,
      });
      assert.equal(await isRunning(), false);
    } finally {
      await stopControl();
      await tmp.close();
    }
  },
);

test(
  "real CLI listener exits and releases its lock when detached from its manager (offline WeChat fixture)",
  { timeout: 20000 },
  async (t) => {
    const tmp = await temp(t);
    let child;
    try {
      await save("config.json", { workspace: tmp.dir });
      await saveCredential("weixin", {
        owner: "test-owner",
        token: "fixture-only",
        bot: "test-bot",
        base: "https://ilinkai.weixin.qq.com",
      });
      const preload = new URL(
        "../scripts/fixtures/desktop-no-network.mjs",
        import.meta.url,
      ).href;
      const cli = fileURLToPath(
        new URL("../plugins/codex-im/src/cli.mjs", import.meta.url),
      );
      child = fork(cli, ["listen", "weixin", "--managed"], {
        env: {
          ...process.env,
          CODEX_IM_LISTENER_ID: "00000000-0000-0000-0000-000000000001",
        },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
        execArgv: ["--import", preload],
      });
      let ready = false;
      child.on("message", (m) => {
        if (m.type === "ready") ready = true;
      });
      await waitFor(() => ready);
      assert.match(
        await readFile(file("weixin.lock"), "utf8"),
        /^codex-im-desktop/,
      );
      child.disconnect();
      await waitFor(() => child.exitCode !== null);
      assert.equal(child.exitCode, 0);
      await assert.rejects(access(file("weixin.lock")));
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const ended = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await ended;
      }
      await tmp.close();
    }
  },
);

test("expired WeChat credentials stop promptly and ask to re-pair instead of reconnecting", async (t) => {
  const tmp = await temp(t),
    cli = fileURLToPath(
      new URL("../plugins/codex-im/src/cli.mjs", import.meta.url),
    );
  const preload = new URL(
    "../scripts/fixtures/desktop-no-network.mjs",
    import.meta.url,
  ).href;
  let n = 0;
  const manager = createSupervisor({
    backoff: [10, 10],
    spawnWorker: (c, id) => {
      n++;
      return fork(cli, ["listen", c, "--managed"], {
        env: {
          ...process.env,
          CODEX_IM_LISTENER_ID: id,
          CODEX_IM_FIXTURE_REVOKED: "1",
        },
        execArgv: ["--import", preload],
        windowsHide: true,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
    },
  });
  try {
    await save("config.json", { workspace: tmp.dir });
    await saveCredential("weixin", {
      owner: "test-only-owner",
      bot: "test-only-bot",
      token: "fixture-only",
      base: "https://ilinkai.weixin.qq.com",
    });
    await manager.start("weixin");
    await waitFor(
      async () => (await manager.status("weixin")).state === "error",
    );
    assert.match(
      (await manager.status("weixin")).detail,
      /Pair this channel again/,
    );
    assert.equal(n, 1);
  } finally {
    await manager.close();
    await tmp.close();
  }
});
