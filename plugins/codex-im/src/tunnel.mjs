import childProcess from "node:child_process";
import crypto from "node:crypto";
import streams from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import timers from "node:timers/promises";
import { debuglog, promisify } from "node:util";
import { inflateRaw } from "node:zlib";

const version = "v0.0.23";
const release = `https://github.com/openai/tunnel-client/releases/download/${version}/tunnel-client-${version}-windows-amd64.zip`;
const zipHash = "9a6916c05318ec1eca4caeb2b1706e6f888560476633784aa93b887519bc5e36";
const exeHash = "c1a06b0ee0f6f5c50eef66069d97a1936188420717f20f9461e39d5f127932a4";
const exeSize = 26_949_120;
const windows = process.platform === "win32";

async function download(signal) {
  const response = await fetch(release, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    credentials: "omit",
  });
  if (!response.ok || !response.body) throw Error("Download failed");
  const zip = Buffer.allocUnsafe(29_739_647);
  let size = 0;
  for await (const chunk of response.body) {
    zip.set(chunk, size);
    size += chunk.length;
  }
  if (size !== zip.length || crypto.hash("sha256", zip) !== zipHash)
    throw Error("Unexpected archive");
  // The byte range is the DEFLATE stream for tunnel-client.exe in this exact
  // pinned ZIP. No archive path or other executable is ever materialized.
  const exe = await promisify(inflateRaw)(zip.subarray(75, 9_894_753), {
    maxOutputLength: exeSize,
  });
  if (exe.length !== exeSize || crypto.hash("sha256", exe) !== exeHash)
    throw Error("Unexpected executable");
  return exe;
}

async function windowsClient(signal) {
  // Never trust Windows PATH, CWD, LOCALAPPDATA or an IM workspace override.
  const home = os.userInfo().homedir;
  if (process.arch !== "x64" || !/^[a-z]:\\/i.test(home)) throw Error();
  let dir = path.join(home, "AppData", "Local");
  for (const part of ["", "codex-im", "tunnel-client", version]) {
    dir = path.join(dir, part);
    if (part) {
      try {
        await fs.mkdir(dir);
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      }
    }
    const st = await fs.lstat(dir);
    if (
      !st.isDirectory() ||
      st.isSymbolicLink() ||
      path.relative(dir, await fs.realpath(dir))
    )
      throw Error("Unsafe client directory");
  }
  const exe = path.join(dir, "tunnel-client.exe");
  async function verified() {
    const st = await fs.lstat(exe);
    if (!st.isFile() || st.isSymbolicLink() || st.size !== exeSize) throw Error();
    const hash = crypto.createHash("sha256");
    for await (const bytes of streams.createReadStream(exe, { signal, end: exeSize }))
      hash.update(bytes);
    if (hash.digest("hex") !== exeHash) throw Error();
    return exe;
  }
  try {
    return await verified();
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  const image = await download(signal);
  const temp = path.join(dir, crypto.randomUUID() + ".tmp");
  const file = await fs.open(temp, "wx", 0o700);
  try {
    try {
      await file.writeFile(image, { signal });
    } finally {
      await file.close();
    }
    // Atomic publication without replacing another install or following a link.
    try {
      await fs.link(temp, exe);
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  } finally {
    await fs.unlink(temp);
  }
  return verified();
}

// On Unix, require a user-installed client in a trusted absolute PATH entry.
async function unixClient() {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    try {
      const exe = await fs.realpath(path.join(dir, "tunnel-client"));
      for (let p = exe; ; p = path.dirname(p)) {
        const st = await fs.lstat(p);
        if (![0, process.getuid()].includes(st.uid) || (st.mode & 0o022))
          throw Error();
        if (p === exe && !st.isFile()) throw Error();
        if (p === path.dirname(p)) break;
      }
      await fs.access(exe, fs.constants.X_OK);
      return exe;
    } catch {
      // Ignore missing or writable locations.
    }
  }
  throw Error();
}

export async function ensureTunnelClient({
  signal = new AbortController().signal,
} = {}) {
  signal.throwIfAborted();
  try {
    return await (windows ? windowsClient(signal) : unixClient());
  } catch {
    signal.throwIfAborted();
    throw Error(windows
      ? "无法安装或验证官方 Windows x64 隧道客户端。请检查网络和用户目录。"
      : "请将官方 tunnel-client v0.0.23 或兼容版本安装到可信 PATH 目录。");
  }
}

// Health checks and encrypted peer traffic must stay on the local socket
// even when Node routes fetch and its global HTTP agent through a proxy.
export function loopbackRequest(url, signal, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      agent: false,
      signal,
      ...(body !== undefined && {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
      }),
    }, async (res) => {
      try {
        let data = "";
        for await (const chunk of res.setEncoding("utf8")) {
          data += chunk;
          if (data.length > 16_384) throw Error();
        }
        resolve({ status: res.statusCode, data });
      } catch {
        res.destroy();
        reject(Error());
      }
    });
    req.on("error", reject);
    req.end(body);
  });
}

const probe = (url, signal) =>
  loopbackRequest(url, AbortSignal.any([signal, AbortSignal.timeout(2500)]));

async function health(base, signal) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base)) throw Error();
  const control = await probe(base + "/health/control-plane", signal);
  if (control.status !== 200) throw Error();
  const snapshot = JSON.parse(control.data);
  if (
    snapshot.schema_version !== 1 ||
    snapshot.component !== "control-plane" ||
    snapshot.state === "stopped"
  )
    throw Error();
  const poll = snapshot.details;
  if ([401, 403, 404].includes(poll?.http_status)) return "unauthorized";
  if (poll?.consecutive_failures || snapshot.status === "degraded")
    return "retrying";
  const ready = await probe(base + "/readyz", signal);
  if (ready.status === 503) return poll?.last_success ? "retrying" : "starting";
  if (ready.status !== 200) throw Error();
  return poll?.last_success && snapshot.status === "ok" ? "ready" : "starting";
}

async function supervise(exe, dir, { tunnelId, key, url, signal }, report) {
  // Node's child_process debug output includes its entire environment.
  if (debuglog("child_process").enabled) throw Error();
  const healthFile = path.join(dir, "health.url");
  const child = childProcess.spawn(exe, ["run"], {
    cwd: dir,
    shell: false,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...(windows && { SystemRoot: process.env.SystemRoot, USERPROFILE: dir }),
      HOME: dir,
      CONTROL_PLANE_TUNNEL_ID: tunnelId,
      CONTROL_PLANE_API_KEY: key,
      MCP_SERVER_URL: url,
      MCP_OAUTH_DISCOVERY: "disabled",
      HEALTH_LISTEN_ADDR: "127.0.0.1:0",
      HEALTH_URL_FILE: healthFile,
      ADMIN_UI_ENABLED: "false",
      LOG_HTTP_RAW_UNSAFE: "false",
    },
  });
  const ended = new AbortController();
  const stop = AbortSignal.any([signal, ended.signal]);
  const closed = new Promise((resolve) => {
    child.on("error", () => ended.abort());
    child.once("close", () => {
      ended.abort();
      resolve();
    });
  });
  const kill = () => child.kill("SIGKILL");
  process.once("exit", kill);
  try {
    let base;
    let misses = 0;
    while (!stop.aborted) {
      let state;
      try {
        base ||= (await fs.readFile(healthFile, "utf8")).trim().replace(/\/$/, "");
        state = await health(base, stop);
        misses = 0;
      } catch {
        if (stop.aborted || ++misses > 6) break;
        if (base || misses >= 3) report("retrying");
      }
      if (stop.aborted) break;
      if (state) report(state);
      if (state === "unauthorized") return state;
      await timers.setTimeout(state === "ready" ? 15_000 : 2500, null, {
        signal: stop,
      });
    }
  } catch (err) {
    if (!stop.aborted) throw err;
  } finally {
    process.removeListener("exit", kill);
    if (child.pid && child.exitCode == null && child.signalCode == null) {
      child.kill();
      const timeout = setTimeout(kill, 2000).unref();
      await closed;
      clearTimeout(timeout);
    }
    await fs.unlink(healthFile).catch(() => {});
  }
}

// Run until aborted. Only these fixed state labels cross the process boundary.
export async function startTunnel({
  tunnelId,
  key,
  url,
  signal,
  onState = () => {},
}) {
  if (
    !(signal instanceof AbortSignal) ||
    typeof tunnelId !== "string" ||
    !/^tunnel_[a-zA-Z0-9_-]{10,110}$/.test(tunnelId) ||
    typeof key !== "string" ||
    !/^sk-(?!admin-)[a-zA-Z0-9_-]{30,512}$/.test(key) ||
    typeof url !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}(?:\/[a-zA-Z0-9_-]+)+$/.test(url) ||
    !URL.canParse(url)
  )
    throw Error("隧道参数无效。请使用运行密钥和本机 HTTP MCP 服务。");
  const options = { tunnelId, key, url, signal };
  let last;
  let backoff = 1000;
  function report(state) {
    if (state === last) return;
    last = state;
    try {
      Promise.resolve(onState(state)).catch(() => {});
    } catch {
      // A disconnected settings UI must not interrupt the daemon.
    }
  }
  try {
    while (!signal.aborted) {
      report("starting");
      const exe = await ensureTunnelClient({ signal });
      const dir = await fs.mkdtemp(
        path.join(windows ? path.dirname(exe) : os.tmpdir(), ".im-"),
      );
      const since = Date.now();
      try {
        signal.throwIfAborted();
        if (await supervise(exe, dir, options, report) === "unauthorized") return;
      } finally {
        await fs.rmdir(dir).catch(() => {});
      }
      if (signal.aborted) break;
      report("retrying");
      if (Date.now() - since > 60_000) backoff = 1000;
      await timers.setTimeout(backoff, null, { signal });
      backoff = Math.min(backoff * 2, 60_000);
    }
  } catch {
    if (!signal.aborted) {
      report("error");
      throw Error("隧道启动失败。请检查官方客户端和当前用户目录。");
    }
  } finally {
    if (signal.aborted) report("stopped");
  }
}
