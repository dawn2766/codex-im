import { weixinText } from "./format.mjs";
import { messageText } from "./message-text.mjs";
import { weixinTyping } from "./typing.mjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createRequire } from "node:module";
import { boundedText, validId } from "./config.mjs";
import { ApiError, jsonRequest, pause, retryDelay } from "./net.mjs";
import { uploadAttachment } from "./weixin-files.mjs";
import { version } from "./version.mjs";

const BASE = "https://ilinkai.weixin.qq.com";
export function origin(s = BASE) {
  const u = new URL(s);
  if (
    u.protocol !== "https:" ||
    !/(^|\.)weixin\.qq\.com$/i.test(u.hostname) ||
    u.username ||
    u.password ||
    u.port ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw Error("Unexpected iLink API origin.");
  return u.origin;
}
const qrStatuses = new Set([
  "wait",
  "scaned",
  "scaned_but_redirect",
  "need_verifycode",
  "confirmed_but_need_verifycode",
  "confirmed",
  "expired",
  "verify_code_blocked",
]);
// Tencent parses the upstream adapter version before the host suffix.
const base_info = {
  channel_version: "3.0.0-beta-1/codex-im-" + version,
  bot_agent: "CodexIM/" + version,
};
function headers(token) {
  return {
    "Content-Type": "application/json",
    "iLink-App-Id": "bot",
    "iLink-App-ClientVersion": "256",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": Buffer.from(String(randomBytes(4).readUInt32BE())).toString(
      "base64",
    ),
    ...(token ? { Authorization: "Bearer " + token } : {}),
  };
}
async function promptPin(signal) {
  if (!process.stdin.isTTY)
    throw Error("Phone verification requires a local interactive terminal.");
  process.stderr.write("Enter the digits shown by your WeChat app (hidden): ");
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(_c, _e, cb) {
        cb();
      },
    }),
    terminal: true,
  });
  try {
    return (await rl.question("", { signal })).trim();
  } finally {
    rl.close();
    process.stderr.write("\n");
  }
}
export async function login({
  print = console.log,
  fetcher = fetch,
  signal,
  qrDisplay,
  onStatus,
  readPin = promptPin,
  wait = pause,
} = {}) {
  const q = await jsonRequest(
    "iLink",
    BASE + "/ilink/bot/get_bot_qrcode?bot_type=3",
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ local_token_list: [] }),
      signal,
    },
    fetcher,
  );
  if (!q.qrcode || !q.qrcode_img_content)
    throw Error("iLink did not issue a QR code.");
  if (qrDisplay) await qrDisplay(q.qrcode_img_content);
  else {
    try {
      createRequire(import.meta.url)("qrcode-terminal").generate(
        q.qrcode_img_content,
        { small: true },
      );
    } catch {}
    print("Pair using this temporary QR link: " + q.qrcode_img_content);
  }
  let previousStatus;
  let host = BASE,
    pin,
    attempts = 0,
    failures = 0;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const deadlineSignal = AbortSignal.timeout(
      Math.max(1, deadline - Date.now()),
    );
    const pollSignal = signal
      ? AbortSignal.any([signal, deadlineSignal])
      : deadlineSignal;
    let r;
    try {
      const u = new URL("/ilink/bot/get_qrcode_status", host);
      u.searchParams.set("qrcode", q.qrcode);
      if (pin) u.searchParams.set("verify_code", pin);
      r = await jsonRequest(
        "iLink",
        u.toString(),
        { headers: headers(), signal: pollSignal },
        fetcher,
        40000,
      );
      failures = 0;
    } catch (e) {
      signal?.throwIfAborted();
      if (
        e instanceof TypeError ||
        e?.name === "TimeoutError" ||
        (e instanceof ApiError && (e.status >= 500 || e.status === 429))
      ) {
        await wait(
          Math.min(retryDelay(failures++), Math.max(0, deadline - Date.now())),
          signal,
        );
        continue;
      }
      throw e;
    }
    if (r.status !== previousStatus) {
      previousStatus = r.status;
      if (onStatus)
        await onStatus(qrStatuses.has(r.status) ? r.status : "unknown");
    }
    if (
      ["need_verifycode", "confirmed_but_need_verifycode"].includes(r.status)
    ) {
      if (++attempts > 3)
        throw Error("Phone verification was not accepted; pairing stopped.");
      pin = await readPin(pollSignal);
      if (!/^\d{2,12}$/.test(pin))
        throw Error("Invalid phone verification code; no credentials saved.");
      continue;
    }
    if (r.status === "scaned" || r.status === "scaned_but_redirect")
      pin = undefined;
    if (r.status === "confirmed") {
      if (!r.bot_token || !validId(r.ilink_user_id))
        throw Error("Binding did not return an owner and token.");
      return {
        token: r.bot_token,
        owner: r.ilink_user_id,
        base: origin(r.baseurl || BASE),
        bot: r.ilink_bot_id || "",
      };
    }
    if (r.status === "scaned_but_redirect" && r.redirect_host) {
      host = origin("https://" + r.redirect_host);
    } else if (!["wait", "scaned"].includes(r.status))
      throw Error(
        "Binding needs attention (" +
          (qrStatuses.has(r.status) ? r.status : "unknown") +
          "). This pairing attempt cannot complete; no credentials were saved.",
      );
    await wait(1500, signal);
  }
  throw Error("QR expired; run pairing again.");
}

function messageId(value) {
  if (typeof value === "string") return value.trim() || undefined;
  if (Number.isSafeInteger(value) && value > 0) return String(value);
}

// Tencent/openclaw-weixin's partial_text counts occurrences of each marker.
// Some clients count the end from the start marker, others from the beginning.
function selectedText(text, { start, startindex, end, endindex, quotemd5 }) {
  function find(marker, index, offset) {
    if (typeof marker !== "string" || !marker || !Number.isSafeInteger(index))
      return -1;
    for (let i = 0; i <= index; i++) {
      const found = text.indexOf(marker, offset);
      if (found < 0 || i === index) return found;
      offset = found + marker.length;
    }
    return -1;
  }
  const from = find(start, startindex, 0);
  if (from < 0) return;
  for (const offset of [0, from + start.length]) {
    const to = find(end, endindex, offset);
    if (to < from) continue;
    const value = text.slice(from, to + end.length);
    if (
      !quotemd5 ||
      (typeof quotemd5 === "string" &&
        createHash("md5").update(value).digest("hex") ===
          quotemd5.toLowerCase())
    )
      return value;
  }
}

const mediaFields = new Map([
  [2, ["image_item", "图片"]],
  [4, ["file_item", "文件"]],
  [5, ["video_item", "视频"]],
]);

// Read just one level of references in this event. Never resolve an ID from
// history, treat a quote as the sender's own text, or fetch the voice clip.
function quoteText(ref, fallback) {
  const item = ref.message_item;
  const title = typeof ref.title === "string" ? ref.title.trim() : "";
  const media = mediaFields.get(item?.type);
  if (media) {
    const [field, label] = media;
    const source = item[field]?.media;
    const attached =
      fallback && (source?.full_url || source?.encrypt_query_param);
    if (attached) fallback.set(attached, item);
    return [
      title,
      attached
        ? "（引用" + label + "见附件）"
        : "（引用" + label + "未附原件）",
    ]
      .filter(Boolean)
      .join(" ");
  }
  const text = [item?.text_item?.text, item?.voice_item?.text].find(
    (s) => typeof s === "string" && s.trim(),
  );
  if (text && ref.partial_text)
    return selectedText(text, ref.partial_text) || "（未能定位微信引用的选段）";
  return (
    text ||
    title ||
    (item?.type === 3
      ? "（微信未提供引用语音的转写）"
      : "（微信未提供引用原文）")
  );
}

function incomingContent(items) {
  const texts = [],
    voices = [],
    attachments = [],
    refs = [];
  let itemId;
  for (const item of items) {
    itemId ??= messageId(item?.msg_id);
    if (item?.ref_msg) refs.push(item.ref_msg);
    if (item?.type === 1 && typeof item.text_item?.text === "string")
      texts.push(item.text_item.text);
    else if (item?.type === 3) voices.push(item.voice_item?.text);
    else if (mediaFields.has(item?.type)) attachments.push(item);
  }
  const content = messageText(texts.join("\n"), voices);
  if (
    !refs.length ||
    content.notice ||
    (!content.text.trim() && !attachments.length)
  ) {
    return { itemId, content, attachments };
  }
  // A reference can be repeated on several items in one event. Download
  // each quoted media ticket once, and only in the absence of direct files.
  const fallback = attachments.length ? undefined : new Map();
  const quotes = new Set(refs.map((ref) => quoteText(ref, fallback)));
  content.quote = [...quotes].join("\n").trim();
  if (fallback) for (const item of fallback.values()) attachments.push(item);
  return { itemId, content, attachments };
}

// A local estimate, never an authorization check. Older stores have no timestamp.
export function weixinWindow(at) {
  const now = Date.now();
  if (!Number.isSafeInteger(at) || at <= 0 || at > now) return null;
  const until = at + 86400000;
  return {
    estimatedUntil: new Date(until).toISOString(),
    expired: until <= now,
  };
}

export function weixinChannel(auth, { fetcher = fetch } = {}) {
  const base = origin(auth.base);
  if (!validId(auth.owner) || !auth.token)
    throw Error("Invalid iLink binding.");
  const call = (name, body, signal, ms) =>
    jsonRequest(
      "iLink",
      base + "/ilink/bot/" + name,
      {
        method: "POST",
        headers: headers(auth.token),
        body: JSON.stringify({ ...body, base_info }),
        signal,
      },
      fetcher,
      ms,
    );
  function requireContext(ctx, proactive) {
    if (proactive && ctx === undefined) return;
    if (typeof ctx !== "string" || !ctx.trim())
      throw Error("No reply context. Send the bot a private message first.");
  }
  function sendItem(item, ctx, signal) {
    return call(
      "sendmessage",
      {
        msg: {
          from_user_id: "",
          to_user_id: auth.owner,
          client_id: randomUUID(),
          message_type: 2,
          message_state: 2,
          item_list: [item],
          context_token: ctx,
        },
      },
      signal,
    );
  }
  async function send(
    text,
    ctx,
    signal,
    { proactive = false, literal = false } = {},
  ) {
    requireContext(ctx, proactive);
    const content = boundedText(text);
    await sendItem(
      { type: 1, text_item: { text: literal ? content : weixinText(content) } },
      ctx,
      signal,
    );
  }
  async function sendFile(
    file,
    ctx,
    signal,
    { proactive = false, image = false, video = false } = {},
  ) {
    requireContext(ctx, proactive); // Before reserving or uploading any bytes.
    if (image && video) throw Error("Choose either an image or video preview.");
    const item = await uploadAttachment(
      file,
      auth.owner,
      call,
      fetcher,
      signal,
      image,
      video,
    );
    await sendItem(item, ctx, signal);
  }
  // WeChat sends a multiselect and its caption as separate messages, often
  // across polls. Keep the tickets private to this account and the live turn.
  const media = new WeakMap();
  function collectMedia(first, signal) {
    const items = media.get(first);
    if (!items || first.text.trim() || first.quote || items.length > 9) return;
    let current = first,
      settled = false;
    const { promise, resolve } = Promise.withResolvers();
    const timer = setTimeout(finish, 3000);
    timer.unref?.();
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve({ ...current, loadAttachments: first.loadAttachments });
    }
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
    return {
      ready: promise,
      add(next) {
        if (settled) return false;
        const extra = media.get(next);
        if (
          next.sender !== first.sender ||
          next.quote ||
          next.notice ||
          next.text.trimStart().startsWith("/") ||
          (next.loadAttachments && !extra) ||
          !(
            next.receivedAt >= current.receivedAt &&
            next.receivedAt - first.receivedAt <= 3000
          )
        ) {
          finish();
          return false;
        }
        // A tenth item rejects this batch as a whole in loadAttachments.
        if (extra) items.push(...extra.slice(0, 10 - items.length));
        current = next;
        if (next.text.trim() || items.length > 9) finish();
        return true;
      },
    };
  }
  async function listen(accept, signal, store) {
    let n = 0;
    while (!signal.aborted) {
      let batch;
      try {
        batch = await call(
          "getupdates",
          { get_updates_buf: store.data.cursor || "" },
          signal,
          42000,
        );
        n = 0;
      } catch (e) {
        if (signal.aborted) break;
        if (
          e instanceof ApiError &&
          (Number(e.code) === -14 || e.status === 401 || e.status === 403)
        )
          throw Object.assign(Error("iLink login invalid. Pair again."), {
            code: "EREPAIRREQUIRED",
          });
        await pause(retryDelay(n++), signal);
        continue;
      }
      const messages = Array.isArray(batch.msgs) ? batch.msgs : [];
      for (const m of messages) {
        // A partially consumed batch must be read again on restart. The
        // bridge has already persisted receipts for its accepted prefix.
        if (signal.aborted) return;
        if (
          m?.message_type !== 1 ||
          m.from_user_id !== auth.owner ||
          m.group_id ||
          m.room_id
        )
          continue;
        const time = Number(m.create_time_ms);
        if (
          typeof m.context_token !== "string" ||
          !m.context_token.trim() ||
          !Number.isFinite(time) ||
          Math.abs(Date.now() - time) > 300000
        )
          continue;
        const { itemId, content, attachments } = incomingContent(
          Array.isArray(m.item_list) ? m.item_list : [],
        );
        const id = messageId(m.message_id) ?? itemId ?? messageId(m.client_id);
        if (!id || (!content.text.trim() && !attachments.length)) continue;
        const incoming = {
          id,
          receivedAt: time,
          ...(m.forwarded && { forwarded: true }),
          sender: m.from_user_id,
          ...content,
          reply: m.context_token,
        };
        if (attachments.length) {
          media.set(incoming, attachments);
          incoming.loadAttachments = async (taskSignal) => {
            const { loadAttachments } = await import("./inbound.mjs");
            return loadAttachments("weixin", attachments, taskSignal, fetcher);
          };
        }
        await accept(incoming);
      }
      if (signal.aborted) return;
      const advanced =
        typeof batch.get_updates_buf === "string" &&
        batch.get_updates_buf &&
        store.data.cursor !== batch.get_updates_buf;
      if (advanced) await store.update({ cursor: batch.get_updates_buf });
      if (!signal.aborted && (!messages.length || !advanced))
        await pause(300, signal);
    }
  }
  return {
    identity: "weixin:" + auth.bot + ":" + auth.owner,
    owner: auth.owner,
    typing: weixinTyping(call, auth.owner),
    collectMedia,
    pushStatus(_group, _signal, lastInboundAt) {
      const estimate = weixinWindow(lastInboundAt);
      if (!estimate) return "微信回复窗口约为最近一次私聊后的 24 小时。";
      if (estimate.expired)
        return "微信 24 小时回复窗口可能已过，请私聊机器人刷新。";
      const time = new Date(estimate.estimatedUntil).toLocaleString("sv-SE", {
        hour12: false,
      });
      return (
        "微信 24 小时回复窗口预计至 " +
        time.slice(0, 16) +
        "（电脑时间）。再次私聊可刷新。"
      );
    },
    send,
    sendFile,
    listen,
  };
}
