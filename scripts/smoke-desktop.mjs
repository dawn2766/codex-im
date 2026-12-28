// End-to-end lifecycle with an isolated configuration and, optionally, a fresh
// Chromium profile. No live pairing, platform sends, or real Codex model runs.
// node scripts/smoke-desktop.mjs [absolute-path-to-Chrome-or-Edge] [screenshot-folder]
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
} from "../plugins/codex-im/src/config.mjs";
import {
  openControl,
  stopControl,
  isRunning,
} from "../plugins/codex-im/desktop/launch.mjs";

const exec = promisify(execFile);
const browserBin = process.argv[2];
const captures = process.argv[3];
if (captures) await mkdir(captures, { recursive: true });
const root = await mkdtemp(path.join(os.tmpdir(), "codex-im-gui-e2e-"));
const home = path.join(root, "data");
await mkdir(home);
process.env.CODEX_IM_HOME = home;
process.env.CODEX_HOME = path.join(root, ".codex");
delete process.env.CODEX_IM_QQ_SECRET;
process.env.NODE_OPTIONS =
  "--import=" + new URL("./fixtures/desktop-poll.mjs", import.meta.url).href;
const dir = fileURLToPath(
  new URL("../plugins/codex-im/desktop/", import.meta.url),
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
      "x-codex-im": "1",
      "content-type": "application/json",
      cookie,
      ...(cookie ? { "x-codex-im-csrf": csrf } : {}),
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
      "--disable-lcd-text",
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
    const errors = [];
    socket.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === "Runtime.exceptionThrown") {
        const e = m.params.exceptionDetails;
        errors.push(
          "Unexpected browser exception at line " +
            (e.lineNumber + 1) +
            ": " +
            e.exception?.description?.split("\n")[0],
        );
      }
    });
    await call("Runtime.enable", {}, sessionId);
    const js = async (expression) => {
      if (errors.length) throw Error(errors[0]);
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
      color: (value) =>
        call(
          "Emulation.setEmulatedMedia",
          {
            features: [{ name: "prefers-color-scheme", value }],
          },
          sessionId,
        ),
      resize: (width, height) =>
        call(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor: 1, mobile: false },
          sessionId,
        ),
      async capture(name) {
        // Keep the temporary test profile and Windows account out of documentation.
        if (name.startsWith("overview"))
          await js(
            "document.querySelector('#currentWork').textContent='~/.codex/im';true",
          );
        await js(
          "document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))",
        );
        const { data } = await call(
          "Page.captureScreenshot",
          { format: "png", captureBeyondViewport: true },
          sessionId,
        );
        await writeFile(
          path.join(captures, name + ".png"),
          Buffer.from(data, "base64"),
        );
      },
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
    // This fresh profile has just authenticated with its own daemon. Use the
    // PID it registered instead of loading the Windows network CIM provider.
    const { pid } = JSON.parse(
      await readFile(path.join(home, "desktop-control.json"), "utf8"),
    );
    assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid);
    // A cold Windows runner may take longer to start PowerShell than to
    // start the daemon. Keep this read-only probe outside the startup timer
    // and avoid loading the module that provides ConvertTo-Json.
    const code =
      "$ErrorActionPreference='Stop';" +
      `$p=[System.Diagnostics.Process]::GetProcessById(${pid});` +
      "[Console]::WriteLine(('{0}|{1}|{2}' -f $p.ProcessName,$p.MainWindowHandle.ToInt64(),$p.WorkingSet64))";
    const { stdout } = await exec(
      path.join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      ["-NoProfile", "-NonInteractive", "-Command", code],
      { windowsHide: true, timeout: 60000 },
    );
    const [exe, window, bytes] = stdout.trim().split("|");
    const rss = Number(bytes);
    assert.equal(exe, "node");
    assert.equal(window, "0");
    assert.ok(Number.isSafeInteger(rss) && rss > 0);
    console.log(
      "Windowed launcher verified: daemon has no main window; sample RSS " +
        (rss / 1048576).toFixed(1) +
        " MiB.",
    );
  }
  if (browserBin) {
    const profile = path.join(root, "browser");
    b = await browser(browserBin, profile);
    await b.color("light");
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
    for (const [width, height] of [
      [1300, 850],
      [375, 790],
    ]) {
      await b.resize(width, height);
      for (const view of [
        "overview",
        "settings",
        "dot",
        "groups",
        "runtime",
        "diagnostics",
      ]) {
        await b.js(
          `document.querySelector('[data-view="${view}"]').click();true`,
        );
        assert.equal(
          await b.js("document.documentElement.scrollWidth<=innerWidth"),
          true,
          view + " overflow",
        );
        if (
          captures &&
          ["overview", "settings", "groups", "dot"].includes(view)
        )
          await b.capture(view + (width < 400 ? "-compact" : ""));
      }
    }
    // Dot uses a separate credential flow. Unpaired channels are never eligible.
    await b.js(`document.querySelector('[data-view=dot]').click();true`);
    assert.equal(
      await b.js("document.querySelector('#saveDot').disabled"),
      true,
    );
    assert.deepEqual(
      await b.js(
        `Array.from(document.querySelector("#push").options, o => o.value)`,
      ),
      ["off", "qq", "weixin", "both"],
    );
    assert.equal(await b.js("document.querySelector('#push').value"), "off");
    assert.equal(
      await b.js("document.querySelector('#copyDot').disabled"),
      true,
    );
    assert.match(
      await b.js("document.querySelector('#pushHelp').textContent"),
      /QQ.*24 小时.*\/status/,
    );
    // Exercise both eligible chats and a withdrawn grant entirely in memory.
    const choices = await b.js(`(() => {
      const original = state.snap;
      const { push, qq } = document.querySelector("#dotForm").elements;
      const both = push.querySelector('[value="both"]');
      const read = () => [push.value, both.disabled, document.querySelector("#pushRouting").hidden];
      const result = [read()];
      try {
        state.snap = structuredClone(original);
        for (const c of ["qq", "weixin"]) state.snap.channels[c].bound = true;
        state.snap.dot = { configured: true, status: "ready", push: "weixin", grants: ["weixin"] };
        resetDot();
        render();
        result.push(read());
        qq.click();
        result.push(read());
        push.value = "both";
        push.dispatchEvent(new Event("input", { bubbles: true }));
        result.push(read());
        qq.click();
        result.push(read());
        resetDot();
        render();
        result.push(read());
        state.snap.dot = { configured: true, status: "ready", push: "both", grants: ["qq", "weixin"] };
        setDot(state.snap);
        render();
        result.push(read());
        state.snap.dot = { ...state.snap.dot, status: "unbound", grants: ["weixin"] };
        setDot(state.snap);
        render();
        result.push(read());
        return result;
      } finally {
        state.snap = original;
        resetDot();
        render();
      }
    })()`);
    assert.deepEqual(choices, [
      ["off", true, true],
      ["weixin", true, true],
      ["weixin", false, true],
      ["both", false, false],
      ["off", true, true],
      ["weixin", true, true],
      ["both", false, false],
      ["off", true, true],
    ]);
    // Exercise live tunnel states in memory. No key, subscription or clipboard access.
    const preview = (status, push = "qq", grants = ["qq", "weixin"]) =>
      b.js(`(() => {
        try {
          const dot = ${JSON.stringify({ configured: true, status, push, grants })};
          paintDotStatus({ dot }, ["qq", "weixin"]);
          return {
            disabled: document.querySelector("#copyDot").disabled,
            text: document.querySelector("#dotInstruction").textContent,
          };
        } finally { render(); }
      })()`);
    for (const { disabled, text } of [
      await preview("ready"),
      await preview("starting"),
      await preview("error"),
      await preview("subscribed", "qq", ["weixin"]),
      await preview("subscribed", "both", ["qq"]),
    ]) {
      assert.equal(disabled, true);
      assert.doesNotMatch(text, /message\.created|notify\(/);
    }
    const qq = await preview("listening");
    const weixin = await preview("subscribed", "weixin");
    const off = await preview("subscribed", "off");
    const both = await preview("subscribed", "both");
    for (const { disabled, text } of [qq, weixin, off, both]) {
      assert.equal(disabled, false);
      assert.match(text, /message\.created.*reply\(message_id, text\)/);
    }
    for (const { text } of [qq, weixin, both])
      assert.match(text, /delivery_route.*notify\(route, text\)/);
    assert.match(qq.text, /notify\(channel, text\).*"qq"/);
    assert.match(weixin.text, /notify\(channel, text\).*"weixin"/);
    assert.match(both.text, /"qq".*"weixin".*默认 "qq"/);
    assert.doesNotMatch(off.text, /notify\(|delivery_route/);
    await b.js(`document.querySelector('[data-view=settings]').click();true`);
    assert.equal(
      await b.js("document.querySelector('[data-chat=qq]').hidden"),
      false,
    );
    assert.equal(
      await b.js(
        "document.querySelector('[name=qq-engine][value=dot]').disabled",
      ),
      true,
    );
    await b.js(`document.querySelector('[data-switch=weixin]').click();
      document.querySelector('#lang').click();true`);
    await b.resize(340, 760);
    await b.color("dark");
    for (const view of [
      "overview",
      "settings",
      "dot",
      "groups",
      "runtime",
      "diagnostics",
    ]) {
      await b.js(
        `document.querySelector('[data-view="${view}"]').click();true`,
      );
      assert.equal(
        await b.js("document.documentElement.scrollWidth<=innerWidth"),
        true,
        view + " overflow in English",
      );
    }
    assert.match(
      await b.js("document.querySelector('#pushHelp').textContent"),
      /QQ.*24 hours.*\/status/,
    );
    assert.match(
      (await preview("subscribed", "both")).text,
      /Default to "qq".*delivery_route.*notify\(route, text\)/,
    );
    await b.js("document.querySelector('#lang').click();true");
    await b.color("light");
    await b.resize(1300, 820);
    assert.equal(
      await b.js("document.querySelector('[name=workspace]').value"),
      path.join(root, ".codex", "im"),
    );
    await b.js(`document.querySelector('[data-view="groups"]').click();document.querySelector('#addGroup').click();
document.querySelector('[data-group=id]').value='group-test';
document.querySelector('[data-group=members]').value='member-a\\nmember-b';
document.querySelector('[data-group=notify]').click();document.querySelector('#save').click();true;`);
    assert.equal(
      await b.js(
        "document.querySelector('[data-group=alias]').validity.valueMissing",
      ),
      true,
    );
    await b.js(`document.querySelector('[data-group=alias]').value='fixture';
document.querySelector('#save').click();true;`);
    await until(() => b.js("document.querySelector('#askDialog').open"));
    assert.match(
      await b.js("document.querySelector('#askBody').textContent"),
      /fixture/,
    );
    await b.js("document.querySelector('#askYes').click();true");
    await until(() =>
      b.js(
        "document.querySelector('#save').disabled && !document.querySelector('#addGroup').disabled",
      ),
    );
    assert.deepEqual(
      (await api(origin, "state", {}, cookie)).data.config.qq.groups,
      [
        {
          id: "group-test",
          members: ["member-a", "member-b"],
          alias: "fixture",
          notify: true,
        },
      ],
    );
    await b.js(`document.querySelector('[data-view="settings"]').click();
const permission=document.querySelector('[name="weixin-permission"]');
permission.value='danger-full-access';
permission.dispatchEvent(new Event('input',{bubbles:true}));
document.querySelector('#save').click();true;`);
    await until(() => b.js("document.querySelector('#askDialog').open"));
    assert.match(
      await b.js("document.querySelector('#askBody').textContent"),
      /完全权限|Full access/,
    );
    await b.js("document.querySelector('#askNo').click();true");
    await until(() => b.js("!document.querySelector('#save').disabled"));
    assert.equal(
      (await api(origin, "state", {}, cookie)).data.config.weixin.permission,
      "read-only",
    );
    await b.js(`permission.value='read-only';
document.querySelector('[name="weixin-prompt"]').value='示例身份';
document.querySelector('[name="weixin-effort"]').value='low';
document.querySelector('[data-view="runtime"]').click();
const smokeTimeout=document.querySelector('[name="turnTimeoutMinutes"]');smokeTimeout.value='47';smokeTimeout.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#save').click();true;`);
    await until(
      async () =>
        (await api(origin, "state", {}, cookie)).data.config
          .turnTimeoutMinutes === 47,
    );
    const saved = (await api(origin, "state", {}, cookie)).data.config;
    assert.equal(saved.weixin.prompt, "示例身份");
    assert.equal(saved.weixin.effort, "low");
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
    // Validate consent for one bound chat. Cancel before installation or login.
    assert.equal(
      await b.js("document.querySelector('[data-chat=weixin]').hidden"),
      false,
    );
    await b.js(`document.querySelector('[data-view=dot]').click();
      const dotFields = document.querySelector("#dotForm").elements;
      document.querySelector("#dotSetup").open=true;
      dotFields.tunnelId.value="tunnel_0123456789abcdef0123456789abcdef";
      dotFields.key.value="sk-proj-fixture-only-no-network-0123456789abcdef";
      dotFields.key.dispatchEvent(new Event("input",{bubbles:true}));
      if (!dotFields.weixin.checked) dotFields.weixin.click();
      dotFields.push.value="weixin";
      dotFields.push.dispatchEvent(new Event("input",{bubbles:true}));
      document.querySelector("#saveDot").click();true`);
    await until(() => b.js("document.querySelector('#askDialog').open"));
    const consent = await b.js(
      "document.querySelector('#askBody').textContent",
    );
    assert.equal(await b.js("dotFields.qq.disabled"), true);
    assert.equal(await b.js("dotFields.key.type"), "password");
    assert.match(consent, /微信|WeChat/);
    assert.doesNotMatch(consent, /fixture-only-no-network/);
    await b.js("document.querySelector('#askNo').click();true");
    await until(() => b.js("!document.querySelector('#resetDot').disabled"));
    // A draft must not replace the saved QQ destination in a copyable instruction.
    const draft = await preview("subscribed");
    assert.equal(draft.disabled, true);
    assert.doesNotMatch(draft.text, /message\.created|notify\(/);
    await b.js("document.querySelector('#resetDot').click();true");
    assert.equal(await b.js("dotFields.key.value"), "");
    assert.equal(
      (await api(origin, "state", {}, cookie)).data.dot.configured,
      false,
    );
    await b.js("document.querySelector('[data-view=overview]').click();true");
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
    await b.js(`document.querySelector('[data-view="runtime"]').click();true`);
    assert.equal(
      await b.js(`document.querySelector('[name="turnTimeoutMinutes"]').value`),
      "47",
    );
    await b.js(`const taskTimeout=document.querySelector('[name="turnTimeoutMinutes"]');
taskTimeout.value='48';taskTimeout.dispatchEvent(new Event('input',{bubbles:true}));
document.querySelector('#save').click();true`);
    await until(() =>
      b.js("document.querySelector('#askDialog')?.open===true"),
    );
    await b.js("document.querySelector('#askYes').click();true");
    await until(async () => {
      const result = (await api(origin, "state", {}, cookie)).data;
      return (
        result.config.turnTimeoutMinutes === 48 &&
        result.channels.weixin.state === "running"
      );
    });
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
  assert.ok(path.basename(root).startsWith("codex-im-gui-e2e-"));
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 150,
  });
}
