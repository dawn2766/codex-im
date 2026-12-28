import { qqBody } from "./format.mjs";
import { qqTyping } from "./typing.mjs";
import { randomBytes, randomInt } from "node:crypto";
import { jsonRequest } from "./net.mjs";
import { boundedText, validId } from "./config.mjs";
import { loadBot } from "./runtime.mjs";
import { groupList, openId, groupContent } from "./qq-groups.mjs";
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
    const group = groups.find((g) => g.id === m.group);
    if (!group?.members.includes(m.sender) || !m.id || m.reply !== m.id)
      throw Error("QQ group reply is missing authorization or a message ID.");
    await deliver(
      { ...groupContent(text), msg_id: m.reply, msg_seq: 1 },
      signal,
      "/groups/" + group.id,
    );
  }
  async function sendGroup(alias, text, member) {
    const group = groups.find((g) => g.notify && g.alias === alias);
    if (!group || (member !== undefined && !group.members.includes(member)))
      throw Error("QQ group or member is not authorized for notifications.");
    await deliver(groupContent(text, member), undefined, "/groups/" + group.id);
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
      dm + "/files",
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

export async function gateway(
  appId,
  secret,
  accept,
  signal,
  factory,
  allowGroups = false,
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
  bot.on("message", async (_ctx, m) => {
    const group =
      m?.kind === "group" &&
      allowGroups &&
      m.rawEventType === "GROUP_AT_MESSAGE_CREATE" &&
      m.msgType !== 104 &&
      openId(m.groupOpenid) &&
      openId(m.senderId);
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
        text: m.content ?? "",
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
