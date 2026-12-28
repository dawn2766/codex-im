import { weixinText } from "./format.mjs";
import { messageText } from "./message-text.mjs";
import { weixinTyping } from "./typing.mjs";
import { randomBytes, randomUUID } from "node:crypto";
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
const base_info = { channel_version: version, bot_agent: "CodexIM/" + version };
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
  async function send(text, ctx, signal, { proactive = false } = {}) {
    requireContext(ctx, proactive);
    await sendItem(
      { type: 1, text_item: { text: weixinText(boundedText(text)) } },
      ctx,
      signal,
    );
  }
  async function sendFile(
    file,
    ctx,
    signal,
    { proactive = false, image = false } = {},
  ) {
    requireContext(ctx, proactive); // Before reserving or uploading any bytes.
    const item = await uploadAttachment(
      file,
      auth.owner,
      call,
      fetcher,
      signal,
      image,
    );
    await sendItem(item, ctx, signal);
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
          (e.code === -14 || e.status === 401 || e.status === 403)
        )
          throw Object.assign(Error("iLink login invalid. Pair again."), {
            code: "EREPAIRREQUIRED",
          });
        await pause(retryDelay(n++), signal);
        continue;
      }
      const messages = Array.isArray(batch.msgs) ? batch.msgs : [];
      for (const m of messages) {
        if (
          m?.message_type !== 1 ||
          m.from_user_id !== auth.owner ||
          m.group_id ||
          m.room_id
        )
          continue;
        const items = Array.isArray(m.item_list) ? m.item_list : [];
        const texts = [],
          voices = [],
          attachments = [];
        let ref;
        for (const item of items) {
          ref ??= item?.ref_msg;
          if (item?.type === 1 && typeof item.text_item?.text === "string")
            texts.push(item.text_item.text);
          else if (item?.type === 3) voices.push(item.voice_item?.text);
          else if (item?.type === 2 || item?.type === 4) attachments.push(item);
        }
        const quoted = ref?.message_item;
        const quote =
          quoted?.text_item?.text ??
          quoted?.voice_item?.text ??
          ref?.title ??
          (ref?.svr_id ? "（微信未提供引用原文）" : undefined);
        const content = messageText(texts.join("\n"), voices, quote);
        const id = m.message_id ?? m.client_id;
        const time = Number(m.create_time_ms);
        if (
          !id ||
          (!content.text.trim() && !attachments.length) ||
          typeof m.context_token !== "string" ||
          !m.context_token.trim() ||
          !Number.isFinite(time) ||
          Math.abs(Date.now() - time) > 300000
        )
          continue;
        const incoming = {
          id: String(id),
          sender: m.from_user_id,
          ...content,
          reply: m.context_token,
        };
        if (attachments.length) {
          incoming.loadAttachments = async (taskSignal) => {
            const { loadAttachments } = await import("./inbound.mjs");
            return loadAttachments("weixin", attachments, taskSignal, fetcher);
          };
        }
        await accept(incoming);
      }
      if (
        typeof batch.get_updates_buf === "string" &&
        store.data.cursor !== batch.get_updates_buf
      )
        await store.update({ cursor: batch.get_updates_buf });
      if (!messages.length) await pause(300, signal);
    }
  }
  return {
    identity: "weixin:" + auth.bot + ":" + auth.owner,
    owner: auth.owner,
    typing: weixinTyping(call, auth.owner),
    pushStatus: () => "微信通知窗口约为你最近一次发消息后的 24 小时。",
    send,
    sendFile,
    listen,
  };
}
