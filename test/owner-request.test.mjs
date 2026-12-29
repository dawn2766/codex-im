import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { file, readJSON, save } from "../plugins/codex-im/src/config.mjs";
import {
  askOwner,
  listenOwner,
} from "../plugins/codex-im/src/owner-request.mjs";

const question = { kind: "question", text: "选择文件夹\n📁" };
const confirm = { kind: "confirm", text: "创建文件夹？" };
async function setup(t) {
  const previous = process.env.CODEX_IM_HOME;
  const dir = await mkdtemp(path.join(os.tmpdir(), "codex-im-owner-"));
  process.env.CODEX_IM_HOME = dir;
  const stop = new AbortController();
  const listeners = [];
  t.after(async () => {
    stop.abort();
    await Promise.all(listeners.map((close) => close()));
    if (previous === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = previous;
    await rm(dir, { recursive: true, force: true });
  });
  return {
    dir,
    stop,
    async start(name, handler) {
      const close = await listenOwner(name, handler, stop.signal);
      listeners.push(close);
      return close;
    },
  };
}

test("desktop process can ask and confirm only through the selected owner listener", async (t) => {
  const { dir, start } = await setup(t);
  const received = [];
  const answer = { status: "answered", answer: "私密答案 📂" };
  const close = await start("qq", (input) => {
    received.push(["qq", input]);
    return answer;
  });
  await start("weixin", (input) => {
    received.push(["weixin", input]);
    return { status: "approved" };
  });
  const module = new URL(
    "../plugins/codex-im/src/owner-request.mjs",
    import.meta.url,
  );
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import {askOwner} from " +
        JSON.stringify(module.href) +
        ";" +
        "console.log(JSON.stringify(await askOwner('qq', " +
        JSON.stringify(question) +
        ")));",
    ],
    { timeout: 15_000 },
  );
  assert.deepEqual(JSON.parse(stdout), answer);
  assert.deepEqual(await askOwner("weixin", confirm), { status: "approved" });
  assert.deepEqual(received, [
    ["qq", question],
    ["weixin", confirm],
  ]);
  assert.deepEqual((await readdir(dir)).sort(), [
    "qq.owner.json",
    "weixin.owner.json",
  ]);
  for (const entry of await readdir(dir)) {
    assert.doesNotMatch(await readFile(file(entry), "utf8"), /文件夹|私密答案/);
    if (process.platform !== "win32")
      assert.equal((await stat(file(entry))).mode & 0o077, 0);
  }
  const qq = await readJSON("qq.owner.json");
  const weixin = await readJSON("weixin.owner.json");
  await save("qq.owner.json", { ...qq, key: weixin.key });
  await assert.rejects(askOwner("qq", confirm));
  assert.equal(received.length, 2);
  await close();
  await assert.rejects(askOwner("qq", question), /unavailable/);
  assert.deepEqual(await readdir(dir), ["weixin.owner.json"]);
});

test(
  "client cancellation, deadline and listener shutdown stop pending questions",
  { timeout: 20_000 },
  async (t) => {
    const { start, stop, dir } = await setup(t);
    let active;
    const close = await start("weixin", (_, signal) => {
      active.resolve();
      return new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          active.done.resolve();
          resolve({ status: "cancelled" });
        });
      });
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const source of ["client", "timeout", "listener"]) {
      active = { ...Promise.withResolvers(), done: Promise.withResolvers() };
      const client = new AbortController();
      const rejection = assert.rejects(
        askOwner("weixin", question, { signal: client.signal }),
        source === "client" ? { name: "AbortError" } : /disconnected/,
      );
      await active.promise;
      if (source === "client") client.abort();
      else if (source === "timeout") t.mock.timers.tick(6 * 60_000);
      else stop.abort();
      await Promise.all([rejection, active.done.promise]);
    }
    await close();
    assert.deepEqual(await readdir(dir), []);
  },
);

test("invalid, cancelled and mismatched requests fail closed", async (t) => {
  const { start } = await setup(t);
  let calls = 0;
  await start("qq", () => {
    calls++;
    if (calls === 1) return { status: "approved" };
    if (calls === 2) throw Error("private error");
    return { status: "declined" };
  });
  await assert.rejects(askOwner("group", confirm));
  await assert.rejects(askOwner("qq", { kind: "approve", text: "yes" }));
  await assert.rejects(askOwner("qq", { ...confirm, text: "   " }));
  await assert.rejects(
    askOwner("qq", confirm, { signal: AbortSignal.abort() }),
  );
  assert.equal(calls, 0);
  await assert.rejects(askOwner("qq", question), /disconnected/);
  await assert.rejects(askOwner("qq", confirm), /disconnected/);
  assert.deepEqual(await askOwner("qq", confirm), { status: "declined" });
});
