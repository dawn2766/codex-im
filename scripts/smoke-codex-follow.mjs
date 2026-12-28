// Windows desktop-only acceptance. The test never exits the user's Codex:
// the observer and tiny off-screen hosts share a unique product name.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  readdir,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { compileWatcher } from "../plugins/codex-im/desktop/follow.mjs";
import { isRunning, stopControl } from "../plugins/codex-im/desktop/launch.mjs";
import { save } from "../plugins/codex-im/src/config.mjs";

if (process.platform !== "win32") process.exit(0);
const exec = promisify(execFile);
const root = await mkdtemp(path.join(os.tmpdir(), "codex-im-follow-test-"));
process.env.CODEX_IM_HOME = root;
const id = randomUUID();
const desktop = new URL("../plugins/codex-im/desktop/", import.meta.url);
const launcher = fileURLToPath(new URL("launch.mjs", desktop));
const watcher = path.join(root, "Follow.exe");
const host = path.join(root, "ChatGPT.exe");
const children = [];
function run(exe, args = []) {
  const p = spawn(exe, args, {
    cwd: root,
    windowsHide: exe !== host,
    stdio: ["pipe", "pipe", "ignore"],
  });
  children.push(p);
  p.stdin.on("error", () => {});
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("No readiness signal from " + exe)),
      8000,
    );
    p.stdout.once("data", () => {
      clearTimeout(timer);
      resolve(p);
    });
    p.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Exited before ready"));
    });
    p.once("error", reject);
  });
}
async function waitFor(expected) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await isRunning()) === expected) return;
    } catch (e) {
      // The singleton may close between the connection and the signed reply.
      if (expected) throw e;
    }
    await pause(150);
  }
  assert.fail(expected ? "Missed desktop launch" : "Manager outlived desktop");
}
const stop = () =>
  exec(watcher, [id], { cwd: root, windowsHide: true, timeout: 12000 });
let helper;
// Relocating an installed plugin or changing its C# must replace the listener
// even if an older instance is still active. Use an intentionally slow launcher.
async function verifyUpgrade(source) {
  const log = path.join(root, "events.txt");
  const events = () => readFile(log, "utf8").catch(() => "");
  async function expectLast(line) {
    for (let i = 0; i < 80; i++) {
      if ((await events()).trimEnd().endsWith(line)) return;
      await pause(70);
    }
    assert.fail("Expected " + line + " after " + (await events()));
  }
  async function install(version) {
    const base = path.join(root, version, "desktop");
    await mkdir(path.join(base, "windows"), { recursive: true });
    await mkdir(path.join(base, "../src"));
    const config = new URL("../src/config.mjs", desktop);
    await writeFile(
      path.join(base, "../src/config.mjs"),
      'export * from "' + config.href + '";',
    );
    await writeFile(
      path.join(base, "windows/Follow.cs"),
      await readFile(source),
    );
    await writeFile(
      path.join(base, "follow.mjs"),
      await readFile(new URL("follow.mjs", desktop)),
    );
    await writeFile(
      path.join(base, "launch.mjs"),
      [
        'import {appendFileSync} from "node:fs";',
        "const line = " + JSON.stringify(version) + " + process.argv[2];",
        'appendFileSync("events.txt", line + "\\n");',
        'if (line.endsWith("exit")) await new Promise(r => setTimeout(r, 900));',
        'appendFileSync("events.txt", line + "-done\\n");',
      ].join("\n"),
    );
    helper = (await import(pathToFileURL(path.join(base, "follow.mjs"))))
      .followCodex;
    await helper(true);
    return base;
  }
  await install("old");
  const first = await run(host);
  await expectLast("old--codex-open-done");
  const base = await install("new");
  const cache = async () =>
    JSON.parse(await readFile(path.join(root, "desktop-follow.json")));
  const firstId = await cache();
  await writeFile(path.join(base, "windows/Follow.cs"), "\n// version change", {
    flag: "a",
  });
  await helper(true);
  assert.notEqual(await cache(), firstId);
  first.stdin.end();
  await expectLast("new--codex-exit");
  const restart = await run(host);
  await expectLast("new--codex-open-done");
  restart.stdin.end();
  await expectLast("new--codex-exit");
  await helper(false, { drain: true });
  assert.deepEqual((await events()).trim().split("\n"), [
    "old--codex-open",
    "old--codex-open-done",
    "new--codex-exit",
    "new--codex-exit-done",
    "new--codex-open",
    "new--codex-open-done",
    "new--codex-exit",
    "new--codex-exit-done",
  ]);
  assert.equal(
    (await readdir(root)).filter((n) => /^desktop-follow-.*\.exe$/.test(n))
      .length,
    1,
  );
}
try {
  const source = path.join(root, "Follow.cs");
  const fake = path.join(root, "Fixture.cs");
  await writeFile(
    source,
    (await readFile(new URL("windows/Follow.cs", desktop), "utf8")).replace(
      'ProductName != "Codex"',
      'ProductName != "' + id + '"',
    ),
  );
  await writeFile(
    fake,
    `using System;
using System.Windows.Forms;
[assembly: System.Reflection.AssemblyProduct("${id}")]
class Host : Form {
  static void Main() {
    var form = new Host();
    form.StartPosition = FormStartPosition.Manual;
    form.Left = -30000; form.Top = -30000;
    form.Shown += (o, e) => {
      Console.WriteLine("ready");
      System.Threading.ThreadPool.QueueUserWorkItem(delegate {
        Console.ReadLine();
        form.BeginInvoke((Action)form.Close);
      });
    };
    Application.Run(form);
  }
}`,
  );
  await Promise.all([
    compileWatcher(source, watcher),
    compileWatcher(fake, host),
  ]);
  // Deliberately stale scope: a real account can never be started.
  await save("desktop-login.json", {
    version: 1,
    enabled: true,
    mode: "codex",
    channels: { qq: "fixture" },
  });
  const watch = [id, process.execPath, launcher, "resume"];
  await run(watcher, watch);
  assert.equal(await isRunning(), false);
  const first = await run(host);
  await waitFor(true);
  await exec(watcher, watch, { windowsHide: true, timeout: 3000 });
  const second = await run(host);
  await pause(200);
  first.stdin.end();
  await pause(1100);
  assert.equal(await isRunning(), true);
  second.stdin.end();
  await waitFor(false);
  await stop();
  const before = await run(host);
  await run(watcher, watch);
  await waitFor(true);
  await stop();
  before.stdin.end();
  await pause(700);
  assert.equal(
    await isRunning(),
    true,
    "Disabling keeps active listeners running",
  );
  await verifyUpgrade(source);
  console.log(
    "PASS: Shell launch, two hosts, duplicate suppression, last exit, startup detection, opt-out, rapid restart, plugin relocation and cache replacement.",
  );
} finally {
  await helper?.(false, { drain: true }).catch(() => {});
  await stop().catch(() => {});
  for (const p of children) if (p.exitCode === null) p.kill();
  await stopControl();
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
