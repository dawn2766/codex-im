import { randomBytes, randomInt } from "node:crypto";
import { jsonRequest } from "./net.mjs";
import { boundedText, validId } from "./config.mjs";
export function qqChannel(
  cfg,
  { fetcher = fetch, secret = process.env.TERNPOST_QQ_SECRET } = {},
) {
  if (!validId(cfg.appId) || !validId(cfg.owner) || !secret)
    throw Error("Set QQ appId, owner OpenID and TERNPOST_QQ_SECRET first.");
  let token,
    expires = 0,
    refresh;
  async function access() {
    if (token && Date.now() < expires) return token;
    if (!refresh)
      refresh = (async () => {
        const j = await jsonRequest(
          "QQ",
          "https://bots.qq.com/app/getAppAccessToken",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ appId: cfg.appId, clientSecret: secret }),
          },
          fetcher,
        );
        if (typeof j.access_token !== "string" || !j.access_token)
          throw Error("QQ token response invalid.");
        token = j.access_token;
        expires =
          Date.now() + Math.max(0, Number(j.expires_in || 0) - 75) * 1000;
        return token;
      })().finally(() => {
        refresh = undefined;
      });
    return refresh;
  }
  const base =
    "https://api.sgroup.qq.com/v2/users/" + encodeURIComponent(cfg.owner);
  async function post(endpoint, body, timeoutMs, signal) {
    signal?.throwIfAborted();
    const currentToken = await access();
    signal?.throwIfAborted();
    return jsonRequest(
      "QQ",
      base + endpoint,
      {
        method: "POST",
        headers: {
          Authorization: "QQBot " + currentToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      },
      fetcher,
      timeoutMs,
    );
  }
  async function deliver(body, signal) {
    const j = await post("/messages", body, undefined, signal);
    if (!j?.id)
      throw Error("QQ did not confirm acceptance; do not automatically retry.");
  }
  async function send(text, replyId, signal) {
    const body = { msg_type: 0, content: boundedText(text) };
    if (replyId) Object.assign(body, { msg_id: replyId, msg_seq: 1 });
    await deliver(body, signal);
  }
  // Receives only a pre-authorized file snapshot; never resolves paths or reuses
  // someone else's file_info. A completed upload alone is NOT a sent message.
  async function sendFile({ name, bytes } = {}, replyId, signal) {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length < 1 ||
      bytes.length > 20 * 1024 * 1024
    )
      throw Error("QQ file upload requires a nonempty file up to 20 MiB.");
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name === "." ||
      name === ".." ||
      /[\\/\x00-\x1f\x7f]/u.test(name) ||
      Buffer.byteLength(name, "utf8") > 255
    )
      throw Error(
        "QQ file upload needs a plain filename (no path, up to 255 UTF-8 bytes).",
      );
    const result = await post(
      "/files",
      {
        file_type: 4,
        file_name: name,
        file_data: bytes.toString("base64"),
        srv_send_msg: false,
      },
      60000,
      signal,
    );
    if (typeof result?.file_info !== "string" || !result.file_info.trim())
      throw Error(
        "QQ did not confirm the file upload; no attachment message was sent.",
      );
    await deliver(
      {
        msg_type: 7,
        media: { file_info: result.file_info },
        msg_seq: replyId ? randomInt(2, 65536) : 1,
        ...(replyId ? { msg_id: replyId } : {}),
      },
      signal,
    );
  }
  async function listen(accept, signal) {
    await gateway(
      cfg.appId,
      secret,
      (m) => {
        if (m.sender === cfg.owner) return accept(m);
      },
      signal,
    );
  }
  return {
    identity: "qq:" + cfg.appId + ":" + cfg.owner,
    owner: cfg.owner,
    send,
    sendFile,
    listen,
  };
}

export async function gateway(appId, secret, accept, signal, factory) {
  if (!validId(appId) || !secret)
    throw Error("Set qq.appId and a QQ secret first.");
  const options = {
    appId,
    appSecret: secret,
    accountId: appId,
    intents: 1 << 25,
    transport: "websocket",
    markdownSupport: false,
  };
  const bot = factory
    ? factory(options)
    : new (await import("@tencent-connect/qqbot-nodejs")).QQBot(options);
  bot.on("message", async (_ctx, m) => {
    if (
      m?.kind !== "c2c" ||
      m.author?.isBot ||
      m.senderIsBot ||
      !validId(m.senderId) ||
      typeof m.content !== "string" ||
      !m.messageId
    )
      return;
    const time = Date.parse(m.timestamp);
    if (!Number.isFinite(time) || Date.now() - time > 300000) return;
    await accept({
      id: String(m.messageId),
      sender: m.senderId,
      text: m.content,
      reply: String(m.messageId),
    });
  });
  bot.on("error", () =>
    console.error(
      "QQ transport signaled an error; check connectivity and privileges.",
    ),
  );
  try {
    await bot.start(signal);
  } catch {
    if (!signal.aborted)
      throw Error(
        "QQ gateway unavailable. Check bot credentials, gateway access and IP allowlist.",
      );
  } finally {
    bot.stop();
  }
}
export async function pairQQ(
  appId,
  secret,
  { gatewayFn = gateway, print = console.log, ms = 180000, signal } = {},
) {
  const nonce = "bind " + randomBytes(12).toString("hex");
  const ac = new AbortController();
  let owner;
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    print(
      "Within 3 minutes, send this exact text to YOUR bot in a private DM: " +
        nonce,
    );
    await gatewayFn(
      appId,
      secret,
      async (m) => {
        if (!owner && m.text.trim() === nonce && validId(m.sender)) {
          owner = m.sender;
          ac.abort();
        }
      },
      signal ? AbortSignal.any([signal, ac.signal]) : ac.signal,
    );
    signal?.throwIfAborted();
    if (!owner)
      throw Error("Pairing ended without a matching private message.");
    return owner;
  } finally {
    clearTimeout(timer);
    ac.abort();
  }
}

export { provisionQQ } from "./qq-qr.mjs";
