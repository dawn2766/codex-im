import { qqBody } from "./format.mjs";
import { messageText } from "./message-text.mjs";
import { qqTyping } from "./typing.mjs";
import { uploadQQFile } from "./qq-files.mjs";
import { randomBytes, randomInt } from "node:crypto";
import { ApiError, groupPushGuide, jsonRequest } from "./net.mjs";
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
  async function request(endpoint, body, timeoutMs, signal) {
    signal?.throwIfAborted();
    const currentToken = await access();
    signal?.throwIfAborted();
    return jsonRequest(
      "QQ",
      api + "/v2" + endpoint,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: "QQBot " + currentToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      },
      fetcher,
      timeoutMs,
    ).catch((error) => {
      // Force a refresh on the next request without replaying a message
      // or invalidating a newer token acquired by a concurrent request.
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        token === currentToken
      )
        expires = 0;
      throw error;
    });
  }
  // Read the current chat's outbound switch on every check. Neither the
  // group's inbound message scope nor a bot's admin role grants push access.
  async function allowsPush(group, signal) {
    if (group !== undefined && (!openId(group) || cfg.groupReplies === false))
      return;
    try {
      const endpoint = group ? "/groups/" + group + "/bot_state" : dm + "/info";
      const result = await request(endpoint, undefined, 2200, signal);
      if (typeof result.allow_proactive_msg === "boolean")
        return result.allow_proactive_msg;
    } catch (error) {
      // Only a denial specific to this destination is authoritative. Generic
      // access errors, throttling and failed lookups leave the switch unknown.
      if (!(error instanceof ApiError) || error.service !== "QQ") return;
      const code = Number(error.code);
      if (
        group
          ? code === 40034105
          : [40034035, 40034102, 40054013].includes(code)
      )
        return false;
    }
  }
  async function pushStatus(group, signal) {
    const enabled = await allowsPush(group, signal);
    if (enabled === undefined)
      return "暂时无法查询 QQ 主动通知权限。请稍后再用 /status 核对。";
    const scope = group ? "本群" : "私聊";
    if (enabled)
      return (
        "QQ 显示" + scope + "主动通知已开启。发送仍受频率、配额和时段限制。"
      );
    return (
      "QQ 显示" +
      scope +
      "主动通知已关闭。任务或提醒共 1–3 次，且最后一次在 55 分钟内到期时，仍可回复原消息。\n" +
      (group
        ? "若「接收机器人推送」已打开，请再核对本群设置。" + groupPushGuide
        : "请在机器人资料卡开启「允许主动发消息」，再发 /status 核对。")
    );
  }
  async function deliver(body, signal, destination = dm) {
    const j = await request(destination + "/messages", body, undefined, signal);
    if (!j?.id)
      throw Error("QQ did not confirm acceptance; do not automatically retry.");
  }
  async function send(
    text,
    replyId,
    signal,
    { sequence = 1, literal = false } = {},
  ) {
    const content = boundedText(text);
    const body = literal ? { msg_type: 0, content } : qqBody(content);
    if (replyId) {
      Object.assign(body, { msg_id: replyId, msg_seq: sequence });
      if (
        /^〔\d+\/\d+〕\n/.test(text) &&
        text.endsWith("\n\n发送 /more 继续阅读")
      )
        body.suggest_prompt = [{ text: "/more" }];
    }
    await deliver(body, signal);
  }
  // Replies and notifications have disjoint authorization and payloads. An
  // expired reply must never be retried as a proactive message.
  async function replyGroup(m, text, signal, sequence = 1) {
    if (
      cfg.groupReplies === false ||
      !openId(m.group) ||
      !openId(m.sender) ||
      !m.id ||
      m.reply !== m.id
    )
      throw Error("QQ group replies are off or the reply context is invalid.");
    await deliver(
      { ...groupContent(text), msg_id: m.reply, msg_seq: sequence },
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
  async function sendFile(
    file,
    replyId,
    signal,
    { image = false, video = false } = {},
  ) {
    const file_info = await uploadQQFile(
      file,
      dm,
      request,
      fetcher,
      signal,
      image,
      video,
    );
    await deliver(
      {
        msg_type: 7,
        media: { file_info },
        msg_seq: replyId ? randomInt(5, 65536) : 1,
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
        if (!m.group && m.sender !== cfg.owner) return;
        if (attachments) {
          m.loadAttachments = async (taskSignal) => {
            const { loadAttachments } = await import("./inbound.mjs");
            return loadAttachments("qq", attachments, taskSignal, fetcher, {
              group: !!m.group,
              isolated:
                !!m.group && cfg.groupPermission !== "danger-full-access",
            });
          };
        }
        return accept(m);
      },
      signal,
      factory,
      cfg.groupReplies !== false,
      onState,
    );
  }
  return {
    identity: "qq:" + cfg.appId + ":" + cfg.owner,
    owner: cfg.owner,
    typing: qqTyping(request, dm),
    allowsPush,
    pushStatus,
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
  if (!openId(m.groupOpenid) || !openId(m.senderId)) return;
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
  // The SDK forwards content verbatim. QQ may leave our tag on either end.
  // Keep tags in the user's prose and those belonging to other members.
  const ids = [appId, self?.member_openid, self?.id, self?.user_openid];
  const body = (m.content ?? "").replace(
    /^\s*<@!?([a-zA-Z0-9_-]{1,128})>\s*/u,
    (tag, id) => (ids.includes(id) ? "" : tag),
  );
  const tail = /<@!?([a-zA-Z0-9_-]{1,128})>\s*$/u.exec(body);
  return tail && ids.includes(tail[1])
    ? body.slice(0, tail.index).trimEnd()
    : body;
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
    if (
      signal.aborted ||
      (group ? !allowGroups : m?.kind !== "c2c") ||
      m.author?.isBot ||
      m.raw?.author?.bot === true ||
      m.senderIsBot ||
      Number(m.msgType) === 104 ||
      !validId(m.senderId) ||
      (m.content != null && typeof m.content !== "string") ||
      !m.messageId ||
      String(m.messageId).length > 1024
    )
      return;
    const time = Date.parse(m.timestamp);
    if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 300000) return;
    const body = group ? groupMentionText(m, appId) : (m.content ?? "");
    if (body === undefined) return;
    const attachments = [],
      voices = [];
    if (Array.isArray(m.attachments)) {
      for (const item of m.attachments) {
        if (/^(?:voice$|audio\/)/i.test(item?.content_type))
          voices.push(item.asr_refer_text);
        else attachments.push(item);
      }
    }
    if (!body.trim() && !attachments.length && !voices.length) return;
    const quote =
      Number(m.msgType) === 103 || m.refMsgIdx
        ? m.msgElements?.[0]?.content
        : undefined;
    await accept(
      {
        ...(group ? { group: m.groupOpenid } : { receivedAt: time }),
        ...((m.forwarded || m.raw?.forwarded) && { forwarded: true }),
        id: String(m.messageId),
        sender: m.senderId,
        ...messageText(body, voices, quote),
        ...((Number(m.msgType) === 103 || m.refMsgIdx) &&
          !quote?.trim?.() && { quote: "" }),
        reply: String(m.messageId),
        // QQ replies expire after 60 min. Reserve the scheduler's full
        // five-minute late-delivery allowance, measured from the event.
        replyUntil: Math.min(time, Date.now()) + 55 * 60_000,
      },
      attachments.length ? attachments : undefined,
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
          !m.transcript &&
          !m.quote &&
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
