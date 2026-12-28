import { setTimeout as delay } from "node:timers/promises";
import { BlockList, isIPv4 } from "node:net";

const reserved = new BlockList();
for (const [ip, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
])
  reserved.addSubnet(ip, prefix);

export const publicIPv4 = (ip) => isIPv4(ip) && !reserved.check(ip);

export const pause = (ms, signal) => delay(ms, undefined, { signal });
export const retryDelay = (n) =>
  Math.min(30000, 500 * 2 ** Math.min(n, 6)) + Math.floor(Math.random() * 250);
export class ApiError extends Error {
  constructor(service, status, code) {
    super(
      service +
        " returned " +
        status +
        (code
          ? " (code " +
            String(code)
              .replace(/[^0-9-]/g, "")
              .slice(0, 16) +
            ")"
          : ""),
    );
    this.service = service;
    this.status = status;
    this.code = code;
  }
}
export const groupPushGuide =
  "请群主在手机 QQ 的群成员列表点机器人头像，进入右上角设置，开启「机器人主动在群聊内发言」。开启后在群里 @ 机器人发 /status 核对。";

// Only these fixed, provider-specific hints may cross the Dot tunnel.
export function deliveryHint(error) {
  if (!(error instanceof ApiError)) return;
  const code = Number(error.code);
  if (error.service === "iLink") {
    if (code === -14) return "微信登录已过期。请在 Codex IM 设置中重新绑定。";
    if (error.status === 401 || error.status === 403)
      return "微信接口拒绝了请求，请检查微信绑定和授权。";
    if (error.status === 429) return "微信请求过于频繁，请稍后核对发送结果。";
    if (error.status >= 500) return "微信服务暂时异常，请稍后核对发送结果。";
    if (code === -1)
      return "请检查最近 24 小时内是否向微信机器人发过私聊。可启动接收后发 /status。";
    return "微信接口未确认本次请求，请核对绑定和私聊记录。";
  }
  if (error.service !== "QQ") return;
  switch (code) {
    case 40034101:
    case 40054003:
      return "机器人不在目标群中。请核对群 OpenID，确认已邀请该机器人。";
    case 40054002:
      return "机器人已被禁言。请检查 QQ 群设置。";
    case 40034105:
      return "QQ 拒绝了这次群通知，提示群主动发言开关未开启。" + groupPushGuide;
    case 40034035:
      return "请在 QQ 机器人资料卡开启「允许主动发消息」。";
    case 40034102:
    case 40054013:
      return "QQ 用户已拒收主动消息。";
    case 40034100:
    case 40073001:
      return "QQ 主动消息已达频率上限。";
    case 40034145:
    case 40034146:
      return "QQ 主动消息已达每日上限。";
    case 40073004:
      return "QQ 拒绝了这次主动消息，当前没有发送权限。请在目标聊天中用 /status 核对。";
    case 40034111:
      return "QQ 当前时段禁止主动推送（00:00–05:59）。";
    case 40034036:
    case 40034128:
      return "QQ 原消息已超过回复时限或次数限制。";
  }
}
// Both APIs can include several status fields, sometimes with "0" alongside
// a real error. Use the same interpretation for HTTP errors and 200 replies.
function errorCode(service, data) {
  const codes =
    service === "QQ"
      ? [data?.err_code, data?.code, data?.errcode, data?.ret]
      : [data?.errcode, data?.ret];
  return codes.find((value) => value != null && Number(value) !== 0);
}

export async function jsonRequest(
  service,
  url,
  init = {},
  fetcher = fetch,
  ms = 12000,
) {
  const signals = [AbortSignal.timeout(ms)];
  if (init.signal) signals.push(init.signal);
  const r = await fetcher(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.any(signals),
  });
  if (!r.ok) {
    let err;
    try {
      err = await r.json();
    } catch {}
    throw new ApiError(
      service,
      r.status,
      errorCode(service, err) ?? err?.err_code ?? err?.code,
    );
  }
  const s = await r.text();
  // iLink provider IDs may exceed JS safe integer range. Preserve them.
  let j;
  try {
    j = JSON.parse(
      service === "iLink"
        ? s.replace(
            /("(?:message_id|msg_id|svr_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,
            '$1"$2"',
          )
        : s,
    );
  } catch {
    throw Error(service + " returned malformed JSON.");
  }
  const code = errorCode(service, j);
  if (code !== undefined) throw new ApiError(service, r.status, code);
  if (!j || typeof j !== "object" || Array.isArray(j))
    throw Error(service + " returned an invalid response.");
  return j;
}
