import test from "node:test";
import assert from "node:assert/strict";
import { get } from "node:http";
import { openHttp } from "../plugins/codex-im/desktop/http.mjs";
import { createPicker } from "../plugins/codex-im/desktop/browse.mjs";

async function example(t, overrides = {}, port = 0) {
  const calls = [];
  const actions = new Proxy(overrides, {
    get(target, k) {
      if (Object.hasOwn(target, k)) return target[k];
      return async (b) => {
        calls.push([k, b]);
        return { ok: true };
      };
    },
  });
  const app = await openHttp({
    actions,
    port,
    load: async (p) => "[fixture]" + p,
  });
  t.after(() => app.close());
  const { origin } = app;
  const request = async (name, body = {}, headers = {}, signal) =>
    fetch(origin + "/api/" + name, {
      method: "POST",
      signal,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Codex-IM": "1",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  return { origin, request, calls, temporaryPort: app.temporaryPort };
}
test("settings open directly at the loopback root without login or cookies", async (t) => {
  const w = await example(t);
  assert.match(w.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const page = await fetch(w.origin);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "[fixture]ui/index.html");
  assert.equal(page.headers.has("set-cookie"), false);
  assert.match(
    page.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(page.headers.get("cache-control"), "no-store");
  const legacy = await fetch(w.origin + "/open#old-link");
  assert.equal(legacy.redirected, true);
  assert.equal(legacy.url, w.origin + "/");
  assert.equal((await w.request("login")).status, 404);
  const state = await w.request("state", {}, {
    "Sec-Fetch-Site": "same-origin",
  });
  assert.equal(state.status, 200);
  assert.equal(state.headers.has("set-cookie"), false);
  assert.deepEqual(w.calls, [["state", {}]]);
});

test("settings use the preferred port and report a temporary port on conflict", async (t) => {
  const probe = await openHttp({ port: 0, actions: {} });
  const port = Number(new URL(probe.origin).port);
  await probe.close();
  const first = await example(t, {}, port);
  assert.equal(first.origin, probe.origin);
  assert.equal(first.temporaryPort, false);
  const other = await example(t, {}, port);
  assert.equal(other.temporaryPort, true);
  assert.match(other.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(other.origin, first.origin);
  const cross = await other.request("state", {}, { Origin: first.origin });
  assert.equal(cross.status, 403);
  assert.equal((await other.request("state")).status, 200);
  assert.deepEqual(first.calls, []);
  assert.deepEqual(other.calls, [["state", {}]]);
});

test("Dot saves dual notifications only for two different authorized DMs", async (t) => {
  const w = await example(t);
  const body = {
    revision: "v1",
    tunnelId: "tunnel_testfixture",
    key: "",
    push: "both",
    channels: ["weixin", "qq"],
    allowCloudflareDns: false,
  };
  for (const channels of [["qq"], ["weixin"], ["qq", "qq"]]) {
    const result = await w.request("dot", { ...body, channels });
    assert.equal(result.status, 400);
  }
  assert.equal((await w.request("dot", body)).status, 200);
  assert.deepEqual(w.calls, [["dot", body]]);
});
test("only the bound Host and same-origin JSON actions reach handlers", async (t) => {
  const w = await example(t);
  const status = await new Promise((resolve, reject) => {
    get(w.origin, { headers: { Host: "other.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(status, 403);
  for (const headers of [
    { Origin: "" },
    { Origin: "null" },
    { Origin: "https://other.invalid" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
    { "X-Codex-IM": "" },
    { "X-Codex-IM": "0" },
  ]) {
    assert.equal((await w.request("quit", {}, headers)).status, 403);
  }
  const text = await w.request("quit", {}, { "Content-Type": "text/plain" });
  assert.equal(text.status, 415);
  assert.equal((await fetch(w.origin + "/api/quit")).status, 404);
  assert.deepEqual(w.calls, []);
});

test("the API rejects unknown actions and malformed settings before dispatch", async (t) => {
  const w = await example(t);
  for (const [name, body] of [
    ["stop", { channel: "sms" }],
    ["startup", { mode: "auto" }],
    ["startup", { mode: "manual", enabled: true }],
    ["unbind", { channel: "qq", extra: true }],
    ["answer", { value: "x".repeat(1000) }],
    ["pair", { channel: "qq", replace: "false" }],
    ["browse", { kind: "anything" }],
    ["models", { codexPath: "untrusted" }],
    [
      "config",
      { revision: "a", config: {}, restart: ["unknown"], allowFull: true },
    ],
    [
      "config",
      { revision: "a", config: {}, restart: ["qq"], allowFull: "true" },
    ],
    [
      "config",
      {
        revision: "a",
        config: {},
        restart: [],
        allowFull: false,
        confirmApprovals: "yes",
      },
    ],
  ]) {
    assert.equal((await w.request(name, body)).status, 400, name);
  }
  assert.equal((await w.request("other")).status, 404);
  assert.deepEqual(w.calls, []);
  const valid = [
    [
      "config",
      {
        revision: "a",
        config: { weixin: { allowApprovals: true } },
        restart: ["weixin"],
        allowFull: false,
        confirmApprovals: ["weixin"],
      },
    ],
    ["browse", { kind: "workspace" }],
    ["start", { channel: "qq" }],
    ["models", {}],
    ["startup", { mode: "codex" }],
    ["quit", {}],
  ];
  for (const [name, body] of valid)
    assert.equal((await w.request(name, body)).status, 200, name);
  assert.deepEqual(w.calls, valid);
});
test("cancelling browse disconnects only that dialog and keeps settings responsive", { timeout: 5000 }, async (t) => {
  const opened = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const w = await example(t, {
    async browse({ kind }, signal) {
      signal.addEventListener("abort", () => closed.resolve(), { once: true });
      opened.resolve(kind);
      await closed.promise;
    },
  });
  const tab = new AbortController();
  const pending = w.request("browse", { kind: "workspace" }, {}, tab.signal);
  assert.equal(await opened.promise, "workspace");
  assert.equal((await w.request("state")).status, 200);
  tab.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await closed.promise;
  assert.equal((await w.request("state")).status, 200);
});
test("static control-room files have explicit paths and MIME types", async (t) => {
  const w = await example(t);
  for (const [name, type] of [
    ["app.js", "text/javascript"],
    ["app.css", "text/css"],
    ["codex-im-69ceac2d.png", "image/png"],
  ]) {
    const r = await fetch(w.origin + "/" + name);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), new RegExp(type));
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  }
  assert.equal((await fetch(w.origin + "/config.json")).status, 404);
  assert.equal((await fetch(w.origin + "/signin.js")).status, 404);
});
test("picker uses fixed OS dialogs, does not write settings, permits cancel and a portable text fallback", async () => {
  let called = 0;
  const picker = createPicker({
    platform: "win32",
    run: async (exe, args, opts) => {
      assert.match(exe, /powershell\.exe$/i);
      assert.ok(args.includes("-STA"));
      assert.equal(opts.windowsHide, true);
      called++;
      return { stdout: "" };
    },
  });
  assert.deepEqual(await picker({ kind: "workspace" }), { path: "" });
  await assert.rejects(picker({ kind: "else" }));
  assert.equal(called, 1);
  assert.deepEqual(
    await createPicker({ platform: "linux" })({ kind: "workspace" }),
    { path: "", manual: true },
  );
});
