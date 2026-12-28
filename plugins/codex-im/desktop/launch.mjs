// Launch the local UI. No remote hosts, HTTP ticket issuer or public control port.
import net from "node:net";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, realpath, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { file, save, protect } from "../src/config.mjs";
import { followsDesktop } from "./startup.mjs";
import { followCodex } from "./follow.mjs";

const TIMEOUT = 10000;
const HEX = /^[0-9a-f]{64}$/;
const absent = (e) => ["ECONNREFUSED", "ENOENT"].includes(e.code);
const random = () => randomBytes(32).toString("hex");
const mac = (key, ...args) =>
  createHmac("sha256", key)
    .update(JSON.stringify(["codex-im-control-v1", ...args]))
    .digest("hex");
const matches = (a, b) =>
  typeof b === "string" &&
  HEX.test(b) &&
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
function permittedURL(s) {
  // Never pass a path, shell metacharacters, foreign host or URI scheme received from IPC to the OS.
  if (
    typeof s !== "string" ||
    !/^http:\/\/127\.0\.0\.1:\d{1,5}\/open#[A-Za-z0-9_=-]{16,192}$/.test(s)
  )
    return false;
  try {
    return +new URL(s).port > 0;
  } catch {
    return false;
  }
}
async function endpoint() {
  const dir = path.dirname(file("desktop-control.json"));
  await mkdir(dir, { mode: 0o700, recursive: true });
  let canonical = await realpath(dir);
  if (process.platform === "win32") canonical = canonical.toLowerCase();
  const id = createHash("sha256")
    .update(
      String(process.getuid?.() ?? os.userInfo().username) + "\n" + canonical,
    )
    .digest("hex")
    .slice(0, 32);
  if (process.platform === "win32")
    return "\\\\.\\pipe\\codex-im-desktop-" + id;
  // Abstract sockets are kernel-released on crash and have no filesystem pathname.
  if (process.platform === "linux") return "\0codex-im-desktop-" + id;
  return path.join(dir, "desktop.sock");
}
function frame(socket) {
  // Exactly one frame is expected in each protocol phase, bounded before parsing.
  return new Promise((resolve, reject) => {
    let text = "";
    const cleanup = () => {
      socket.off("data", data);
      socket.off("error", fail);
      socket.off("close", closed);
    };
    const fail = (e) => {
      cleanup();
      reject(e);
    };
    const closed = () => fail(Error("Desktop control closed."));
    const data = (chunk) => {
      text += chunk.toString("utf8");
      if (text.length > 2048) {
        fail(Error("Invalid desktop frame."));
        socket.destroy();
        return;
      }
      if (!text.includes("\n")) return;
      cleanup();
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Error("Invalid desktop frame."));
      }
    };
    socket.on("data", data).once("error", fail).once("close", closed);
  });
}
const send = (s, x) => s.write(JSON.stringify(x) + "\n");
const connect = (address) =>
  new Promise((resolve, reject) => {
    const s = net.createConnection(address);
    s.on("error", () => {});
    const timeout = setTimeout(
      () => s.destroy(Error("Desktop control timed out.")),
      TIMEOUT,
    );
    s.once("connect", () => {
      clearTimeout(timeout);
      resolve(s);
    }).once("error", (e) => {
      clearTimeout(timeout);
      reject(e);
    });
  });
export async function startControl({ mintURL, shutdown, onLogin }) {
  if (typeof mintURL !== "function" || typeof shutdown !== "function")
    throw new Error("Desktop control callbacks required.");
  const key = random(),
    sockets = new Set();
  let readyResolve,
    accepting = true;
  const ready = new Promise((r) => {
    readyResolve = r;
  });
  const server = net.createServer({ pauseOnConnect: true }, (socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
    socket.setTimeout(TIMEOUT, () => socket.destroy());
    (async () => {
      await ready;
      if (!accepting) return socket.destroy();
      const nonce = random(),
        incoming = frame(socket);
      socket.resume();
      send(socket, { nonce });
      const req = await incoming;
      if (
        !req ||
        !["open", "stop", "status", "login", "codex"].includes(req.op) ||
        !HEX.test(req.client) ||
        !matches(mac(key, "request", nonce, req.client, req.op), req.auth)
      )
        throw Error("Rejected desktop operation.");
      if (req.op === "login" || req.op === "codex") {
        if (typeof onLogin !== "function")
          throw Error("Login restore unavailable.");
        await onLogin(req.op);
      }
      const result = req.op === "open" ? await mintURL() : "ok";
      if (req.op === "open" && !permittedURL(result))
        throw Error("Invalid local browser address.");
      if (req.op === "stop") accepting = false;
      socket.end(
        JSON.stringify({
          result,
          auth: mac(key, "reply", nonce, req.client, req.op, result),
        }) + "\n",
        () => {
          if (req.op === "stop")
            setImmediate(() => Promise.resolve(shutdown()).catch(() => {}));
        },
      );
    })().catch(() => socket.destroy());
  });
  server.maxConnections = 16;
  const address = await endpoint();
  await new Promise((r, j) => {
    server.once("error", j);
    server.listen(address, () => {
      server.off("error", j);
      r();
    });
  });
  let done;
  const close = () =>
    (done ??= (async () => {
      accepting = false;
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
      // Do not remove or overwrite a successor's key on close. A new server replaces it after bind.
    })());
  try {
    await save("desktop-control.json", {
      version: 1,
      pid: process.pid,
      key: protect(key, true),
    });
  } catch (e) {
    await close();
    throw e;
  } finally {
    readyResolve();
  }
  return { close };
}
async function command(op, address) {
  const socket = await connect(address);
  socket.setTimeout(TIMEOUT, () =>
    socket.destroy(Error("Desktop control timed out.")),
  );
  try {
    const { nonce } = await frame(socket);
    if (!HEX.test(nonce)) throw Error("Desktop handshake failed.");
    let stored;
    try {
      stored = JSON.parse(await readFile(file("desktop-control.json"), "utf8"));
    } catch {
      throw Error("Desktop authentication unavailable.");
    }
    const key = protect(stored.key, false),
      client = random();
    if (stored.version !== 1 || !HEX.test(key))
      throw Error("Desktop authentication unavailable.");
    const incoming = frame(socket);
    send(socket, { op, client, auth: mac(key, "request", nonce, client, op) });
    const { result, auth } = await incoming;
    if (
      !matches(mac(key, "reply", nonce, client, op, result), auth) ||
      (op === "open" ? !permittedURL(result) : result !== "ok")
    )
      throw Error("Desktop authentication failed.");
    return result;
  } finally {
    socket.destroy();
  }
}
async function spawnDaemon(entry) {
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [entry], {
      cwd: path.dirname(entry),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false,
    });
    p.once("error", reject);
    p.once("spawn", () => {
      p.unref();
      resolve();
    });
  });
}
export async function openURL(url) {
  if (!permittedURL(url)) throw Error("Invalid local browser address.");
  if (process.platform === "win32") {
    const exe = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    // Use ShellExecute through PowerShell; no token appears on PowerShell's command line.
    await new Promise((resolve, reject) => {
      const p = spawn(
        exe,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$ErrorActionPreference='Stop';Start-Process -FilePath ([Console]::In.ReadToEnd())",
        ],
        {
          windowsHide: true,
          stdio: ["pipe", "ignore", "ignore"],
          shell: false,
        },
      );
      p.once("error", reject);
      p.once("exit", (n) =>
        n === 0 ? resolve() : reject(Error("Default browser did not open.")),
      );
      p.stdin.on("error", () => {});
      p.stdin.end(url);
    });
  } else {
    await new Promise((resolve, reject) => {
      const p = spawn(
        process.platform === "darwin" ? "/usr/bin/open" : "xdg-open",
        [url],
        { stdio: "ignore", shell: false, detached: true },
      );
      p.once("error", reject);
      p.once("spawn", () => {
        p.unref();
        resolve();
      });
    });
  }
}
async function ensure(
  op,
  entry = fileURLToPath(new URL("./server.mjs", import.meta.url)),
) {
  const address = await endpoint();
  let url;
  try {
    url = await command(op, address);
  } catch (e) {
    if (!absent(e)) throw e;
    await spawnDaemon(entry);
    const deadline = Date.now() + TIMEOUT;
    do {
      await delay(100);
      try {
        url = await command(op, address);
        break;
      } catch (err) {
        if (!absent(err)) throw err;
      }
    } while (Date.now() < deadline);
    if (!url) throw Error("The Codex IM background manager did not start.");
  }
  return url;
}
export async function openControl({ openBrowser = true, entry } = {}) {
  const url = await ensure("open", entry);
  if (openBrowser)
    await (typeof openBrowser === "function" ? openBrowser : openURL)(url);
  return url;
}
export async function restoreLogin({ entry } = {}) {
  await ensure("login", entry);
}
export async function stopControl() {
  const address = await endpoint();
  try {
    await command("stop", address);
  } catch (e) {
    if (absent(e)) return;
    throw e;
  }
  const until = Date.now() + 18000;
  do {
    await delay(100);
    try {
      const s = await connect(address);
      s.destroy();
    } catch (e) {
      if (absent(e)) return;
      throw e;
    }
  } while (Date.now() < until);
  throw Error("The background manager has not stopped.");
}
export async function isRunning() {
  try {
    await command("status", await endpoint());
    return true;
  } catch (e) {
    if (absent(e)) return false;
    throw e;
  }
}
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv[2] === "--stop") {
      if (await followsDesktop()) await followCodex(false, { drain: true });
      await stopControl();
    } else if (process.argv[2] === "--background") await ensure("status");
    else if (["--login", "--resume-follow"].includes(process.argv[2])) {
      if (await followsDesktop()) await followCodex(true, { resume: true });
      else if (process.argv[2] === "--login") await restoreLogin();
    } else if (process.argv[2] === "--codex-open") {
      if (await followsDesktop()) await ensure("codex");
    } else if (process.argv[2] === "--codex-exit") {
      if (await followsDesktop()) await stopControl();
    } else if (process.argv[2] === "--status")
      console.log((await isRunning()) ? "running" : "stopped");
    else if (!process.argv[2]) await openControl();
    else throw Error("Use --status or --stop.");
  } catch {
    // Do not emit addresses, paths, provider messages or one-time tokens.
    console.error(
      "Codex IM could not open or control its local manager. Check the installation, Node version and local permissions.",
    );
    process.exitCode = 1;
  }
}
