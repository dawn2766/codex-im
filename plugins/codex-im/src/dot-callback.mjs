// Only signed HTTPS callbacks to OpenAI. The optional DoH exception sends a
// public hostname (never a URL, subscription or message) to Cloudflare.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { Agent, request } from "node:https";
import { isIPv4 } from "node:net";
import { publicIPv4 } from "./net.mjs";

export function officialUrl(raw) {
  if (
    typeof raw !== "string" ||
    raw.length > 4096 ||
    !/^https:\/\/[a-zA-Z0-9.-]+(?::443)?\//.test(raw) ||
    /[\s\\#\x00-\x1f\x7f]/.test(raw)
  )
    throw Error("INVALID_CALLBACK");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw Error("INVALID_CALLBACK");
  }
  if (
    url.port ||
    url.username ||
    url.password ||
    url.hostname.length > 253 ||
    !/^(?:[a-z0-9-]{1,63}\.)*(?:chatgpt\.com|openai\.com)$/.test(url.hostname)
  )
    throw Error("INVALID_CALLBACK");
  return url;
}

// Pool only within the same public IP and TLS server name. Every request
// still resolves and validates the address before choosing a socket.
const agent = new Agent({
  keepAlive: true,
  maxFreeSockets: 1,
  maxTotalSockets: 4,
  timeout: 45000,
});

function https(ip, url, headers, signal, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: ip,
        servername: url.hostname,
        port: 443,
        agent,
        rejectUnauthorized: true,
        path: url.pathname + url.search,
        headers: { ...headers, Host: url.hostname },
        method: body ? "POST" : "GET",
        signal,
      },
      (res) => {
        const parts = [];
        let size = 0;
        res.on("data", (chunk) => {
          if ((size += chunk.length) > 16384)
            res.destroy(Error("RESPONSE_TOO_LARGE"));
          else parts.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: Buffer.concat(parts).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

// Cache only the last successful opt-in DoH answer, never the callback URL.
let answer;
async function cloudflare(host, signal) {
  if (answer?.host === host && answer.until > Date.now()) return answer.ips;
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", host);
  url.searchParams.set("type", "A");
  const { status, body } = await https(
    "1.1.1.1",
    url,
    { Accept: "application/dns-json" },
    signal,
  );
  if (status !== 200) throw Error("DNS_FAILED");
  const json = JSON.parse(body);
  if (
    json.Status !== 0 ||
    json.TC ||
    json.Question?.[0]?.name?.replace(/\.$/, "").toLowerCase() !== host ||
    json.Question[0].type !== 1 ||
    !Array.isArray(json.Answer)
  )
    throw Error("DNS_FAILED");
  const records = json.Answer.filter((row) => row.type === 1);
  const ips = records.map((row) => row.data);
  const ttl = Math.min(60, ...records.map((row) => Number(row.TTL)));
  if (ttl > 0 && ips.length && ips.every(publicIPv4))
    answer = { host, ips, until: Date.now() + ttl * 1000 };
  return ips;
}

// The last two parameters are test doubles for offline resolver tests.
export async function resolveCallback(
  raw,
  signal,
  allowCloudflareDns,
  system = lookup,
  fallback = cloudflare,
) {
  const url = officialUrl(raw);
  signal.throwIfAborted();
  const rows = await new Promise((resolve, reject) => {
    const abort = () => reject(Error("TIMEOUT"));
    signal.addEventListener("abort", abort, { once: true });
    system(url.hostname, { family: 4, all: true })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
  let ips = rows.map((row) => row.address);
  if (
    allowCloudflareDns === true &&
    ips.length &&
    ips.every((ip) => isIPv4(ip) && /^198\.1[89]\./.test(ip))
  )
    ips = await fallback(url.hostname, signal);
  if (!ips.length || ips.some((ip) => !publicIPv4(ip)))
    throw Error("UNSAFE_ADDRESS");
  signal.throwIfAborted();
  return { url, ip: ips[0] };
}

export function signingKey(secret) {
  if (
    typeof secret !== "string" ||
    !/^whsec_[a-zA-Z0-9+/]{32,86}={0,2}$/.test(secret)
  )
    throw Error("INVALID_SECRET");
  const raw = secret.slice(6);
  const key = Buffer.from(raw, "base64");
  const canonical = key.toString("base64");
  if (
    key.length < 24 ||
    key.length > 64 ||
    (raw !== canonical && raw !== canonical.replace(/=+$/, ""))
  )
    throw Error("INVALID_SECRET");
  return key;
}

async function send(
  sub,
  id,
  payload,
  signal,
  { allowCloudflareDns, transport },
) {
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > 262144) throw Error("EVENT_TOO_LARGE");
  const target = transport
    ? null
    : await resolveCallback(sub.url, signal, allowCloudflareDns);
  const now = Date.now();
  const timestamp = String(Math.floor(now / 1000));
  const sign = (key) =>
    "v1," +
    createHmac("sha256", signingKey(key))
      .update(id + "." + timestamp + "." + body)
      .digest("base64");
  const signatures = [sign(sub.secret)];
  if (sub.previous && sub.rotateUntil > now)
    signatures.push(sign(sub.previous));
  const headers = {
    "Content-Type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": signatures.join(" "),
    "X-MCP-Subscription-Id": sub.id,
  };
  signal.throwIfAborted();
  if (transport) return transport({ headers, body, signal }); // offline tests only
  return https(target.ip, target.url, headers, signal, body);
}

export async function verifyCallback(sub, signal, config) {
  const id = "msg_verification_" + randomBytes(16).toString("hex");
  const challenge = randomBytes(24).toString("hex");
  try {
    const res = await send(
      sub,
      id,
      { type: "verification", challenge },
      signal,
      config,
    );
    const echo = JSON.parse(res.body)?.challenge;
    if (
      res.status >= 200 &&
      res.status < 300 &&
      typeof echo === "string" &&
      echo.length === challenge.length &&
      timingSafeEqual(Buffer.from(challenge), Buffer.from(echo)) &&
      !signal.aborted
    )
      return;
  } catch {}
  throw Error(signal.aborted ? "timeout" : "challenge_failed");
}

export async function postEvent(sub, event, signal, config) {
  try {
    const res = await send(sub, event.eventId, event, signal, config);
    if (Number.isInteger(res.status) && res.status >= 100 && res.status <= 599)
      return res.status;
  } catch {}
  return 0;
}
