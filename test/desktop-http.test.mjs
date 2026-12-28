import test from "node:test";
import assert from "node:assert/strict";
import { openHttp } from "../plugins/codex-im/desktop/http.mjs";
import { createPicker } from "../plugins/codex-im/desktop/browse.mjs";
async function example(t) {
  let clock = 100000,
    calls = [];
  const actions = new Proxy(
    {},
    {
      get(_t, k) {
        return async (b) => {
          calls.push([k, b]);
          return { ok: true };
        };
      },
    },
  );
  const app = await openHttp({
    actions,
    now: () => clock,
    load: async (p) => "[fixture]" + p,
  });
  t.after(() => app.close());
  const { origin } = app;
  const request = async (name, body = {}, headers = {}) =>
    fetch(origin + "/api/" + name, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Codex-IM": "1",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const issue = async () => {
    const url = new URL(app.mintURL());
    assert.equal(url.pathname, "/open");
    const ticket = url.hash.slice(1);
    const res = await request("login", { ticket });
    assert.equal(res.status, 200);
    const { csrf } = await res.json();
    const cookie = res.headers.get("set-cookie");
    return {
      ticket,
      cookie,
      csrf,
      headers: { cookie: cookie.split(";")[0], "X-Codex-IM-CSRF": csrf },
    };
  };
  return { app, origin, request, issue, calls, advance: (n) => (clock += n) };
}
test("launcher tickets issue one host-only HTTP-only session and remove the key from the URL before fetching", async (t) => {
  const w = await example(t);
  const anon = await fetch(w.origin);
  assert.match(await anon.text(), /signin\.js/);
  assert.match(
    anon.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(anon.headers.get("cache-control"), "no-store");
  const { ticket, cookie, headers: auth } = await w.issue();
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.doesNotMatch(cookie, /Domain=/i);
  assert.equal((await w.request("login", { ticket })).status, 401);
  assert.equal(
    (await w.request("state", {}, { cookie: cookie.split(";")[0] })).status,
    401,
  );
  assert.match(
    await (await fetch(w.origin, { headers: auth })).text(),
    /ui\/index\.html/,
  );
  assert.match(
    await (await fetch(w.origin + "/open", { headers: auth })).text(),
    /signin\.js/,
  );
  assert.equal((await w.request("state", {}, auth)).status, 200);
  assert.deepEqual(w.calls, [["state", {}]]);
});
test("Dot saves dual notifications only for two different authorized DMs", async (t) => {
  const w = await example(t);
  const { headers } = await w.issue();
  const body = {
    revision: "v1",
    tunnelId: "tunnel_testfixture",
    key: "",
    push: "both",
    channels: ["weixin", "qq"],
    allowCloudflareDns: false,
  };
  for (const channels of [["qq"], ["weixin"], ["qq", "qq"]]) {
    const result = await w.request("dot", { ...body, channels }, headers);
    assert.equal(result.status, 400);
  }
  assert.equal((await w.request("dot", body, headers)).status, 200);
  assert.deepEqual(w.calls, [["dot", body]]);
});
test("expired tickets/sessions require opening shortcut again and never call handlers", async (t) => {
  const w = await example(t),
    ticket = new URL(w.app.mintURL()).hash.slice(1);
  w.advance(60001);
  assert.equal((await w.request("login", { ticket })).status, 401);
  const { cookie } = await w.issue();
  w.advance(8 * 60 * 60 * 1000 + 1);
  assert.equal(
    (await w.request("state", {}, { cookie: cookie.split(";")[0] })).status,
    401,
  );
  assert.deepEqual(w.calls, []);
});
test("only authenticated, same-origin JSON actions are routed; reads cannot change state", async (t) => {
  const w = await example(t),
    h = (await w.issue()).headers;
  for (const [name, body, headers, status] of [
    ["state", {}, {}, 401],
    ["state", {}, { ...h, Origin: "null" }, 403],
    ["state", {}, { ...h, "Sec-Fetch-Site": "cross-site" }, 403],
    ["state", {}, { ...h, "Content-Type": "text/plain" }, 415],
    ["state", {}, { ...h, "X-Codex-IM": "" }, 403],
    ["stop", { channel: "sms" }, h, 400],
    ["startup", { mode: "auto" }, h, 400],
    ["startup", { mode: "manual", enabled: true }, h, 400],
    ["unbind", { channel: "qq", extra: true }, h, 400],
    ["answer", { value: "x".repeat(1000) }, h, 400],
    ["pair", { channel: "qq", replace: "false" }, h, 400],
    ["browse", { kind: "anything" }, h, 400],
    ["models", { codexPath: "untrusted" }, h, 400],
    [
      "config",
      { revision: "a", config: {}, restart: ["unknown"], allowFull: true },
      h,
      400,
    ],
    [
      "config",
      { revision: "a", config: {}, restart: ["qq"], allowFull: "true" },
      h,
      400,
    ],
    ["other", {}, h, 404],
  ]) {
    assert.equal((await w.request(name, body, headers)).status, status, name);
  }
  assert.equal(
    (await fetch(w.origin + "/api/quit", { headers: h })).status,
    404,
  );
  assert.deepEqual(w.calls, []);
  assert.equal(
    (await w.request("browse", { kind: "workspace" }, h)).status,
    200,
  );
  assert.equal((await w.request("start", { channel: "qq" }, h)).status, 200);
  assert.equal((await w.request("models", {}, h)).status, 200);
  assert.equal((await w.request("startup", { mode: "codex" }, h)).status, 200);
  assert.equal((await w.request("quit", {}, h)).status, 200);
  assert.equal(w.calls.length, 5);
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
