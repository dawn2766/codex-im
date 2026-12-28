import { qqBody } from "./format.mjs";
import { qqTyping } from "./typing.mjs";
import { uploadQQFile } from "./qq-files.mjs";
import { randomBytes, randomInt } from "node:crypto";
import { jsonRequest } from "./net.mjs";
import { boundedText, validId } from "./config.mjs";
import { loadBot } from "./runtime.mjs";
import { groupList, openId, groupContent, groupAddress } from "./qq-groups.mjs";
const api = "https://api.bot.qq.com";
export function qqChannel(
  cfg,
  { fetcher = fetch, secret = process.env.CODEX_IM_QQ_SECRET, factory } = {},
) {
  if (!validId(cfg.appId) || !validId(cfg.owner) || !secret)
    throw Error("Set QQ appId, owner OpenID and CODEX_IM_QQ_SECRET first.");
  const groups = groupList(cfg.groups);
  let token,
    expires = 0,
    refresh;
  async function access() {
    if (token && Date.now() < expires) return token;
    if (!refresh)
      refresh = (async () => {
        const j = await jsonRequest(
          "QQ",
          api + "/app/getAppAccessToken",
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
  const dm = "/users/" + encodeURIComponent(cfg.owner);
  async function post(endpoint, body, timeoutMs, signal) {
    signal?.throwIfAborted();
    const currentToken = await access();
    signal?.throwIfAborted();
    return jsonRequest(
      "QQ",
      api + "/v2" + endpoint,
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
  async function deliver(body, signal, destination = dm) {
    const j = await post(destination + "/messages", body, undefined, signal);
    if (!j?.id)
      throw Error("QQ did not confirm acceptance; do not automatically retry.");
  }
  async function send(text, replyId, signal, { sequence = 1 } = {}) {
    const body = qqBody(boundedText(text));
    if (replyId) Object.assign(body, { msg_id: replyId, msg_seq: sequence });
    await deliver(body, signal);
  }
  // Replies and notifications have disjoint authorization and payloads. An
  // expired reply must never be retried as a proactive message.
  async function replyGroup(m, text, signal) {
    if (
      cfg.groupReplies === false ||
      !openId(m.group) ||
      !openId(m.sender) ||
      !m.id ||
      m.reply !== m.id
    )
      throw Error("QQ group replies are off or the reply context is invalid.");
    await deliver(
      { ...groupContent(text), msg_id: m.reply, msg_seq: 1 },
      signal,
      "/groups/" + m.group,
    );
  }
  async function sendGroup(target, text, member, signal) {
    const id = groupAddress(groups, target);
    await deliver(groupContent(text, member), signal, "/groups/" + id);
  }
  // Receives only a pre-authorized file snapshot; never resolves paths or reuses
  // someone else's file_info. A completed upload alone is NOT a sent message.
  async function sendFile(file, replyId, signal) {
    const file_info = await uploadQQFile(file, dm, post, fetcher, signal);
    await deliver(
      {
        msg_type: 7,
        media: { file_info },
        msg_seq: replyId ? randomInt(2, 65536) : 1,
        ...(replyId ? { msg_id: replyId } : {}),
      },
      signal,
    );
  }
  async function listen(accept, signal, _store, onState) {
    await gateway(
      cfg.appId,
      secret,
      (m, attachments) => {
        if (m.group) return accept(m);
        if (m.sender !== cfg.owner) return;
        if (attachments) {
          m.loadAttachments = async (taskSignal) => {
            const { loadAttachments } = await import("./inbound.mjs");
            return loadAttachments("qq", attachments, taskSignal, fetcher);
          };
        }
        return accept(m);
      },
      signal,
      factory,
      true,
      onState,
    );
  }
  return {
    identity: "qq:" + cfg.appId + ":" + cfg.owner,
    owner: cfg.owner,
    typing: qqTyping(post, dm),
    send,
    sendFile,
    replyGroup,
    sendGroup,
    listen,
  };
}

// In @-only mode Tencent removes our mention before dispatch. In full-group
// mode only the server's structured self mention authorizes a group event.
// A literal marker typed in content or a mention of everyone is insufficient.
function groupMentionText(m, appId) {
  if (
    !openId(m.groupOpenid) ||
    !openId(m.senderId) ||
    Number(m.msgType) === 104 ||
    typeof m.content !== "string"
  )
    return;
  const self = Array.isArray(m.mentions)
    ? m.mentions.find(
        (item) =>
          item?.is_you === true &&
          (item.scope == null || item.scope === "single"),
      )
    : undefined;
  if (
    m.rawEventType !== "GROUP_AT_MESSAGE_CREATE" &&
    !(m.rawEventType === "GROUP_MESSAGE_CREATE" && self)
  )
    return;
  // Group markers use the bot's member_openid, which may differ from appId.
  // Leave any other member's tag and the user's message body intact.
  return m.content.replace(
    /^\s*<@!?([a-zA-Z0-9_-]{1,128})>\s*/u,
    (prefix, id) =>
      [appId, self?.member_openid, self?.id, self?.user_openid].includes(id)
        ? ""
        : prefix,
  );
}

export async function gateway(
  appId,
  secret,
  accept,
  signal,
  factory,
  allowGroups = false,
  onState,
) {
  if (!validId(appId) || !secret)
    throw Error("Set qq.appId and a QQ secret first.");
  const options = {
    appId,
    appSecret: secret,
    accountId: appId,
    tokenBaseUrl: api,
    baseUrl: api,
    intents: 1 << 25,
    transport: "websocket",
    markdownSupport: false,
  };
  const bot = factory ? factory(options) : new (await loadBot()).QQBot(options);
  if (onState) {
    const report = (state) => {
      if (!signal.aborted) onState(state);
    };
    bot.on("ready", () => report("ready"));
    bot.on("resumed", () => report("ready"));
    bot.on("disconnected", () => report("retrying"));
  }
  bot.on("message", async (_ctx, m) => {
    const group = m?.kind === "group";
    const text = group && allowGroups ? groupMentionText(m, appId) : undefined;
    if (group && !text?.trim()) return;
    const attachments =
      !group && Array.isArray(m?.attachments) && m.attachments.length
        ? m.attachments
        : undefined;
    if (
      signal.aborted ||
      (!group && m?.kind !== "c2c") ||
      m.author?.isBot ||
      m.raw?.author?.bot === true ||
      m.senderIsBot ||
      !validId(m.senderId) ||
      (typeof m.content !== "string" && !(attachments && m.content == null)) ||
      !m.messageId ||
      String(m.messageId).length > 1024
    )
      return;
    const time = Date.parse(m.timestamp);
    if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 300000) return;
    await accept(
      {
        ...(group ? { group: m.groupOpenid } : {}),
        id: String(m.messageId),
        sender: m.senderId,
        text: group ? text : (m.content ?? ""),
        reply: String(m.messageId),
      },
      attachments,
    );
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
        if (
          !owner &&
          !m.group &&
          m.text.trim() === nonce &&
          validId(m.sender)
        ) {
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
