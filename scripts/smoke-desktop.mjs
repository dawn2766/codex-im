// End-to-end lifecycle with an isolated configuration and, optionally, a fresh
// Chromium profile. No live pairing, platform sends, or real Codex model runs.
// node scripts/smoke-desktop.mjs [absolute-path-to-Chrome-or-Edge]
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, mkdtemp, rm, mkdir } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import {
  config,
  save,
  saveCredential,
} from "../plugins/ternpost/src/config.mjs";
import {
  openControl,
  stopControl,
  isRunning,
} from "../plugins/ternpost/desktop/launch.mjs";

const exec = promisify(execFile);
const browserBin = process.argv[2];
const root = await mkdtemp(path.join(os.tmpdir(), "ternpost-gui-e2e-"));
const home = path.join(root, "data");
await mkdir(home);
process.env.TERNPOST_HOME = home;
delete process.env.TERNPOST_QQ_SECRET;
process.env.NODE_OPTIONS =
  "--import=" + new URL("./fixtures/desktop-poll.mjs", import.meta.url).href;
const dir = fileURLToPath(
  new URL("../plugins/ternpost/desktop/", import.meta.url),
);
const expected = JSON.parse(
  await readFile(path.join(dir, "../.codex-plugin/plugin.json"), "utf8"),
).version;
const until = async (fn, ms = 10000) => {
  const end = Date.now() + ms;
  do {
    const r = await fn();
    if (r) return r;
    await sleep(80);
  } while (Date.now() < end);
  throw Error("Timed out waiting for an expected local state.");
};
let csrf = "";
const api = async (origin, action, data, cookie = "") => {
  const r = await fetch(origin + "/api/" + action, {
    method: "POST",
    headers: {
      origin,
      "x-ternpost": "1",
      "content-type": "application/json",
      cookie,
      ...(cookie ? { "x-ternpost-csrf": csrf } : {}),
    },
    body: JSON.stringify(data),
  });
  return { response: r, data: await r.json() };
};
async function browser(binary, profile) {
  const child = spawn(
    binary,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-component-update",
      "--disable-extensions",
      "--disable-features=MediaRouter",
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let socket;
  const closed = once(child, "exit").catch(() => {});
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ id: 999999, method: "Browser.close" }));
      if (
        (await Promise.race([
          closed.then(() => true),
          sleep(5000).then(() => false),
        ])) === false
      )
        child.kill();
    }
    socket?.close();
    await closed;
  };
  try {
    const ws = await new Promise((resolve, reject) => {
      let tail = "";
      const timeout = setTimeout(
        () => reject(Error("Chromium did not open a clean debug profile.")),
        12000,
      );
      const done = (f) => (x) => {
        clearTimeout(timeout);
        f(x);
      };
      child.stderr.on("data", (chunk) => {
        tail = (tail + chunk).slice(-1500);
        const v =
          /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)/.exec(
            tail,
          );
        if (v) done(resolve)(v[1]);
      });
      child.once("error", done(reject));
      child.once("exit", () => done(reject)(Error("Chromium exited.")));
    });
    socket = new WebSocket(ws);
    await once(socket, "open");
    let id = 0;
    const inFlight = new Map();
    socket.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (!inFlight.has(m.id)) return;
      const { ok, fail, t } = inFlight.get(m.id);
      inFlight.delete(m.id);
      clearTimeout(t);
      if (m.error) fail(Error("Local browser action failed: " + m.error.code));
      else ok(m.result);
    });
    const call = (method, params = {}, sessionId) =>
      new Promise((ok, fail) => {
        const n = ++id;
        const t = setTimeout(() => {
          inFlight.delete(n);
          fail(Error("Browser timeout: " + method));
        }, 10000);
        inFlight.set(n, { ok, fail, t });
        socket.send(
          JSON.stringify({
            id: n,
            method,
            params,
            ...(sessionId ? { sessionId } : {}),
          }),
        );
      });
    const { targetInfos } = await call("Target.getTargets");
    const targetId = targetInfos.find(
      (t) => t.type === "page" && t.url === "about:blank",
    )?.targetId;
    assert.ok(targetId);
    const { sessionId } = await call("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const js = async (expression) => {
      const r = await call(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        sessionId,
      );
      if (r.exceptionDetails) throw Error("Control room browser JS failed.");
      return r.result.value;
    };
    return {
      js,
      navigate: (url) => call("Page.navigate", { url }, sessionId),
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

let b;
try {
  const t = performance.now();
  if (process.platform === "win32") {
    // This is the same windowed host/entry used by the installed shortcut. The
    // test flag suppresses opening a tab in the owner's real default browser.
    await exec(
      path.join(process.env.SystemRoot, "System32", "wscript.exe"),
      [path.join(dir, "windows", "Launch.vbs"), "--background"],
      { windowsHide: true, timeout: 22000 },
    );
  } else await openControl({ openBrowser: false });
  assert.equal(await isRunning(), true);
  const startMs = Math.round(performance.now() - t);
  const first = await openControl({ openBrowser: false }),
    origin = new URL(first).origin;
  const second = await openControl({ openBrowser: false });
  assert.equal(new URL(second).origin, origin);
  assert.notEqual(second, first);
  const { response, data: session } = await api(origin, "login", {
    ticket: new URL(first).hash.slice(1),
  });
  assert.equal(response.status, 200);
  csrf = session.csrf || "";
  const cookie = response.headers.get("set-cookie").split(";")[0];
  assert.equal((await api(origin, "state", {}, cookie)).data.version, expected);
  assert.equal((await api(origin, "state", {})).response.status, 401);
  assert.equal(
    (await api(origin, "login", { ticket: new URL(first).hash.slice(1) }))
      .response.status,
    401,
  );
  const shell = await (await fetch(origin + "/")).text();
  assert.ok(shell.includes("Codex IM"), "Missing Codex IM sign-in brand");
  const landing = await (
    await fetch(origin + "/", { headers: { cookie } })
  ).text();
  assert.match(landing, /<title>Codex IM(?:[ ·]|<)/);
  const state = (await api(origin, "state", {}, cookie)).data;
  assert.equal(state.channels.qq.bound, false);
  assert.equal(state.channels.weixin.bound, false);
  assert.equal(state.channels.qq.state, "stopped");
  assert.equal(state.channels.weixin.state, "stopped");
  if (process.platform === "win32") {
    const port = Number(new URL(first).port);
    const code =
      "$ErrorActionPreference='Stop';$c=Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort " +
      port +
      ";$p=Get-Process -Id $c.OwningProcess;[PSCustomObject]@{exe=$p.ProcessName;window=$p.MainWindowHandle.ToInt64();rss=$p.WorkingSet64}|ConvertTo-Json -Compress";
    const { stdout } = await exec(
      path.join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      ["-NoProfile", "-NonInteractive", "-Command", code],
      { windowsHide: true, timeout: 12000 },
    );
    const sample = JSON.parse(stdout.trim());
    assert.equal(sample.exe, "node");
    assert.equal(sample.window, 0);
    console.log(
      "Windowed launcher verified: daemon has no main window; sample RSS " +
        (sample.rss / 1048576).toFixed(1) +
        " MiB.",
    );
  }
  if (browserBin) {
    const profile = path.join(root, "browser");
    b = await browser(browserBin, profile);
    await b.navigate(second);
    await until(() =>
      b.js("document.querySelector('#connection')?.dataset.online==='true'"),
    );
    assert.equal(await b.js("location.hash"), "");
    assert.match(await b.js("document.title"), /^Codex IM/);
    assert.match(
      await b.js("document.querySelector('.identity b')?.textContent || ''"),
      /Codex IM/,
    );
    assert.equal(
      await b.js("document.querySelectorAll('[data-channel]').length"),
      2,
    );
    await b.js(`document.querySelector('[data-view="settings"]').click();
const smokeTimeout=document.querySelector('[name="turnTimeoutMinutes"]');smokeTimeout.value='47';smokeTimeout.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#save').click();true;`);
    await until(
      async () =>
        (await api(origin, "state", {}, cookie)).data.config
          .turnTimeoutMinutes === 47,
    );
    // Prepare a synthetic local binding and enable the real listener from the GUI.
    // All child fetches are intercepted by the offline preloader above.
    const workspace = path.join(root, "project");
    await mkdir(workspace);
    await save("config.json", { ...(await config()), workspace });
    await saveCredential("weixin", {
      owner: "fixture-owner",
      token: "synthetic",
      bot: "fixture-bot",
      base: "https://ilinkai.weixin.qq.com",
    });
    await b.js("location.reload();true");
    await until(() =>
      b.js(
        "document.querySelector('[data-channel=weixin] [data-main]')?.dataset.action==='start'",
      ),
    );
    await b.js(
      "document.querySelector('[data-channel=weixin] [data-main]').click();true",
    );
    await until(
      async () =>
        (await api(origin, "state", {}, cookie)).data.channels.weixin.state ===
        "running",
    );
    await b.close();
    b = null;
    await writeFile(
      path.join(home, "inject-fixture"),
      "Now the browser is closed.",
    );
    await until(() =>
      readFile(path.join(home, "fixture-response-observed"), "utf8").then(
        (x) => x.startsWith("read-only status"),
        () => false,
      ),
    );
    assert.equal(
      await isRunning(),
      true,
      "Closing the browser stopped the manager",
    );
    const again = await openControl({ openBrowser: false });
    assert.equal(new URL(again).origin, origin);
    b = await browser(browserBin, profile);
    await b.navigate(again);
    await until(() =>
      b.js("document.querySelector('#connection')?.dataset.online==='true'"),
    );
    await b.js(`document.querySelector('[data-view="settings"]').click();true`);
    assert.equal(
      await b.js(`document.querySelector('[name="turnTimeoutMinutes"]').value`),
      "47",
    );
    await b.js(
      `document.querySelector('[data-view="diagnostics"]').click();document.querySelector('#quit').click();true`,
    );
    await until(() =>
      b.js("document.querySelector('#askDialog')?.open===true"),
    );
    await b.js("document.querySelector('#askYes').click();true");
    await until(async () => {
      try {
        return !(await isRunning());
      } catch {
        return false;
      }
    });
    console.log(
      "Authenticated browser flow: configured a fixture, closed browser, offline /status was received and answered with no browser open, reopened same daemon, preserved setting, quit via confirmation.",
    );
  } else await stopControl();
  assert.equal(await isRunning(), false);
  console.log(
    "Isolated desktop lifecycle passed; startup " +
      startMs +
      " ms (including local IPC authentication). No real pairing or messaging.",
  );
} finally {
  await b?.close();
  await stopControl().catch(() => {});
  assert.equal(path.dirname(root), os.tmpdir());
  assert.ok(path.basename(root).startsWith("ternpost-gui-e2e-"));
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 150,
  });
}
