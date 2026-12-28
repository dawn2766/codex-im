import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import {
  channels,
  credential,
  file,
  readJSON,
  readState,
  save,
  config,
} from "./config.mjs";
import { channel } from "./services.mjs";
import { splitReply } from "./replies.mjs";
const digest = (s) => createHash("sha256").update(s).digest("hex");

// Pin local approval to the exact IM binding. Rebinding the same channel
// must not automatically grant the new owner access to an existing subscription.
export async function dotBindings(cfg, grants) {
  async function binding(n) {
    if (grants && !grants[n]) return;
    if (n === "qq" && !(cfg.qq?.appId && cfg.qq.owner)) return;
    let auth;
    try {
      auth = await readFile(file(n + ".auth.json"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      if (n !== "qq" || !process.env.CODEX_IM_QQ_SECRET) return;
      auth = Buffer.from("local-env");
    }
    const key = n === "qq" ? JSON.stringify([cfg.qq.appId, cfg.qq.owner]) : n;
    return [n, digest(key + ":" + digest(auth))];
  }
  const entries = await Promise.all(channels.map(binding));
  return Object.fromEntries(entries.filter(Boolean));
}
export async function dotChannels(cfg) {
  if (!cfg.dot?.id || !cfg.dot.tunnelId || !cfg.dot.bindings) return [];
  const current = await dotBindings(cfg, cfg.dot.bindings);
  return channels.filter(
    (n) => current[n] && current[n] === cfg.dot.bindings[n],
  );
}
export function validDotPush(push, grants) {
  return (
    push === "off" ||
    (push === "both"
      ? channels.every((n) => grants.includes(n))
      : channels.includes(push) && grants.includes(push))
  );
}
export async function dotAccess(cfg) {
  const grants = await dotChannels(cfg);
  const push = cfg.dot?.push;
  const notifications = validDotPush(push, grants) ? push : "off";
  const notificationChannels =
    notifications === "both" ? grants : notifications === "off" ? [] : [push];
  return {
    channels: grants,
    notifications,
    notificationChannels,
    defaultChannel: notificationChannels[0] ?? "off",
  };
}

// Keep a scheduled task tied to the original DM across reconnects and
// subscription renewals. A route is only a selector, never an authorization.
function dotDeliveryRoutes(account, vault) {
  const routes = new Map();
  for (const n of channels) {
    if (!account.bindings[n]) continue;
    const ref = createHmac("sha256", Buffer.from(vault, "base64"))
      .update(
        JSON.stringify(["codex-im/dm/v1", account.id, n, account.bindings[n]]),
      )
      .digest("base64url");
    routes.set(n, "dm1_" + ref);
  }
  return {
    issue: (channel) => routes.get(channel),
    resolve({ channel, route }) {
      if (route !== undefined) {
        const source = channels.find((n) => routes.get(n) === route);
        if (!source || channel !== undefined)
          throw Error("Invalid delivery route.");
        return source;
      }
      return channel ?? (account.push === "both" ? "qq" : account.push);
    },
  };
}

// A single private HTTP MCP endpoint serves both listener processes.
// The first listener owns the loopback socket. A second listener forwards
// encrypted submissions there and takes over if the first one exits.
// Only the random /mcp/... path is ever handed to the official tunnel.
function privateCodec(vault) {
  const key = Buffer.from(vault, "base64");
  if (key.length !== 32) throw Error("Invalid Dot credential");
  return {
    port: 21000 + (key.readUInt16BE() % 20000),
    seal(purpose, object) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(purpose));
      const body = Buffer.concat([
        cipher.update(JSON.stringify(object), "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },
    open(purpose, encoded) {
      const buf = Buffer.from(encoded, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        buf.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(purpose));
      decipher.setAuthTag(buf.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          decipher.update(buf.subarray(28)),
          decipher.final(),
        ]).toString("utf8"),
      );
    },
  };
}

export async function connectDot(
  { cfg, name, signal, report = () => {}, service, verifyConfig },
  deps = {},
) {
  if (!cfg.dot?.tunnelId || !(await dotChannels(cfg)).includes(name)) return;
  const { startTunnel, loopbackRequest } = await import("./tunnel.mjs");
  const { createDotEvents } = await import("./dot-events.mjs");
  const auth = await credential("dot"),
    account = cfg.dot;
  if (auth.id !== account.id) throw Error("Reconnect Dot in local settings.");
  const box = privateCodec(auth.vault);
  const url = "http://127.0.0.1:" + box.port;
  const route = "/mcp/" + randomBytes(32).toString("hex");
  const stop = new AbortController();
  const closed = AbortSignal.any([signal, stop.signal]);
  const stateFile = "dot.state.json";
  let hub,
    client,
    tunnelState = "starting",
    last,
    timer,
    active,
    closing;
  const update = (state, peerFilter) => {
    // The desktop reports the shared tunnel. A DM shows whether that
    // subscription accepts this particular channel, including after failover.
    const filter =
      state === "subscribed" && (hub?.status().channel ?? peerFilter);
    const local = filter && filter !== name ? "filtered" : state;
    if (local !== last) {
      last = local;
      report(state);
    }
  };
  const status = () =>
    tunnelState === "ready"
      ? hub?.status().subscribed
        ? "subscribed"
        : "listening"
      : tunnelState === "starting"
        ? "starting"
        : "error";
  const stillBound = async (channel, action) => {
    if (closed.aborted || !(await verifyConfig())) return false;
    const current = await config();
    if (!isDeepStrictEqual(current.dot, account)) return false;
    const access = await dotAccess(current);
    return (
      action === "notify" ? access.notificationChannels : access.channels
    ).includes(channel);
  };
  const services = new Map([[name, service]]);
  const destination = async (n) => {
    if (!services.has(n)) {
      const pending = (deps.channel ?? channel)(n, cfg);
      services.set(n, pending);
      try {
        const dest = await pending;
        services.set(n, dest);
      } catch (error) {
        services.delete(n);
        throw error;
      }
    }
    return services.get(n);
  };
  const activate = async () => {
    hub = await createDotEvents(
      {
        owner: account.id,
        deliveryRoutes: dotDeliveryRoutes(account, auth.vault),
        allowCloudflareDns: account.allowCloudflareDns,
        load: async () => {
          const state = await readJSON(stateFile, null);
          return state ? box.open("state", state.data) : null;
        },
        save: (state) => save(stateFile, { data: box.seal("state", state) }),
        authorize: ({ action, channel }) => stillBound(channel || name, action),
        execute: async (
          action,
          args,
          { context, channel: target, signal: task },
        ) => {
          if (action === "status")
            return {
              ...hub.status(),
              ...(await dotAccess(await config())),
            };
          const abort = AbortSignal.any([closed, task]);
          const dest = await destination(target);
          if (action === "reply") dest.typing?.stop(context);
          const reply =
            action === "reply"
              ? context
              : target === "weixin"
                ? (await readState(target, dest.identity)).reply
                : undefined;
          if (action === "reply" && !reply) throw Error("No original message.");
          const proactive = action === "notify";
          const parts = proactive ? [args.text] : splitReply(args.text);
          for (const [index, part] of parts.entries()) {
            if (!(await stillBound(target, action)))
              throw Error("Binding changed.");
            abort.throwIfAborted();
            await dest.send(part, reply, abort, {
              proactive,
              sequence: index + 1,
            });
          }
          return true;
        },
        log: (event) => {
          if (["dot.storage_failed", "dot.verification_failed"].includes(event))
            update("error");
          else if (hub) update(status());
        },
      },
      deps.transport,
    );
    if (closed.aborted) return;
    client = (deps.startTunnel || startTunnel)({
      tunnelId: account.tunnelId,
      key: auth.key,
      url: url + route,
      signal: closed,
      onState: (state) => {
        tunnelState = state;
        update(status());
      },
    }).catch(() => {
      tunnelState = "error";
      update("error");
    });
  };
  const submit = async (body) => {
    if (status() !== "subscribed" || !hub || closed.aborted)
      throw Error("Dot unavailable.");
    const result = await hub.publish(body.message, body.context);
    if (!result.duplicate) {
      // Warm the peer DM while Dot works. The indicator is optional and
      // cannot turn an accepted event into a failed submission.
      void destination(body.message.channel)
        .then((dest) => dest.typing?.start(body.context, closed))
        .catch(() => {});
    }
  };
  const server = createServer(
    { requestTimeout: 10000, headersTimeout: 8000 },
    async (req, res) => {
      const reject = () => {
        res.writeHead(404);
        res.end();
      };
      try {
        if (
          closed.aborted ||
          !hub ||
          req.headers.host !== "127.0.0.1:" + box.port
        )
          return reject();
        if (
          req.url === route &&
          (!req.headers.origin || req.headers.origin === "https://chatgpt.com")
        )
          return await hub.handle(req, res);
        if (
          req.url !== "/private" ||
          req.method !== "POST" ||
          req.headers.origin ||
          req.headers["content-type"] !== "application/octet-stream"
        )
          return reject();
        const chunks = [];
        let size = 0;
        for await (const part of req) {
          size += part.length;
          if (size > 65536) return reject();
          chunks.push(part);
        }
        const payload = box.open("request", Buffer.concat(chunks).toString());
        if (
          !Number.isSafeInteger(payload.at) ||
          Math.abs(Date.now() - payload.at) > 15000
        )
          return reject();
        if (payload.message) await submit(payload);
        if (payload.warm === true) hub.warm();
        const activity = payload.inspect
          ? hub.activity(payload.inspect)
          : undefined;
        res.writeHead(200, { "Cache-Control": "no-store" });
        res.end(
          box.seal("result", {
            nonce: payload.nonce,
            status: status(),
            filter: hub.status().channel,
            activity,
          }),
        );
      } catch {
        if (!res.headersSent) reject();
        else res.destroy();
      }
    },
  );
  server.maxConnections = 24;
  const relay = async (data = {}) => {
    const nonce = randomUUID();
    // /status shares the receipt queue with /stop. A slow local progress
    // query must not stall other commands or mark the tunnel offline.
    const deadline = AbortSignal.timeout(data.inspect ? 400 : 5000);
    let response;
    try {
      response = await loopbackRequest(
        url + "/private",
        AbortSignal.any([closed, deadline]),
        box.seal("request", { ...data, at: Date.now(), nonce }),
      );
      if (response.status !== 200) throw Error("No Dot host.");
      const result = box.open("result", response.data);
      if (result.nonce !== nonce) throw Error("Invalid Dot host.");
      update(result.status, result.filter);
      return result.activity;
    } catch (err) {
      if (data.inspect && deadline.aborted) return "unavailable";
      // A lost acknowledgement can follow a successful commit. Preserve the
      // original QQ reply slot until Dot answers or the reply window closes.
      update("error");
      if (
        data.message &&
        response?.status !== 404 &&
        err.code !== "ECONNREFUSED"
      )
        throw Object.assign(Error("Dot acknowledgement lost."), {
          code: "DOT_RELAY_UNCONFIRMED",
        });
      throw err;
    }
  };
  async function release() {
    // Keep the exclusive port until the last queued state write has settled.
    await Promise.allSettled([client, hub?.close()]);
    hub = client = undefined;
    if (!server.listening) return;
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
  // Recheck the peer without busy polling. The OS releases the port even
  // after a hard crash, so no stale process lock needs to be deleted.
  async function elect() {
    if (closed.aborted || hub) return;
    const own = await new Promise((resolve, reject) => {
      const error = (e) => {
        server.off("listening", ready);
        if (e.code === "EADDRINUSE") resolve(false);
        else reject(e);
      };
      const ready = () => {
        server.off("error", error);
        resolve(true);
      };
      server.once("error", error);
      server.once("listening", ready);
      server.listen({ port: box.port, host: "127.0.0.1", exclusive: true });
    });
    if (own) {
      if (!closed.aborted) await activate();
      return;
    }
    await relay();
  }
  async function runElection() {
    try {
      await elect();
    } catch {
      update("error");
      if (server.listening) await release();
    }
    if (hub) return;
    if (!closed.aborted) timer = setTimeout(start, 5000).unref();
  }
  function start() {
    active = runElection();
  }
  function close() {
    return (closing ??= (async () => {
      stop.abort();
      clearTimeout(timer);
      await active;
      await release();
      for (const dest of services.values()) dest.typing?.close();
      services.clear();
    })());
  }
  update("starting");
  start();
  closed.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
    },
    { once: true },
  );
  return {
    status: () => last,
    warm() {
      if (last !== "subscribed" || !account.allowCloudflareDns) return;
      if (hub) hub.warm();
      else void relay({ warm: true }).catch(() => {});
    },
    async activity() {
      if (last !== "subscribed") return;
      return hub
        ? hub.activity(name)
        : relay({ inspect: name }).catch(() => {});
    },
    async send(text, context) {
      if (!context || closed.aborted) throw Error("No source.");
      await active;
      if (last === "filtered") throw Error("Dot channel not subscribed.");
      const body = {
        message: { message_id: randomUUID(), channel: name, text },
        context,
      };
      if (hub) await submit(body);
      else await relay(body);
    },
    close,
  };
}
