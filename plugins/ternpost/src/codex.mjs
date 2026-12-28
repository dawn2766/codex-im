import { version } from "./version.mjs";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { threadId as isThreadId } from "./config.mjs";
import {
  permissionName,
  modelName,
  sandboxFor,
  scopedDirectory,
  taskText,
} from "./permissions.mjs";
export const permission = {
  sandbox: "read-only",
  approvalPolicy: "on-request",
};

// An isolated child pipe, never a public WebSocket. Ignore stderr: it can contain user paths.
export class RPC extends EventEmitter {
  constructor(bin = "codex", spawnFn = spawn) {
    super();
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    this.buffer = "";
    const env = { ...process.env };
    for (const k of Object.keys(env))
      if (k.startsWith("TERNPOST_")) delete env[k];
    this.proc = spawnFn(bin, ["app-server"], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      shell: false,
      env,
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => this.consume(chunk));
    this.proc.stdin.on("error", () => this.close());
    this.proc.on("error", () => this.close());
    this.proc.on("exit", () => this.close());
  }
  consume(s) {
    this.buffer += s;
    let p;
    while ((p = this.buffer.indexOf("\n")) >= 0) {
      if (p > 8 * 1024 * 1024) {
        this.close();
        return;
      }
      const line = this.buffer.slice(0, p).trim();
      this.buffer = this.buffer.slice(p + 1);
      if (!line) continue;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        this.close();
        return;
      }
      if (m.method && m.id != null) {
        if (
          [
            "item/commandExecution/requestApproval",
            "item/fileChange/requestApproval",
          ].includes(m.method)
        )
          this.write({ id: m.id, result: { decision: "decline" } });
        else
          this.write({
            id: m.id,
            error: {
              code: -32601,
              message:
                "This private bridge does not grant approvals or handle interactive server requests.",
            },
          });
      } else if (m.method) this.emit("event", m);
      else {
        const req = this.pending.get(m.id);
        if (req) {
          clearTimeout(req.timer);
          this.pending.delete(m.id);
          m.error
            ? req.reject(
                Error(
                  "Codex rejected " + req.method + " (" + m.error.code + ").",
                ),
              )
            : req.resolve(m.result);
        }
      }
    }
    if (this.buffer.length > 8 * 1024 * 1024) this.close();
  }
  write(m) {
    if (this.closed) return;
    this.proc.stdin.write(JSON.stringify(m) + "\n");
  }
  request(method, params, timeout = 20000) {
    if (this.closed) return Promise.reject(Error("Codex connection closed."));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error("Codex timed out: " + method + "; not replayed."));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      this.write({ id, method, params });
    });
  }
  async init() {
    await this.request("initialize", {
      clientInfo: { name: "ternpost", title: "Codex IM", version },
      capabilities: { experimentalApi: false },
    });
    this.write({ method: "initialized", params: {} });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.proc.kill();
    for (const r of this.pending.values()) {
      clearTimeout(r.timer);
      r.reject(Error("Codex connection closed."));
    }
    this.pending.clear();
    this.emit("closed");
  }
}
export function turnBudget(cfg) {
  const minutes = cfg.turnTimeoutMinutes ?? 30;
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 180)
    throw Error("turnTimeoutMinutes must be an integer from 1 to 180.");
  return minutes * 60000;
}
const isFinal = (i) =>
  i?.type === "agentMessage" && (i.phase === "final_answer" || i.phase == null);
export class Codex {
  constructor(
    cfg,
    {
      factory = () => new RPC(cfg.codexPath || "codex"),
      turnMs = turnBudget(cfg),
    } = {},
  ) {
    this.cfg = cfg;
    this.factory = factory;
    this.turnMs = turnMs;
  }
  async connect() {
    if (!this.rpc || this.rpc.closed) {
      const rpc = this.factory();
      this.rpc = rpc;
      try {
        await rpc.init();
      } catch (e) {
        rpc.close();
        throw e;
      }
    }
    return this.rpc;
  }
  async run(id, text, onThread, signal, { preset = "assistant" } = {}) {
    const mode = permissionName(this.cfg.permission);
    const model = modelName(this.cfg.model);
    const work = await scopedDirectory(this.cfg.workspace);
    const per = { ...permission, sandbox: mode };
    if (!path.isAbsolute(work))
      throw Error("Select an absolute workspace locally.");
    signal?.throwIfAborted();
    const rpc = await this.connect();
    signal?.throwIfAborted();
    if (id) {
      if (!isThreadId(id)) throw Error("Invalid local thread binding.");
      const { thread } = await rpc.request("thread/read", {
        threadId: id,
        includeTurns: false,
      });
      if (path.relative(work, await realpath(thread.cwd)) !== "")
        throw Error("The selected thread belongs to a different workspace.");
      if (!["idle", "notLoaded"].includes(thread.status?.type))
        throw Error("The selected thread is not idle.");
      await rpc.request("thread/resume", {
        threadId: id,
        excludeTurns: true,
        ...per,
      });
    } else {
      const result = await rpc.request("thread/start", {
        cwd: work,
        ...per,
      });
      id = result.thread.id;
      if (!isThreadId(id)) throw Error("Invalid thread returned by Codex.");
      await onThread(id);
    }
    signal?.throwIfAborted();
    let turn,
      timer,
      fail,
      onEvent,
      pending = [],
      answer = "",
      done = false;
    // The completion notification may precede the response to turn/start.
    const result = new Promise((resolve, reject) => {
      fail = reject;
      onEvent = (m) => {
        if (done || m.params?.threadId !== id) return;
        if (!turn) {
          if (
            pending.length < 128 &&
            ["turn/completed", "item/completed"].includes(m.method)
          )
            pending.push(m);
          return;
        }
        if (
          m.method === "item/completed" &&
          m.params.turnId === turn &&
          isFinal(m.params.item)
        )
          answer = m.params.item.text || answer;
        if (m.method === "turn/completed" && m.params.turn?.id === turn) {
          const t = m.params.turn;
          if (t.status !== "completed")
            return reject(Error("Codex turn " + (t.status || "failed") + "."));
          const final = t.items?.filter(isFinal).at(-1)?.text || answer;
          resolve(final || "Codex finished without a text reply.");
        }
      };
      rpc.on("event", onEvent);
    });
    result.catch(() => {});
    const closed = () =>
      fail(Error("Codex disconnected; inspect the thread before retrying."));
    const abort = () =>
      fail(Error("Bridge stopped; inspect the turn locally."));
    rpc.once("closed", closed);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const start = await rpc.request("turn/start", {
        threadId: id,
        ...(model ? { model } : {}),
        input: [
          { type: "text", text: taskText(text, preset), text_elements: [] },
        ],
        approvalPolicy: "on-request",
        sandboxPolicy: sandboxFor(mode, work),
      });
      turn = start.turn?.id;
      if (!turn) throw Error("Codex did not return a turn ID.");
      for (const m of pending) onEvent(m);
      pending = [];
      timer = setTimeout(() => {
        void rpc
          .request("turn/interrupt", { threadId: id, turnId: turn }, 3000)
          .catch(() => {});
        fail(Error("Codex turn timed out; check its state locally."));
      }, this.turnMs);
      return await result;
    } finally {
      done = true;
      clearTimeout(timer);
      rpc.off("event", onEvent);
      rpc.off("closed", closed);
      signal?.removeEventListener("abort", abort);
    }
  }
  close() {
    this.rpc?.close();
  }
}
