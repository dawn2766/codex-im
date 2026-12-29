import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { unlink } from "node:fs/promises";
import tls from "node:tls";
import {
  boundedText,
  channelName,
  file,
  protect,
  readJSON,
  save,
} from "./config.mjs";

// Only a pipe name and a per-listener key go on disk. Authenticate both
// ends before sending a question, including after an unclean listener exit.
const options = {
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.2",
  ciphers: "PSK-AES256-GCM-SHA384",
};
const rendezvous = (name) => channelName(name) + ".owner.json";
const handshake = 10_000;
function address(name, id) {
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id))
    throw Error("Invalid owner listener.");
  const pipe = "codex-im-owner-" + name + "-" + id;
  if (process.platform === "win32") return "\\\\.\\pipe\\" + pipe;
  return process.platform === "linux" ? "\0" + pipe : "/tmp/" + pipe + ".sock";
}

function request({ kind, text }) {
  if (kind !== "question" && kind !== "confirm")
    throw Error("Invalid owner request.");
  return { kind, text: boundedText(text, 1200) };
}
function result(kind, { status, answer }) {
  if (kind === "question" && status === "answered")
    return { status, answer: boundedText(answer, 1000) };
  if (
    (kind === "confirm" && status === "approved") ||
    ["declined", "unavailable", "cancelled"].includes(status)
  )
    return { status };
  throw Error("Invalid owner response.");
}

// Bound only the handshake and frame transfers. Waiting for a person has
// no deadline. A partial frame must still close even if bytes trickle in.
function transferTimer(socket) {
  const expire = () => socket.destroy();
  let timer;
  const start = () => {
    timer ??= setTimeout(expire, handshake).unref();
  };
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  socket.on("error", expire);
  socket.once("end", expire);
  socket.once("close", clear);
  start();
  return { start, clear };
}

// One newline-delimited JSON message per direction. A half-close cancels
// the pending request, so the client keeps the pipe open while waiting.
function receive(socket) {
  return new Promise((resolve, reject) => {
    let text = "",
      received = false;
    socket.setEncoding("utf8");
    socket.once("close", () => reject(Error("Owner channel disconnected.")));
    socket.on("data", (chunk) => {
      if (received) return socket.destroy();
      text += chunk;
      if (text.length > 16_384) return socket.destroy();
      if (!text.includes("\n")) return;
      received = true;
      try {
        resolve(JSON.parse(text));
      } catch {
        socket.destroy();
      }
    });
  });
}

export async function listenOwner(name, handler, signal) {
  const entry = rendezvous(name);
  signal?.throwIfAborted();
  const id = randomBytes(16).toString("hex");
  const key = randomBytes(32);
  const sockets = new Set();
  const server = tls.createServer({
    ...options,
    pskCallback: (_, identity) => (identity === name ? key : null),
    handshakeTimeout: handshake,
  });
  server.maxConnections = 16;
  server.on("tlsClientError", (_, socket) => socket.destroy());
  // Track raw sockets too, so shutdown never waits for a missing handshake.
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("secureConnection", async (socket) => {
    const cancel = new AbortController();
    const timer = transferTimer(socket);
    socket.once("close", () => cancel.abort());
    try {
      const input = request(await receive(socket));
      timer.clear();
      const value = await handler(input, cancel.signal);
      if (socket.destroyed) return;
      timer.start();
      socket.end(JSON.stringify(result(input.kind, value)) + "\n");
    } catch {
      socket.destroy();
    }
  });
  server.listen(address(name, id));
  await once(server, "listening");
  server.unref();
  let closing;
  const close = () =>
    (closing ??= (async () => {
      signal?.removeEventListener("abort", close);
      const stopped = new Promise((done) => server.close(done));
      for (const socket of sockets) socket.destroy();
      await stopped;
      const current = await readJSON(entry, null).catch(() => null);
      if (current?.id === id) await unlink(file(entry)).catch(() => {});
    })());
  try {
    await save(entry, { id, key: protect(key.toString("hex"), true) });
    signal?.throwIfAborted();
    signal?.addEventListener("abort", close, { once: true });
    return close;
  } catch (err) {
    await close();
    throw err;
  }
}

export async function askOwner(name, input, { signal } = {}) {
  signal?.throwIfAborted();
  const prompt = request(input);
  const entry = await readJSON(rendezvous(name), null);
  if (!entry) throw Error("Owner listener unavailable.");
  const path = address(name, entry.id);
  const key = protect(entry.key, false);
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key))
    throw Error("Invalid owner listener key.");
  signal?.throwIfAborted();
  const socket = tls.connect({
    ...options,
    path,
    signal,
    // PSK-only cipher, no server certificate or DNS name.
    checkServerIdentity: () => undefined,
    pskCallback: () => ({ identity: name, psk: Buffer.from(key, "hex") }),
  });
  const timer = transferTimer(socket);
  socket.once("secureConnect", () => {
    timer.clear();
    socket.once("data", timer.start);
    socket.write(JSON.stringify(prompt) + "\n");
  });
  try {
    return result(prompt.kind, await receive(socket));
  } finally {
    socket.destroy();
    signal?.throwIfAborted();
  }
}
