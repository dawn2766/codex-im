import { validId } from "./config.mjs";
import { loadConnector } from "./runtime.mjs";

// Use the upstream connector as a dependency, not as vendored or reimplemented code.
// It owns the q.qq.com binding task, refreshed QR codes, polling and credential exchange.
export async function provisionQQ({
  onQR,
  signal,
  start,
  timeoutMs = 300000,
} = {}) {
  if (typeof onQR !== "function")
    throw Error("QQ QR setup needs a local QR display.");
  signal?.throwIfAborted();
  if (!start) {
    try {
      ({ startQrConnect: start } = await loadConnector());
    } catch {
      throw Error(
        "QQ QR connector unavailable. Install companion dependencies or use the AppID/AppSecret setup.",
      );
    }
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const until = signal ? AbortSignal.any([signal, timeout]) : timeout;
  until.throwIfAborted();
  return new Promise((resolve, reject) => {
    let finished = false,
      dispose;
    const stop = () => {
      const f = dispose;
      dispose = undefined;
      try {
        f?.();
      } catch {
        /* completion is authoritative */
      }
    };
    function finish(fn, value) {
      if (finished) return;
      finished = true;
      until.removeEventListener("abort", cancelled);
      stop();
      fn(value);
    }
    const cancelled = () => finish(reject, until.reason);
    until.addEventListener("abort", cancelled, { once: true });
    try {
      dispose = start(
        {
          onQrDisplayed(raw) {
            if (finished) return;
            try {
              const u = new URL(raw);
              if (u.origin !== "https://q.qq.com" || u.username || u.password)
                throw Error();
              Promise.resolve(onQR(u.href)).catch(() =>
                finish(
                  reject,
                  Error("Could not display QQ pairing code locally."),
                ),
              );
            } catch {
              finish(
                reject,
                Error("QQ pairing did not provide a valid official QR URL."),
              );
            }
          },
          onSuccess(list) {
            if (finished) return;
            const entry =
              Array.isArray(list) && list.length === 1 ? list[0] : undefined;
            if (
              !validId(entry?.appId) ||
              typeof entry?.appSecret !== "string" ||
              !entry.appSecret.trim()
            ) {
              finish(
                reject,
                Error(
                  "QQ did not return credentials for exactly one bot. Use manual setup if needed.",
                ),
              );
              return;
            }
            // Older/limited accounts may not supply an OpenID. The setup wizard
            // must then prove ownership with the nonce DM, never first contact.
            finish(resolve, {
              appId: entry.appId,
              secret: entry.appSecret,
              ...(validId(entry.userOpenid) ? { owner: entry.userOpenid } : {}),
            });
          },
          onFailure() {
            finish(
              reject,
              Error(
                "QQ QR authorization failed. Check the official platform or choose manual setup.",
              ),
            );
          },
        },
        { source: "codex-im", displayQrCodeToConsole: false, signal: until },
      );
      if (finished) stop(); // handles synchronous completion before start returned
    } catch {
      finish(reject, Error("QQ QR authorization could not start."));
    }
  });
}
