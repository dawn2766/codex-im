import { setTimeout as delay } from "node:timers/promises";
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
    this.status = status;
    this.code = code;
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
export function truncate(text, n = 1750) {
  const a = Array.from(text);
  return a.length <= n
    ? text
    : a.slice(0, n - 23).join("") + "\n[… see Codex for more]";
}
