// Only explicitly started channels run. A managed worker inherits no console; dying
// with its IPC parent prevents orphaned listeners. Foreground CLI owners are never killed.
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  readFile,
  unlink,
  mkdir,
  appendFile,
  stat,
  rename,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { channelName, channels, file } from "../src/config.mjs";
import { status as configurationStatus } from "../src/services.mjs";
import { listenerFootprint } from "./startup.mjs";

const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const events = new Set([
  "starting",
  "started",
  "stopped",
  "external",
  "retrying",
  "error",
  "forced-stop",
]);
const publicError = (msg) => Object.assign(Error(msg), { publicMessage: msg });
async function lockInfo(name) {
  try {
    const raw = await readFile(file(name + ".lock"), "utf8");
    const m = /^codex-im-desktop\/1 (\d+) ([a-f0-9-]{36})$/.exec(raw);
    if (!m) return { external: true };
    let dead = false;
    try {
      process.kill(Number(m[1]), 0);
    } catch (e) {
      dead = e.code === "ESRCH";
    }
    return { managed: true, dead, token: m[2], pid: Number(m[1]) };
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
const cleanupQueue = new Map();
function reap(name, id) {
  channelName(name);
  const result = (cleanupQueue.get(name) || Promise.resolve()).then(() =>
    reapOne(name, id),
  );
  cleanupQueue.set(
    name,
    result.catch(() => {}),
  );
  return result;
}
export const reapDeadDesktopLock = (name) => reap(name);
async function reapOne(name, id) {
  const lock = await lockInfo(name);
  if (lock?.managed && lock.dead && (!id || lock.token === id)) {
    // One broker per home; all other writers only acquire this file exclusively.
    await unlink(file(name + ".lock")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    return true;
  }
  return !lock;
}
let logTail = Promise.resolve();
function log(channel, event) {
  if (!channels.includes(channel) || !events.has(event)) return;
  logTail = logTail
    .then(async () => {
      const loc = file("desktop-events.log");
      await mkdir(path.dirname(loc), { recursive: true, mode: 0o700 });
      const s = await stat(loc).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (s?.size >= 32768)
        await rename(loc, file("desktop-events.previous.log"));
      await appendFile(
        loc,
        new Date().toISOString() + " " + channel + " " + event + "\n",
        { mode: 0o600 },
      );
    })
    .catch(() => {}); // Do not stop a healthy listener on a logging failure.
}
export async function recentEvents() {
  try {
    const data = await readFile(file("desktop-events.log"), "utf8");
    return data
      .split("\n")
      .slice(-13)
      .filter((s) =>
        /^[\dT:.Z-]{24} (?:qq|weixin) (?:starting|started|stopped|external|retrying|error|forced-stop)$/.test(
          s,
        ),
      );
  } catch {
    return [];
  }
}
const descriptions = {
  starting: "Starting the local listener.",
  running:
    "Listener process is active. Phone delivery is not independently verified.",
  stopping: "Waiting for the listener to release the channel.",
  external:
    "This channel is locked outside this manager. Stop the other listener or setup first.",
  retrying: "Connection interrupted. Reconnecting.",
  error:
    "Listener stopped. Check binding, permissions, network and installation before restarting.",
};
function worker(name, id) {
  return fork(cli, ["listen", name, "--managed"], {
    env: { ...process.env, CODEX_IM_LISTENER_ID: id },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
    shell: false,
    execArgv: [],
  });
}
export function createSupervisor({
  spawnWorker = worker,
  check = configurationStatus,
  scope = listenerFootprint,
  backoff = [1000, 3000, 10000, 30000, 60000],
  stableMs = 120000,
  stopMs = 7000,
} = {}) {
  const records = new Map(
    channels.map((c) => [
      c,
      { state: "stopped", wanted: false, attempts: 0, tail: Promise.resolve() },
    ]),
  );
  let closed = false;
  function rec(c) {
    return records.get(channelName(c));
  }
  const serialized = (r, f) => {
    const result = r.tail.then(f);
    r.tail = result.catch(() => {});
    return result;
  };
  const mark = (r, name, state) => {
    r.state = state;
    log(name, state === "running" ? "started" : state);
  };
  async function status(name) {
    const r = rec(name);
    if (!r.child && !r.timer && !r.wanted) {
      const lock = await lockInfo(name);
      if (lock && !lock.dead)
        return { state: "external", detail: descriptions.external };
      if (r.state === "external") r.state = "stopped";
    }
    return {
      state: r.state,
      ...(r.state === "running" && r.dot ? { dot: r.dot } : {}),
      ...(r.state === "error" && r.repair
        ? {
            detail:
              "微信登录已过期，请在控制台重新绑定微信。 WeChat authorization expired. Pair this channel again.",
          }
        : descriptions[r.state]
          ? { detail: descriptions[r.state] }
          : {}),
    };
  }
  function begin(name, r, onReady) {
    const id = randomUUID();
    let cp;
    try {
      cp = spawnWorker(name, id);
    } catch {
      r.wanted = false;
      mark(r, name, "error");
      throw publicError(descriptions.error);
    }
    r.repair = false;
    r.dot = undefined;
    r.child = cp;
    mark(r, name, "starting");
    let readyAt = 0,
      external = false,
      done = false;
    r.exited = new Promise((resolve) => {
      const finish = async () => {
        if (done) return;
        done = true;
        // Only unlink an exact managed nonce after the original PID is gone.
        const cleared = await reap(name, id).catch(() => false);
        r.child = null;
        if (!r.wanted || closed) {
          mark(r, name, "stopped");
        } else if (external || !cleared) {
          r.wanted = false;
          mark(r, name, "external");
        } else if ((!readyAt && !r.attempts) || r.repair) {
          r.wanted = false;
          mark(r, name, "error");
        } else {
          // A gateway may still be offline when a replacement connects.
          // Only a stable READY session earns a fresh retry budget.
          if (readyAt && Date.now() - readyAt >= stableMs) r.attempts = 0;
          const wait = backoff[r.attempts++];
          if (wait === undefined) {
            r.wanted = false;
            mark(r, name, "error");
          } else {
            mark(r, name, "retrying");
            r.timer = setTimeout(() => {
              void serialized(r, async () => {
                r.timer = null;
                if (!r.wanted || closed) return;
                // A new process reads a fresh config. Never reconnect after
                // a binding, workspace or permission change without approval.
                if (
                  !r.scope ||
                  r.scope !== (await scope(name).catch(() => null))
                ) {
                  r.wanted = false;
                  mark(r, name, "error");
                  return;
                }
                if (!closed) begin(name, r);
              });
            }, wait);
          }
        }
        resolve();
      };
      cp.on("error", () => {
        if (cp.pid == null) void finish();
      });
      cp.once("exit", () => void finish());
      cp.on("message", (m) => {
        if (done || !r.wanted) return;
        if (m?.type === "ready") {
          readyAt = Date.now();
          mark(r, name, "running");
          // Only the first READY of a manually started process may enroll
          // it for login. Gateway reconnects also emit READY.
          onReady?.(r.scope);
          onReady = undefined;
        }
        if (m?.type === "retrying" && name === "qq" && r.state !== "retrying")
          mark(r, name, "retrying");
        if (m?.type === "external") external = true;
        if (m?.type === "repair") r.repair = true;
        if (
          [
            "dot-ready",
            "dot-starting",
            "dot-listening",
            "dot-subscribed",
            "dot-error",
          ].includes(m?.type)
        )
          r.dot = m.type.slice(4);
      });
    });
  }
  function start(name, { expected, onReady } = {}) {
    const r = rec(name);
    return serialized(r, async () => {
      if (closed) throw publicError("The desktop manager is stopping.");
      if (r.wanted) return status(name);
      if (!(await reap(name))) {
        mark(r, name, "external");
        throw publicError(descriptions.external);
      }
      const s = await check();
      if (!s.workspaceConfigured)
        throw publicError(
          "Choose a project workspace before starting the listener.",
        );
      if (!(name === "qq" ? s.qqConfigured : s.weixinPaired))
        throw publicError("Pair this channel before starting its listener.");
      r.scope = await scope(name);
      if (expected !== undefined && expected !== r.scope)
        throw publicError("Listener settings changed. Start it manually.");
      r.attempts = 0;
      r.wanted = true;
      begin(name, r, onReady);
      return { state: r.state };
    });
  }
  function stop(name, { closing = false } = {}) {
    const r = rec(name);
    return serialized(r, async () => {
      if (!r.wanted && !r.child && !r.timer) {
        if (!closing && (await status(name)).state === "external")
          throw publicError(descriptions.external);
        r.state = "stopped";
        return { state: "stopped" };
      }
      r.wanted = false;
      clearTimeout(r.timer);
      r.timer = null;
      const child = r.child;
      if (!child) {
        mark(r, name, "stopped");
        return { state: "stopped" };
      }
      r.state = "stopping";
      if (child.connected) child.send({ type: "stop" }, () => {});
      const kill = setTimeout(() => {
        try {
          log(name, "forced-stop");
          child.kill("SIGKILL");
        } catch {}
      }, stopMs);
      let rejectTimer;
      try {
        await Promise.race([
          r.exited,
          new Promise((_, j) => {
            rejectTimer = setTimeout(
              () => j(publicError("Could not stop the owned worker.")),
              stopMs + 4000,
            );
          }),
        ]);
      } finally {
        clearTimeout(kill);
        clearTimeout(rejectTimer);
      }
      return { state: r.state };
    });
  }
  let closing;
  function close() {
    closed = true;
    return (closing ??= Promise.all(
      channels.map((c) => stop(c, { closing: true })),
    ).then(() => logTail));
  }
  function runningScope(name) {
    const r = rec(name);
    return r.state === "running" ? r.scope : undefined;
  }
  return { start, stop, status, close, runningScope };
}
