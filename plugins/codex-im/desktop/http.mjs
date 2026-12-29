// Local programs can reach this API. Browser actions must come from this exact origin.
import http from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { channels, validChannelList } from "../src/config.mjs";
import { validDotPush } from "../src/dot.mjs";
const SETTINGS_PORT = 3913;
const bad = (status, message) =>
  Object.assign(new Error(message), { httpStatus: status });
const single = (o) => !!o && typeof o === "object" && !Array.isArray(o);
const fields = (o, names) =>
  single(o) &&
  Object.keys(o).length === names.length &&
  names.every((k) => Object.hasOwn(o, k));
function valid(name, b) {
  switch (name) {
    case "state":
    case "models":
    case "detect":
    case "cancel":
    case "quit":
      return fields(b, []);
    case "start":
    case "stop":
    case "unbind":
      return fields(b, ["channel"]) && channels.includes(b.channel);
    case "startup":
      return (fields(b, ["enabled"]) && typeof b.enabled === "boolean") ||
        (fields(b, ["mode"]) && ["codex", "login", "manual"].includes(b.mode));
    case "browse":
      return (
        fields(b, ["kind"]) &&
        ["codex", "workspace", "exports"].includes(b.kind)
      );
    case "answer":
      return (
        fields(b, ["value"]) &&
        typeof b.value === "string" &&
        b.value.length <= 512
      );
    case "dot":
      return (
        single(b) &&
        typeof b.revision === "string" &&
        b.revision.length <= 160 &&
        ((fields(b, ["revision", "disconnect"]) && b.disconnect === true) ||
          (fields(b, [
            "revision",
            "tunnelId",
            "key",
            "push",
            "channels",
            "allowCloudflareDns",
          ]) &&
            typeof b.tunnelId === "string" &&
            b.tunnelId.length <= 120 &&
            typeof b.key === "string" &&
            b.key.length <= 515 &&
            Array.isArray(b.channels) &&
            b.channels.length > 0 &&
            b.channels.length <= channels.length &&
            b.channels.every((n) => channels.includes(n)) &&
            validDotPush(b.push, b.channels) &&
            typeof b.allowCloudflareDns === "boolean"))
      );
    case "config":
      return (
        (fields(b, ["revision", "config"]) ||
          (fields(b, [
            "revision",
            "config",
            "restart",
            "allowFull",
            ...(b?.confirmApprovals === undefined ? [] : ["confirmApprovals"]),
          ]) &&
            (b.confirmApprovals === undefined ||
              validChannelList(b.confirmApprovals)) &&
            validChannelList(b.restart) &&
            typeof b.allowFull === "boolean")) &&
        typeof b.revision === "string" &&
        b.revision.length <= 160 &&
        single(b.config)
      );
    case "pair":
      if (!channels.includes(b.channel) || typeof b.replace !== "boolean")
        return false;
      if (fields(b, ["channel", "replace"])) return true;
      return (
        b.channel === "qq" &&
        fields(b, ["channel", "replace", "manual"]) &&
        fields(b.manual, ["appId", "secret"]) &&
        typeof b.manual.appId === "string" &&
        typeof b.manual.secret === "string" &&
        b.manual.secret.length <= 2048
      );
    default:
      return false;
  }
}
const types = new Map([
  ["/", ["ui/index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["ui/app.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["ui/app.css", "text/css; charset=utf-8"]],
  ["/codex-im-69ceac2d.png", ["../assets/codex-im-69ceac2d.png", "image/png"]],
  ["/codex-im.svg", ["../assets/codex-im.svg", "image/svg+xml"]],
]);
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";
async function body(req) {
  if (
    (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw bad(415, "JSON required.");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    if ((bytes += chunk.length) > 96 * 1024)
      throw bad(413, "Request too large.");
    chunks.push(chunk);
  }
  try {
    const o = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (single(o)) return o;
  } catch {}
  throw bad(400, "Expected a JSON object.");
}
// Handlers deliberately have no access to request URLs or to arbitrary filesystem paths.
export async function openHttp({
  actions,
  port = SETTINGS_PORT,
  load = (p) => readFile(fileURLToPath(new URL(p, import.meta.url))),
}) {
  const cached = new Map();
  const asset = async (p) => {
    if (!cached.has(p)) cached.set(p, await load(p));
    return cached.get(p);
  };
  let origin, host;
  const server = http.createServer(
    { maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 20000 },
    async (req, res) => {
      const send = (n, type, value, extra = {}) => {
        res.writeHead(n, {
          "Content-Type": type,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": CSP,
          "Referrer-Policy": "no-referrer",
          "X-Frame-Options": "DENY",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
          ...extra,
        });
        res.end(req.method === "HEAD" ? undefined : value);
      };
      const json = (n, data, extra) =>
        send(n, "application/json; charset=utf-8", JSON.stringify(data), extra);
      try {
        if (
          req.headers.host !== host ||
          req.socket.remoteAddress !== "127.0.0.1"
        )
          throw bad(403, "Local access only.");
        const path = req.url,
          method = req.method;
        if (method === "GET" || method === "HEAD") {
          if (path === "/open")
            return send(302, "text/plain", "", { Location: "/" });
          const item = types.get(path);
          if (!item) throw bad(404, "Not found.");
          return send(200, item[1], await asset(item[0]));
        }
        if (method !== "POST") throw bad(405, "Method not allowed.");
        if (
          req.headers.origin !== origin ||
          req.headers["x-codex-im"] !== "1" ||
          (req.headers["sec-fetch-site"] &&
            req.headers["sec-fetch-site"] !== "same-origin")
        )
          throw bad(403, "Local settings requests only.");
        const name =
          /^\/api\/(state|start|stop|pair|answer|cancel|unbind|detect|models|config|dot|quit|browse|startup)$/.exec(
            path,
          )?.[1];
        if (!name) throw bad(404, "Not found.");
        const b = await body(req);
        if (!valid(name, b)) throw bad(400, "Invalid request.");
        let result;
        try {
          if (name === "browse") {
            // A dismissed tab or cancelled request must release its OS dialog.
            const controller = new AbortController();
            res.once("close", () => {
              if (!res.writableEnded) controller.abort();
            });
            result = await actions.browse(b, controller.signal);
          } else result = await actions[name](b);
        } catch (e) {
          if (
            e?.name === "SettingsError" &&
            [400, 409, 503].includes(e.statusCode)
          )
            throw bad(e.statusCode, e.message);
          throw bad(
            409,
            e?.publicMessage ||
              (e?.name === "AbortError"
                ? "已取消 / Cancelled."
                : "操作未完成。请检查配置、停止冲突的监听器，然后刷新。Check settings or stop conflicting listeners and refresh."),
          );
        }
        return json(200, result ?? { ok: true });
      } catch (e) {
        if (!res.headersSent && !res.destroyed)
          json(e.httpStatus || 500, {
            error: e.httpStatus ? e.message : "Local operation failed.",
          });
      }
    },
  );
  server.maxConnections = 64;
  server.keepAliveTimeout = 3000;
  const listen = (value) =>
    once(server.listen(value, "127.0.0.1"), "listening");
  try {
    await listen(port);
  } catch (e) {
    // An occupied or reserved port must not prevent message reception.
    if (!port || !["EADDRINUSE", "EACCES"].includes(e.code)) throw e;
    await listen(0);
  }
  host = "127.0.0.1:" + server.address().port;
  origin = "http://" + host;
  return {
    origin,
    temporaryPort: server.address().port !== port,
    async close() {
      const stopped = new Promise((done) => server.close(done));
      server.closeAllConnections();
      await stopped;
    },
  };
}
