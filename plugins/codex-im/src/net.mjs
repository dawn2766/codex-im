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
// Only these fixed, provider-specific hints may cross the Dot tunnel.
export function deliveryHint(error) {
  if (!(error instanceof ApiError)) return;
  const code = Number(error.code);
  if (error.service === "iLink")
    return code === -14
      ? "微信登录已过期。请在 Codex IM 设置中重新绑定。"
      : "请检查最近 24 小时内是否向微信机器人发过私聊。可启动接收后发 /status。";
  if (error.service !== "QQ") return;
  switch (code) {
    case 40034101:
    case 40054003:
      return "机器人不在目标群中。请核对群 OpenID，确认已邀请该机器人。";
    case 40054002:
      return "机器人已被禁言。请检查 QQ 群设置。";
    case 40034105:
      return "QQ 拒绝群通知。请群主在手机 QQ 的群成员列表点机器人头像，在右上角设置中开启「机器人主动在群聊内发言」。";
    case 40034035:
      return "请在 QQ 机器人资料卡开启「允许主动发消息」。";
    case 40034102:
    case 40054013:
      return "QQ 用户已拒收主动消息。";
    case 40034100:
    case 40034145:
    case 40034146:
      return "QQ 主动消息已达频率或每日上限。";
    case 40034111:
      return "QQ 当前时段禁止主动推送（00:00–05:59）。";
    case 40034036:
    case 40034128:
      return "QQ 原消息已超过回复时限或次数限制。";
  }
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
      err?.err_code ?? err?.code ?? err?.errcode,
    );
  }
  const s = await r.text();
  // iLink message_id may exceed JS safe integer range. Keep the exact wire id.
  let j;
  try {
    j = JSON.parse(
      service === "iLink"
        ? s.replace(/("message_id"\s*:\s*)(\d{16,})(?=\s*[,}])/g, '$1"$2"')
        : s,
    );
  } catch {
    throw Error(service + " returned malformed JSON.");
  }
  if (
    (j?.errcode && Number(j.errcode) !== 0) ||
    (j?.ret && Number(j.ret) !== 0) ||
    (service === "QQ" &&
      (Number(j?.code || 0) !== 0 || Number(j?.err_code || 0) !== 0))
  )
    throw new ApiError(
      service,
      r.status,
      j.errcode || j.ret || j.err_code || j.code,
    );
  if (!j || typeof j !== "object" || Array.isArray(j))
    throw Error(service + " returned an invalid response.");
  return j;
}
