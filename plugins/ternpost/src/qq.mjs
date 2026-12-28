import { randomBytes } from "node:crypto";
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
  async function send(text, replyId) {
    const body = { msg_type: 0, content: boundedText(text) };
    if (replyId) {
      body.msg_id = replyId;
      body.msg_seq = 1;
    }
    const j = await jsonRequest(
      "QQ",
      "https://api.sgroup.qq.com/v2/users/" +
        encodeURIComponent(cfg.owner) +
        "/messages",
      {
        method: "POST",
        headers: {
          Authorization: "QQBot " + (await access()),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      fetcher,
    );
    if (!j?.id)
      throw Error("QQ did not confirm acceptance; do not automatically retry.");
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
