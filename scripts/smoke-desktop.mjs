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
process.env.CODEX_IM_TEST_STARTUP_DIR = "1";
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
const api = async (origin, action, data) => {
  const r = await fetch(origin + "/api/" + action, {
    method: "POST",
    headers: {
      origin,
      "x-codex-im": "1",
      "content-type": "application/json",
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
      // Edge can otherwise relaunch and disconnect the fixture's stderr pipe.
      ...(path.basename(binary).toLowerCase() === "msedge.exe"
        ? ["--edge-skip-compat-layer-relaunch"]
        : []),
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
            features: [
              { name: "prefers-color-scheme", value },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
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

const views = [
  "overview",
  "settings",
  "dot",
  "groups",
  "runtime",
  "diagnostics",
  "commands",
];
async function openView(b, view, label = "") {
  const result = await b.js(`(async () => {
    const toggle = document.querySelector("#navToggle");
    const narrow = innerWidth <= 820;
    if (!!toggle?.getClientRects().length !== narrow) return "unexpected menu toggle";
    if (narrow) {
      toggle.click();
      if (toggle.getAttribute("aria-expanded") !== "true") return "menu did not open";
    }
    const button = document.querySelector('[data-view="${view}"]');
    if (!button?.getClientRects().length || button.disabled) return "navigation unavailable";
    button.click();
    await new Promise(requestAnimationFrame);
    if (toggle?.getAttribute("aria-expanded") === "true") return "menu left open";
    const panels = [...document.querySelectorAll("[data-panel]")].filter(n => n.getClientRects().length);
    if (panels.length !== 1 || panels[0].dataset.panel !== "${view}" ||
        button.getAttribute("aria-current") !== "page") return "wrong active panel";
    const rect = panels[0].getBoundingClientRect();
    const width = document.documentElement.scrollWidth;
    if (width > document.documentElement.clientWidth || rect.left < -1 || rect.right > document.documentElement.clientWidth + 1)
      return "horizontal overflow (" + width + "px document)";
    return "ok";
  })()`);
  assert.equal(result, "ok", [view, label, result].join(" "));
}

async function checkCommands(b) {
  // Intercept clipboard writes inside this isolated document, never on the host.
  const result = await b.js(`(async () => {
    const page = document.querySelector('[data-panel="commands"]');
    const field = page.querySelector("#commandSearch");
    const buttons = () => [...page.querySelectorAll("#commandList [data-copy-command]")]
      .filter(n => n.closest("[data-command-row]") && n.getClientRects().length && !n.disabled);
    const filter = async value => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(requestAnimationFrame);
      return buttons().map(n => n.dataset.copyCommand);
    };
    const writes = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: async value => writes.push(value) }
    });
    try {
      const all = await filter("");
      const matches = await filter("/engine dot");
      buttons().find(n => n.dataset.copyCommand === "/engine dot")?.click();
      await new Promise(requestAnimationFrame);
      const copied = !!page.querySelector('.copied[data-copy-command="/engine dot"]');
      const capabilities = await filter("mcp");
      buttons()[0]?.click();
      await new Promise(requestAnimationFrame);
      const english = document.documentElement.lang === "en";
      const replies = await filter(english ? "Answers and approvals" : "回答与审批");
      buttons()[0]?.click();
      await new Promise(requestAnimationFrame);
      const replyGuide = page.querySelector("#replyCommands").innerText;
      const jobs = await filter(english ? "scheduled tasks" : "定时任务");
      buttons()[0]?.click();
      await new Promise(requestAnimationFrame);
      const guide = page.querySelector("#jobCommands").innerText;
      const clipped = buttons().some(button => button.scrollWidth > button.clientWidth + 1);
      const empty = await filter("/no-such-fixture-command");
      const noMatches = page.querySelector("#noMatches").getClientRects().length > 0;
      const restored = await filter("");
      return { all, matches, capabilities, english, replies, replyGuide, jobs, guide, clipped, empty, noMatches, restored, writes, copied };
    } finally {
      delete navigator.clipboard;
      feedback("");
    }
  })()`);
  for (const name of ["/new", "/status", "/tools", "/engine dot"])
    assert.ok(result.all.includes(name), "Missing copy button for " + name);
  assert.ok(result.matches.includes("/engine dot"));
  assert.ok(!result.matches.includes("/new"));
  assert.deepEqual(result.empty, []);
  assert.ok(result.noMatches);
  assert.ok(result.copied, "Missing copy confirmation");
  assert.deepEqual(result.restored, result.all);
  assert.deepEqual(result.capabilities, ["/tools"]);
  assert.deepEqual(
    result.replies,
    result.english
      ? ["Skip", "Deny", "Show request"]
      : ["跳过", "拒绝", "查看请求"],
  );
  assert.doesNotMatch(result.replyGuide, /5 分钟|5 minutes/);
  assert.match(result.replyGuide, /直接回序号或文字|Reply directly/);
  assert.match(result.replyGuide, /同意|Approve/);
  assert.deepEqual(
    result.jobs,
    result.english
      ? [
          "Remind me to drink water in one minute",
          "Every Friday at 17:00 prepare the weekly report",
          "List tasks",
          "Move weekly report to 16:00",
          "Cancel weekly report",
        ]
      : [
          "一分钟后提醒我喝水",
          "每周五 17:00 整理周报",
          "查看任务",
          "把周报改到 16:00",
          "取消周报",
        ],
  );
  assert.match(result.guide, /Dot/);
  assert.match(result.guide, /24/);
  assert.equal(result.clipped, false, "A schedule example overflows its row");
  assert.deepEqual(result.writes, [
    "/engine dot",
    "/tools",
    result.replies[0],
    result.jobs[0],
  ]);
}

async function checkGroupSwitch(b, label) {
  const layouts = await b.js(`(async () => {
    const page = document.querySelector('[data-panel="groups"]');
    const positions = [];
    if (page.querySelector("[data-group-panel=weixin] :is(input, textarea, select, [data-counter])"))
      return "unexpected WeChat group controls";
    for (const channel of ["qq", "weixin", "qq"]) {
      page.querySelector('[data-group-switch=' + channel + ']').click();
      await new Promise(requestAnimationFrame);
      const active = page.querySelector('[data-group-switch][aria-pressed=true]');
      const visible = [...page.querySelectorAll('[data-group-panel]')].filter(n => n.getClientRects().length);
      if (active.dataset.groupSwitch !== channel || visible.length !== 1 || visible[0].dataset.groupPanel !== channel)
        return "wrong group panel";
      positions.push([...page.querySelectorAll("h2, [data-group-switch]"), visible[0].querySelector(".intro")].map(n => {
        const { left, top, width } = n.getBoundingClientRect();
        return [left, top, width];
      }));
    }
    return positions;
  })()`);
  assert.ok(Array.isArray(layouts), label + " · " + layouts);
  assert.deepEqual(
    layouts[1],
    layouts[0],
    "WeChat group layout shifted at " + label,
  );
  assert.deepEqual(
    layouts[2],
    layouts[0],
    "QQ group layout shifted at " + label,
  );
}

async function checkGroupDirectory(b, label) {
  const result = await b.js(`(async () => {
    const id = state.snap.recentGroups[0].id;
    const copy = document.querySelector("[data-copy-group]");
    const edit = document.querySelector("#candidates .quiet");
    const aliases = () => [...document.querySelectorAll("[data-group=alias]")];
    const writes = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: async value => writes.push(value) }
    });
    try {
      if (document.querySelector("[data-group=notify]")) return "obsolete grant";
      if (!copy?.textContent.includes(id)) return "hidden group OpenID";
      copy.click();
      await Promise.resolve();
      if (writes.length !== 1 || writes[0] !== id) return "wrong clipboard value";
      edit.click();
      if (aliases().length !== 1 || document.activeElement !== aliases()[0] || state.dirty)
        return "failed to focus existing alias";
      document.querySelector(".group [data-remove]").click();
      edit.click();
      edit.click();
      if (aliases().length !== 1 || aliases()[0].value || !aliases()[0].checkValidity())
        return "duplicate group or invalid blank alias";
      if (document.querySelector("[data-group=id]").value !== id) return "wrong group";
      document.querySelector(".group [data-remove]").click();
      return aliases().length ? "could not remove blank alias" : "ok";
    } finally {
      delete navigator.clipboard;
      setFields(state.snap);
    }
  })()`);
  assert.equal(result, "ok", label + " · " + result);
}

async function checkDraft(b, label) {
  await openView(b, "settings", label);
  const select = async (chat) => {
    const visible = await b.js(`(() => {
      document.querySelector('[data-switch="${chat}"]').click();
      return [...document.querySelectorAll("[data-chat]")].filter(n => n.getClientRects().length)
        .map(n => n.dataset.chat);
    })()`);
    assert.deepEqual(visible, [chat]);
  };
  const edit = (value) =>
    b.js(`(() => {
      const prompt = document.querySelector('[name="qq-prompt"]');
      prompt.value = ${JSON.stringify(value)};
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  await select("qq");
  assert.ok(
    await b.js(
      "field('qq-allowApprovals').disabled && !field('qq-allowApprovals').checked",
    ),
    "An unpaired chat must not accept approvals",
  );
  await edit("QQ 私聊草稿");
  const barVisible = () =>
    b.js(`(() => {
      const save = document.querySelector("#saveBar #save");
      const rect = save.getBoundingClientRect();
      return !save.disabled && rect.height > 0 && rect.top >= 0 &&
        rect.bottom <= innerHeight + 1 && rect.left >= 0 && rect.right <= innerWidth + 1;
    })()`);
  assert.ok(await barVisible(), "Save action outside the viewport at " + label);
  await b.js("window.scrollTo(0, document.documentElement.scrollHeight);true");
  assert.ok(await barVisible(), "Save action lost after scrolling at " + label);
  await select("weixin");
  assert.equal(
    await b.js(`document.querySelector('[name="weixin-prompt"]').value`),
    "",
  );
  await openView(b, "runtime", label);
  assert.ok(await barVisible(), "Save action lost on runtime at " + label);
  await openView(b, "settings", label);
  await select("qq");
  assert.equal(
    await b.js(`document.querySelector('[name="qq-prompt"]').value`),
    "QQ 私聊草稿",
  );
  await edit("");
  assert.ok(await b.js("document.querySelector('#saveBar').hidden"));
}

async function checkApprovals(b, origin) {
  const flags = async () => {
    const { weixin, qq } = (await api(origin, "state", {})).data.config;
    return [weixin.allowApprovals, qq.allowApprovals];
  };
  assert.deepEqual(await flags(), [false, false]);
  await openView(b, "settings", "DM approvals");
  assert.equal(
    await b.js(`(() => {
      const box = field("weixin-allowApprovals");
      if (!box.getClientRects().length || box.disabled || box.checked) return false;
      box.click();
      return box.checked && !field("qq-allowApprovals").checked && !$("#save").disabled;
    })()`),
    true,
  );
  const confirm = async (yes) => {
    await b.js("$('#save').click();true");
    await until(() => b.js("$('#askDialog').open"));
    const body = await b.js("$('#askBody').textContent");
    assert.match(body, /微信|WeChat/);
    assert.doesNotMatch(body, /QQ/);
    assert.match(body, /一次命令|single command/);
    assert.match(body, /本轮|this turn/);
    assert.equal(await b.js("document.activeElement.id"), "askNo");
    await b.js(yes ? "$('#askYes').click();true" : "$('#askNo').click();true");
    await until(() => b.js("!field('weixin-allowApprovals').disabled"));
  };
  await confirm(false);
  assert.deepEqual(await flags(), [false, false]);
  await confirm(true);
  assert.deepEqual(await flags(), [true, false]);
  assert.ok(await b.js("field('weixin-allowApprovals').checked"));
  assert.match(
    await b.js(
      "document.querySelector('[data-channel=weixin] [data-detail]').textContent",
    ),
    /本机审批已开启|Local approvals on/,
  );
  await b.js("field('weixin-allowApprovals').click();$('#save').click();true");
  assert.equal(await b.js("$('#askDialog').open"), false);
  await until(() => b.js("!field('weixin-allowApprovals').disabled"));
  assert.deepEqual(await flags(), [false, false]);
}

async function checkShortcuts(b, label) {
  await openView(b, "groups", label);
  assert.ok(
    await b.js(`(() => {
      document.querySelector("[data-i=jobsExamples]").click();
      return !!document.activeElement.closest("#jobCommands") &&
        document.querySelector("#jobCommands").getClientRects().length > 0;
    })()`),
    "Group schedule shortcut missed the command examples at " + label,
  );
  await openView(b, "overview", label);
  assert.equal(
    await b.js(`document.querySelector('[data-target="workspace"]').click();
      document.activeElement.id`),
    "workspace",
  );
  await openView(b, "overview", label);
  assert.ok(
    await b.js(`document.querySelector('[data-profile="weixin"]').click();
    document.querySelector('[data-chat="weixin"] [data-remote]').getClientRects().length > 0 &&
    !document.querySelector('[data-chat="weixin"] [data-load]').getClientRects().length &&
    !field("weixin-allowApprovals").getClientRects().length`),
  );
  assert.ok(
    await b.js(`(() => {
      const cfg = state.snap.config.weixin;
      cfg.allowApprovals = true;
      setFields(state.snap);
      const box = field("weixin-allowApprovals");
      const visible = box.checked && box.getClientRects().length > 0 && !box.disabled;
      box.click();
      const revoked = !box.checked && !$("#save").disabled;
      cfg.allowApprovals = false;
      setFields(state.snap);
      return visible && revoked;
    })()`),
    "Existing local grants must be revocable with Dot selected",
  );
  await openView(b, "overview", label);
  // Avoid calling the machine's Codex or enumerating the user's real models.
  assert.equal(
    await b.js(`(async () => {
    document.querySelector('[data-profile="qq"]').click();
    const root = document.querySelector('[data-chat="qq"]');
    const input = root.querySelector('[data-field=model]');
    const select = root.querySelector('[data-pick-model]');
    const toggle = root.querySelector('[data-load]');
    const effort = root.querySelector('[data-field=effort]');
    const initial=input.value;
    const priorApi = api;
    let model = "example";
    api = async name => {
      if (name !== "models") throw Error("Unexpected request");
      return { models: [{ id: model, displayName:"Sample", efforts:["medium","high"] }] };
    };
    try {
      if (!root.getClientRects().length || !select.hidden) return "wrong profile";
      toggle.click();
      await Promise.resolve();
      if (select.hidden || !input.hidden) return "missing picker";
      select.value="example";
      select.dispatchEvent(new Event('input',{bubbles:true}));
      if (input.value!=="example" || effort.options.length!==3 || !state.dirty)
        return "model did not propagate";
      toggle.click();
      if (input.hidden || input.value!=="example") return "lost selection";
      model = "gateway/other";
      toggle.click();
      await Promise.resolve();
      if (select.options[1].value !== model || select.value !== "example")
        return "provider refresh lost custom ID";
      toggle.click();
      input.value=initial;
      input.dispatchEvent(new Event("input",{bubbles:true}));
      return state.dirty ? "draft not reset" : "ok";
    } finally {
      api = priorApi;
      clearCatalog();
      setFields(state.snap);
    }
  })()`),
    "ok",
    label,
  );
}

async function checkBrowse(b) {
  await openView(b, "runtime");
  const result = await b.js(`(async () => {
    const input = field("workspace");
    const button = $('[data-browse="workspace"]');
    const original = input.value;
    const request = window.fetch;
    let cancelled = 0;
    // Hold the native response until cancellation. Never open a dialog in CI.
    window.fetch = (url, opts) => {
      if (url !== "/api/browse") return request(url, opts);
      if (cancelled === 2) return Promise.resolve(Response.json({ path: "项目 1" }));
      return new Promise((_, reject) => opts.signal.addEventListener("abort", () => {
        ++cancelled;
        reject(opts.signal.reason);
      }));
    };
    const settle = () => new Promise(requestAnimationFrame);
    try {
      button.click();
      if (state.busy || input.disabled || button.textContent !== "取消选择") return "blocked";
      button.click();
      await settle();
      if (input.value !== original || state.dirty || cancelled !== 1) return "cancel";
      button.click();
      input.value = "manual";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      if (input.value !== "manual" || cancelled !== 2) return "overwrote typing";
      button.click();
      await settle();
      if (input.value !== "项目 1" || !state.dirty || state.toast?.error) return "retry";
      return "ok";
    } finally {
      window.fetch = request;
      setFields(state.snap);
    }
  })()`);
  assert.equal(result, "ok", "Workspace picker: " + result);
}

async function checkLayouts(b) {
  // Freeze polling for the visual fixtures. Replace paths in the snapshot
  // itself so overview, workspace and diagnostics all omit the host profile.
  await b.js(`
    clearTimeout(state.timer);
    ++state.seq;
    const layoutOriginal = state.snap;
    const showFixture = connected => {
      const s = state.snap = structuredClone(layoutOriginal);
      s.config.workspace = s.defaultWorkspace = "~/.codex/im";
        s.config.codexPath = "";
      if (connected) {
        for (const ch of ["qq", "weixin"])
          Object.assign(s.channels[ch], { bound: true, state: "running" });
        s.config.weixin.engine = "dot";
        const id = "A870B3CE20FF1122A3F0D99F508C7AC4";
        s.config.qq.groups = [{ id, alias: "项目组" }];
        s.recentGroups = [{ id, member: "example-member", at: new Date(2026, 0, 1, 14, 35).getTime() }];
        s.dot = {
          configured: true, grants: ["qq", "weixin"], push: "both",
          status: "subscribed", tunnelId: "tunnel_example0123456789"
        };
      }
      setFields(s);
      resetDot();
      render();
    };
    showFixture(false); true`);
  try {
    for (const key of ["moon", "sun", "system"]) {
      assert.equal(
        await b.js(`document.querySelector('[data-theme-choice="${key}"]').click();
         document.documentElement.dataset.theme`),
        key,
      );
    }
    for (const width of [820, 821]) {
      await b.resize(width, 820);
      await openView(b, "overview", String(width));
    }
    for (const [width, height, theme, language, suffix] of [
      [1300, 850, "light", "zh-CN", ""],
      [375, 790, "light", "zh-CN", "-compact"],
      [360, 780, "dark", "zh-CN"],
      [1300, 850, "dark", "en"],
      [340, 760, "dark", "en"],
      [360, 780, "light", "en"],
    ]) {
      const label = [width, theme, language].join(" ");
      await b.resize(width, height);
      await b.color(theme);
      if ((await b.js("document.documentElement.lang")) !== language)
        await b.js("document.querySelector('#lang').click();true");
      assert.equal(await b.js("document.documentElement.lang"), language);
      for (const view of views) {
        await openView(b, view, label);
        if (view === "groups") await checkGroupSwitch(b, label);
        if (view === "dot")
          assert.ok(
            await b.js(`document.querySelector("#dotEmpty [data-go=overview]").getClientRects().length > 0 &&
              !document.querySelector("#dotSummary").getClientRects().length`),
            "Expected Dot pairing instructions at " + label,
          );
        if (captures && suffix !== undefined) await b.capture(view + suffix);
      }
      if (width === 1300 || width === 360) {
        await checkCommands(b);
        await checkDraft(b, label);
        await b.js("showFixture(true);true");
        await openView(b, "overview", label);
        assert.equal(
          await b.js(
            "document.querySelectorAll('[data-channel] [data-main][data-action=stop]').length",
          ),
          2,
        );
        const connected = captures && language === "zh-CN";
        const mode = width === 360 ? "-360-dark" : "";
        if (connected) await b.capture("overview-connected" + mode);
        await openView(b, "groups", label);
        if (connected) await b.capture("groups-connected" + mode);
        await checkGroupDirectory(b, label);
        await openView(b, "dot", label);
        assert.ok(
          await b.js(`!document.querySelector("#dotEmpty").getClientRects().length &&
            document.querySelector("#dotSummary").getClientRects().length > 0 &&
            document.querySelector("#dotChip").dataset.mode === "good" &&
            !document.querySelector("#copyDot").disabled`),
          "Expected a subscribed Dot summary at " + label,
        );
        const [accounts, push, schedule] = await b.js(
          `["#dotAccounts", "#dotPushStatus", "#dotSchedule"].map(id => document.querySelector(id).innerText.trim())`,
        );
        assert.match(accounts, /QQ/);
        assert.match(accounts, /微信|WeChat/);
        assert.ok(push && schedule, "Missing Dot delivery policy at " + label);
        if (connected) await b.capture("dot-subscribed" + mode);
        await checkShortcuts(b, label);
        await openView(b, "dot", label);
        await b.js(`showFixture(false);
          Object.assign(state.snap.channels.qq,{bound:true,state:"stopped"});
          resetDot();render(); true`);
        assert.ok(
          await b.js(`document.querySelector("#dotSetup").open &&
          !document.querySelector("#dotSetup").hidden && document.querySelector("#dotSubscribe").hidden &&
          !document.querySelector("#dotForm [name=qq]").disabled`),
        );
        if (connected) await b.capture("dot-setup" + mode);
        await b.js("showFixture(false);true");
      }
    }
  } finally {
    await b.color("light");
    await b.resize(1300, 850);
    await b.js(`state.snap = layoutOriginal;
      if (document.documentElement.lang !== "zh-CN") document.querySelector("#lang").click();
      setFields(state.snap); resetDot(); render(); schedule(); true`);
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
  const url = await openControl({ openBrowser: false });
  const { origin, port } = new URL(url);
  assert.equal(url, origin + "/");
  assert.equal(await openControl({ openBrowser: false }), url);
  const response = await fetch(url);
  assert.equal(response.headers.has("set-cookie"), false);
  assert.match(await response.text(), /<title>Codex IM(?:[ ·]|<)/);
  const state = (await api(origin, "state", {})).data;
  assert.equal(state.version, expected);
  assert.equal(state.temporaryPort, port !== "3913");
  assert.equal(state.config.turnTimeoutMinutes, 60);
  for (const ch of ["qq", "weixin"])
    assert.equal(state.config[ch].permission, "danger-full-access");
  assert.equal(state.config.qq.groupPermission, "workspace-write");
  assert.ok(!("groupPrompt" in state.config.weixin));
  for (const field of ["filesEnabled", "fileRoot", "fileMaxMiB"])
    assert.ok(!(field in state.config));
  assert.equal(state.channels.qq.bound, false);
  assert.equal(state.channels.weixin.bound, false);
  assert.equal(state.channels.qq.state, "stopped");
  assert.equal(state.channels.weixin.state, "stopped");
  if (process.platform === "win32") {
    assert.equal(state.startup.enabled, true);
    assert.equal(state.startup.mode, "codex");
    assert.deepEqual(state.startup.channels, []);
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
    const oldCLI = path.join(
      root,
      "old",
      process.platform === "win32" ? "codex.exe" : "codex",
    );
    const fixture = await config();
    fixture.weixin.permission = "read-only";
    fixture.weixin.groupPrompt = "旧预设";
    await save("config.json", { ...fixture, codexPath: oldCLI });
    const profile = path.join(root, "browser");
    b = await browser(browserBin, profile);
    await b.color("light");
    await b.navigate(url);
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
    await checkLayouts(b);
    await openView(b, "diagnostics");
    assert.equal(await b.js("$('#settingsAddress').textContent"), url);
    assert.equal(
      await b.js(`(async () => {
        let copied;
        Object.defineProperty(navigator, "clipboard", {
          configurable: true, value: { writeText: async value => { copied = value; } }
        });
        try {
          $("#copySettingsAddress").click();
          await Promise.resolve();
          return copied;
        } finally {
          delete navigator.clipboard;
        }
      })()`),
      url,
    );
    if (process.platform === "win32") {
      await checkBrowse(b);
      await b.js(
        `document.querySelector("[data-view=diagnostics]").click();true`,
      );
      for (const mode of ["login", "manual", "codex"]) {
        await b.js(`(() => {
          const select = document.querySelector("#startupMode");
          select.value = "${mode}";
          select.dispatchEvent(new Event("change"));
          return true;
        })()`);
        await until(() => b.js("document.querySelector('#askDialog').open"));
        await b.js("document.querySelector('#askYes').click();true");
        await until(() =>
          b.js(
            `!state.busy && document.querySelector("#startupMode").value === "${mode}"`,
          ),
        );
        const { startup } = (await api(origin, "state", {})).data;
        assert.equal(startup.enabled, mode !== "manual");
        assert.equal(startup.mode, mode === "codex" ? "codex" : undefined);
        assert.deepEqual(startup.channels, []);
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
    await openView(b, "dot");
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
    await openView(b, "groups");
    assert.deepEqual(
      await b.js(`(() => {
        const prompt = field("qq-groupPrompt");
        const change = value => {
          prompt.value = value;
          prompt.dispatchEvent(new Event("input", {bubbles:true}));
          return prompt.checkValidity();
        };
        const checks = [change("🌟".repeat(2001)), change("🌟".repeat(2000)), change("群助理")];
        $("[data-group-switch=weixin]").click();
        if (prompt.getClientRects().length || field("weixin-groupPrompt") ||
            "groupPrompt" in readFields().weixin || !$("[data-group-switch=qq]").classList.contains("changed"))
          return "wrong group profile";
        $("[data-group-switch=qq]").click();
        return [...checks, state.changes, field("qq-prompt").value, prompt.value];
      })()`),
      [false, true, true, ["groups"], "", "群助理"],
    );
    assert.equal(
      await b.js("field('groupPermission').value"),
      "workspace-write",
    );
    await b.js(`field('groupPermission').value="danger-full-access";
      field('groupPermission').dispatchEvent(new Event('change',{bubbles:true}));
      document.querySelector('#save').click();true;`);
    await until(() => b.js("document.querySelector('#askDialog').open"));
    assert.match(
      await b.js("document.querySelector('#askDialog').textContent"),
      /所有群成员/,
    );
    await b.js("document.querySelector('#askNo').click();true");
    await until(() => b.js("!document.querySelector('#save').disabled"));
    await b.js(`field('groupPermission').value="workspace-write";
      field('groupPermission').dispatchEvent(new Event('change',{bubbles:true}));true;`);
    await b.js(`document.querySelector('#addGroup').click();
      document.querySelector('[data-group=id]').value='group-test';
      document.querySelector('[data-group=alias]').value='fixture';
      document.querySelector('[data-group=alias]').dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('#save').click();true;`);
    assert.equal(
      await b.js("document.querySelector('#askDialog').open"),
      false,
      "Saving an alias should not require a permission grant",
    );
    await until(() =>
      b.js(
        "document.querySelector('#save').disabled && !document.querySelector('#addGroup').disabled",
      ),
    );
    assert.deepEqual((await api(origin, "state", {})).data.config.qq.groups, [
      { id: "group-test", alias: "fixture" },
    ]);
    assert.equal((await config()).codexPath, oldCLI);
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
      (await api(origin, "state", {})).data.config.weixin.permission,
      "read-only",
    );
    await b.js(`permission.value='read-only';
document.querySelector('[name="weixin-prompt"]').value='示例身份';
document.querySelector('[name="weixin-effort"]').value='low';
document.querySelector('[data-view="runtime"]').click();
const smokeTimeout=document.querySelector('[name="turnTimeoutMinutes"]');smokeTimeout.value='47';smokeTimeout.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#save').click();true;`);
    await until(
      async () =>
        (await api(origin, "state", {})).data.config.turnTimeoutMinutes === 47,
    );
    const saved = (await api(origin, "state", {})).data.config;
    assert.equal(saved.weixin.prompt, "示例身份");
    assert.equal(saved.qq.groupPrompt, "群助理");
    assert.ok(!("groupPrompt" in saved.weixin));
    assert.equal((await config()).weixin.groupPrompt, "旧预设");
    assert.equal(saved.weixin.effort, "low");
    // Prepare a synthetic local binding and enable the real listener from the GUI.
    // All child fetches are intercepted by the offline preloader above.
    const workspace = path.join(root, "project");
    await mkdir(workspace);
    await save("config.json", {
      ...(await config()),
      workspace,
      codexPath: "",
    });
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
    await checkApprovals(b, origin);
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
    assert.equal((await api(origin, "state", {})).data.dot.configured, false);
    await b.js("document.querySelector('[data-view=overview]').click();true");
    await b.js(
      "document.querySelector('[data-channel=weixin] [data-main]').click();true",
    );
    await until(
      async () =>
        (await api(origin, "state", {})).data.channels.weixin.state ===
        "running",
    );
    if (process.platform === "win32") {
      await until(async () =>
        (await api(origin, "state", {})).data.startup.channels.includes(
          "weixin",
        ),
      );
      assert.match(
        await readFile(
          path.join(home, "startup-fixture", "Codex IM Listener.vbs"),
          "utf16le",
        ),
        /--login/,
      );
    }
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
    b = await browser(browserBin, profile);
    await b.navigate(url);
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
      const result = (await api(origin, "state", {})).data;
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
      "Direct browser flow: configured a fixture, closed browser, offline /status was received and answered with no browser open, reopened same daemon, preserved setting, quit via confirmation.",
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
