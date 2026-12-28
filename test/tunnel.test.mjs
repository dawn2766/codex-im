import assert from "node:assert/strict";
import childProcess from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import streams from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import timers from "node:timers/promises";
import { ensureTunnelClient, startTunnel } from "../plugins/codex-im/src/tunnel.mjs";

const windows = process.platform === "win32";
const fake = {
  tunnelId: "tunnel_0123456789abcdef0123456789abcdef",
  key: "sk-fake-key-isolated-test-never-send-0123456789",
  url: "http://127.0.0.1:41001/mcp/secret-route",
};

// All file operations, downloads, spawned processes and sockets are in memory.
function fixture(t, options = {}) {
  const controller = new AbortController();
  const states = [];
  const children = [];
  const probes = [];
  const sleeps = [];
  const home = windows ? "C:\\Users\\fake" : "/home/fake";
  const noop = async () => {};
  const mock = (object, method, impl) => t.mock.method(object, method, impl);
  mock(os, "userInfo", () => ({ homedir: home }));
  mock(os, "tmpdir", () => home);
  mock(fs, "realpath", async (p) => p);
  mock(fs, "access", noop);
  mock(fs, "mkdir", noop);
  mock(fs, "mkdtemp", async (p) => p + "private");
  mock(fs, "rmdir", noop);
  mock(fs, "unlink", noop);
  mock(fs, "link", noop);
  mock(fs, "open", async () => { throw Error("unexpected file write"); });
  mock(fs, "lstat", async (p) => {
    const file = path.basename(p) === (windows ? "tunnel-client.exe" : "tunnel-client");
    if (file && options.missing) throw Object.assign(Error(), { code: "ENOENT" });
    return {
      isDirectory: () => !file,
      isFile: () => file,
      isSymbolicLink: () => !!options.link,
      uid: 0,
      mode: options.tampered ? 0o777 : 0o755,
      size: 26_949_120,
    };
  });
  mock(fs, "readFile", async () => options.base ?? "http://127.0.0.1:41234\n");
  mock(streams, "createReadStream", () => Readable.from([Buffer.of(1)]));
  mock(crypto, "createHash", () => ({
    update() {},
    digest: () => options.tampered ? "bad"
      : "c1a06b0ee0f6f5c50eef66069d97a1936188420717f20f9461e39d5f127932a4",
  }));
  mock(globalThis, "fetch", async () => ({ ok: true, body: [Buffer.of(1)] }));
  mock(childProcess, "spawn", (exe, args, spec) => {
    if (options.failSpawn) throw Error(spec.env.CONTROL_PLANE_API_KEY + spec.env.MCP_SERVER_URL);
    const child = new EventEmitter();
    child.pid = 100 + children.length;
    child.kill = () => {
      child.signalCode = "SIGTERM";
      child.emit("close");
    };
    children.push({ child, exe, args, spec });
    if (options.crash) queueMicrotask(() => {
      child.exitCode = 1;
      child.emit("close");
    });
    return child;
  });
  mock(http, "request", (url, opts, respond) => {
    const req = new EventEmitter();
    probes.push({ url, opts });
    const step = options.steps?.[sleeps.length] || {};
    const poll = url.endsWith("/health/control-plane");
    const body = poll ? JSON.stringify({
      schema_version: 1,
      component: "control-plane",
      state: step.state || "polling",
      status: step.fail ? "degraded" : "ok",
      details: {
        http_status: step.fail,
        last_success: step.pending ? null : "2026-12-10T00:00:00Z",
        consecutive_failures: step.fail ? 1 : 0,
      },
    }) : "ready";
    const stream = Readable.from([Buffer.from(body)]);
    stream.statusCode = poll ? 200 : (step.status || 200);
    req.end = () => queueMicrotask(() => respond(stream));
    return req;
  });
  mock(timers, "setTimeout", async (delay) => {
    sleeps.push(delay);
    if (sleeps.length >= (options.stopAt || 1)) controller.abort();
  });
  const run = (overrides = {}) => startTunnel({
    ...fake,
    signal: controller.signal,
    onState: (s) => states.push(s),
    ...overrides,
  });
  return { run, states, children, probes, sleeps, controller };
}

test("requires literal loopback HTTP, valid tunnel ID and a runtime credential", async (t) => {
  const f = fixture(t);
  for (const url of [
    "http://localhost:45000/mcp", "http://127.0.0.1:12@evil.test/mcp",
    "http://127.0.0.1:99999/mcp", "http://127.0.0.1:12/mcp?key=123",
    "http://127.0.0.1:12/mcp,channel=other", "http://127.0.0.1:12/../mcp",
  ]) await assert.rejects(f.run({ url }), /参数无效/);
  await assert.rejects(f.run({ key: fake.key.replace("fake", "admin") }), /参数无效/);
  await assert.rejects(f.run({ key: "invalid-key" }), /参数无效/);
  await assert.rejects(f.run({ tunnelId: "" }), /参数无效/);
  assert.equal(f.children.length, 0);
});

test("rejects untrusted executables without running, replacing or downloading", async (t) => {
  const f = fixture(t, { tampered: true });
  await assert.rejects(ensureTunnelClient(), /官方/);
  await assert.rejects(f.run(), /隧道启动失败/);
  assert.deepEqual(f.states, ["starting", "error"]);
  assert.equal(f.children.length, 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("rejects a linked Windows installation directory", { skip: !windows }, async (t) => {
  const f = fixture(t, { link: true });
  await assert.rejects(f.run(), /隧道启动失败/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(f.children.length, 0);
});

test("rejects a truncated Windows release before writing a file", { skip: !windows }, async (t) => {
  const f = fixture(t, { missing: true });
  await assert.rejects(f.run(), /隧道启动失败/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fs.open.mock.callCount(), 0);
  assert.equal(f.children.length, 0);
});

test("runs hidden and waits for readiness plus a successful poll before reporting ready", async (t) => {
  const f = fixture(t, {
    steps: [{ pending: true }, { status: 503 }, {}, { fail: 500 }, {}],
    stopAt: 5,
  });
  const listeners = process.listenerCount("exit");
  await f.run();
  assert.deepEqual(f.states, ["starting", "retrying", "ready", "retrying", "ready", "stopped"]);
  assert.equal(f.children.length, 1);
  const { exe, args, spec, child } = f.children[0];
  assert(path.isAbsolute(exe));
  if (windows) assert(exe.startsWith("C:\\Users\\fake\\AppData\\Local\\"));
  assert.deepEqual(args, ["run"]);
  assert.equal(spec.stdio, "ignore");
  assert.equal(spec.shell, false);
  assert.equal(spec.windowsHide, true);
  assert.equal(spec.env.PATH, undefined);
  assert.equal(spec.env.OPENAI_API_KEY, undefined);
  assert.equal(spec.env.CONTROL_PLANE_API_KEY, fake.key);
  assert.equal(spec.env.MCP_SERVER_URL, fake.url);
  assert.equal(spec.env.HEALTH_LISTEN_ADDR, "127.0.0.1:0");
  assert.equal(spec.env.ADMIN_UI_ENABLED, "false");
  assert(f.probes.every(p => p.opts.agent === false && p.url.startsWith("http://127.0.0.1:41234/")));
  assert(f.probes.some(p => p.url.endsWith("/readyz")));
  assert.equal(child.signalCode, "SIGTERM");
  assert.equal(process.listenerCount("exit"), listeners);
  assert.equal(fs.rmdir.mock.callCount(), 1);
});

test("auth failures stop, without retries or exposing credentials", async (t) => {
  const f = fixture(t, { steps: [{ fail: 403 }] });
  await f.run();
  assert.deepEqual(f.states, ["starting", "unauthorized"]);
  assert.equal(f.sleeps.length, 0);
  assert.equal(f.children[0].child.signalCode, "SIGTERM");
});

test("never exposes raw child launch errors, URL tokens or credentials", async (t) => {
  const f = fixture(t, { failSpawn: true });
  await assert.rejects(f.run(), (err) => {
    assert.doesNotMatch(String(err.stack), /sk-fake|secret-route|127\.0\.0\.1/);
    return true;
  });
  assert.deepEqual(f.states, ["starting", "error"]);
  assert.equal(fs.rmdir.mock.callCount(), 1);
});

test("a stopped poller can retain its last success without being ready", async (t) => {
  const f = fixture(t, { steps: [{ state: "stopped" }] });
  await f.run();
  assert(!f.states.includes("ready"));
});

test("never follows a non-loopback health URL", async (t) => {
  const f = fixture(t, { base: "http://external.test:1234" });
  await f.run();
  assert.equal(f.probes.length, 0);
  assert(!f.states.includes("ready"));
});

test("child crashes use bounded backoff with no orphaned listeners", async (t) => {
  const f = fixture(t, { crash: true, stopAt: 8 });
  const listeners = process.listenerCount("exit");
  await f.run();
  assert.deepEqual(f.sleeps, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.equal(process.listenerCount("exit"), listeners);
  assert.equal(f.children.length, 8);
  assert.equal(f.states.at(-1), "stopped");
});

test("pre-aborted calls do not spawn or download", async (t) => {
  const f = fixture(t);
  f.controller.abort();
  await f.run();
  assert.deepEqual(f.states, ["stopped"]);
  assert.equal(f.children.length, 0);
  assert.equal(fetch.mock.callCount(), 0);
});
