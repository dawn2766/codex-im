// Private Dotmail transport. The only variable destination is a Dot address.
// No message source, attachment, remote image or mailbox write is requested.
import { loadMail } from "./runtime.mjs";

const providers = {
  gmail: { server: "gmail.com", owners: ["gmail.com", "googlemail.com"], mx: ["mx.google.com"] },
  qq: { server: "qq.com", owners: ["qq.com", "foxmail.com"], mx: ["qq.com", "foxmail.com"] },
  163: { server: "163.com", owners: ["163.com"], mx: ["163.com", "netease.com"] },
  126: { server: "126.com", owners: ["126.com"], mx: ["126.com", "163.com", "netease.com"] },
  icloud: {
    server: "mail.me.com",
    owners: ["icloud.com", "me.com", "mac.com"],
    mx: ["icloud.com", "me.com", "apple.com"],
  },
};
const controls = /[\x00-\x1f\x7f\u2028\u2029]/u;
const messageID = /<[a-z0-9_.+=~-]{1,240}@[a-z0-9._-]{1,190}>/gi;
const validID = (s) => typeof s === "string" && s.length < 440 && s.match(messageID)?.[0] === s;
const maxMail = 256 * 1024,
  maxText = 80 * 1024,
  batch = 10;

export function validateMail(input) {
  const { provider, owner, address, password } = input ?? {};
  if (typeof provider !== "string" || !Object.hasOwn(providers, provider))
    throw Error("Choose a supported email provider.");
  const email = (s) => (typeof s === "string" && !controls.test(s) ? s.trim().toLowerCase() : "");
  const user = email(owner),
    dot = email(address);
  if (
    !/^[a-z0-9_+.-]{1,64}@[a-z.0-9]+$/.test(user) ||
    /\.@|^\.|\.\./.test(user) ||
    !providers[provider].owners.includes(user.split("@")[1])
  )
    throw Error("Use your ChatGPT account email at the selected provider.");
  if (
    !/^[a-z0-9.-]{1,30}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?dotmail\.com$/.test(dot) ||
    /\.@|^\.|\.\./.test(dot)
  )
    throw Error("Copy the full address from your Dot profile.");
  const pass =
    typeof password === "string" && provider === "gmail"
      ? password.replaceAll(" ", "")
      : password;
  if (typeof pass !== "string" || !/^[!-~]{6,256}$/.test(pass))
    throw Error("Enter an app-specific password or mail authorization code.");
  return { provider, owner: user, address: dot, password: pass };
}

// Treat missing authentication as unknown. Only the receiving provider's
// first result can positively identify a sender for unsolicited updates.
function authentication(headers, mx, domain) {
  const results = headers.filter((h) => h.key === "authentication-results");
  if (
    headers.some((h) => h.key === "received-spf" && /^\s*(?:soft)?fail\b/i.test(h.value)) ||
    results.some((h) => /\b(?:spf|dkim|dmarc)\s*=\s*(?:(?:soft)?fail|permerror)\b/i.test(h.value))
  )
    return null;
  // Don't skip a newer untrusted result to find a buried "pass".
  const trusted = results[0]?.value.trim().toLowerCase();
  const host = trusted?.split(/[;\s]/, 1)[0];
  if (!host || !mx.some((d) => host === d || host.endsWith("." + d))) return false;
  return trusted
    .split(";")
    .slice(1)
    .some((field) => {
      field = field.replace(/\([^()]*\)/g, "");
      const method = field.trim().match(/^(dmarc|dkim)\s*=\s*pass\b/)?.[1];
      if (!method) return false;
      const match =
        method === "dmarc"
          ? /\bheader\.from=([a-z0-9.-]+)(?:\s|$)/
          : /\bheader\.(?:d|i)=(?:[^@\s]*@)?([a-z0-9.-]+)(?:\s|$)/;
      return field.match(match)?.[1] === domain;
    });
}

function textPart(node) {
  if (
    !node ||
    node.disposition === "attachment" ||
    node.dispositionParameters?.filename ||
    node.parameters?.name
  )
    return;
  if (node.type === "text/plain" || node.type === "text/html") return node;
  if (!node.type.startsWith("multipart/")) return;
  let html;
  for (const child of node.childNodes ?? []) {
    const part = textPart(child);
    if (part?.type === "text/plain") return part;
    html ??= part;
  }
  return html;
}

// Extract inert text in a single pass. Never create a DOM or follow links.
function htmlText(html) {
  const text = [];
  let skip;
  for (const [token] of html.matchAll(/<[^<>]*>|[^<>]+/g)) {
    if (!token.startsWith("<")) {
      if (!skip) text.push(token);
      continue;
    }
    const tag = token.match(/^<(\/?\w+)/)?.[1].toLowerCase();
    if (skip) {
      if (tag === "/" + skip) skip = undefined;
    } else if (tag === "blockquote" || /\b(?:gmail_quote|divRplyFwdMsg)\b/i.test(token)) break;
    else if (["head", "style", "script"].includes(tag)) skip = tag;
    else if (/^(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])$/.test(tag)) text.push("\n");
  }
  const entities = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
  return text.join("").replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, key) => entities[key]);
}

function replyText(message) {
  const text = message.text ?? htmlText(message.html ?? "");
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const quoted = lines.findIndex((line) =>
    /^\s*(?:>|-{2,}\s*(?:original message|forwarded message|原始邮件)|On .{1,500} wrote:|在.{1,500}写道[:：]|发件人[:：])/i.test(
      line,
    ),
  );
  return lines
    .slice(0, quoted < 0 ? lines.length : quoted)
    .join("\n")
    .trim();
}

async function readMessage(imap, mail, auth, PostalMime) {
  const { uid, headers, envelope, bodyStructure } = mail;
  const only = (list, who) => list?.length === 1 && list[0].address?.toLowerCase() === who;
  if (
    !only(envelope?.from, auth.address) ||
    !only(envelope.to, auth.owner) ||
    envelope.cc?.length ||
    envelope.bcc?.length ||
    !headers ||
    headers.length > 32768 ||
    mail.size > maxMail
  )
    return;
  const part = textPart(bodyStructure);
  if (!part || part.size > maxText) return;
  const key = part.part ?? "text";
  if (!/^(?:text|\d+(?:\.\d+)*)$/.test(key)) return;
  const meta = await PostalMime.parse(headers, { maxHeadersSize: 32768 }).catch(() => null);
  if (
    !meta ||
    !validID(meta.messageId) ||
    (meta.inReplyTo && !validID(meta.inReplyTo)) ||
    (meta.references && !meta.references.match(messageID)) ||
    ["from", "to", "message-id", "subject", "in-reply-to", "references"].some(
      (key) => meta.headers.filter((h) => h.key === key).length > 1,
    )
  )
    return;
  const authenticated = authentication(
    meta.headers,
    providers[auth.provider].mx,
    auth.address.split("@")[1],
  );
  if (authenticated === null) return;
  // Request only this MIME part with PEEK. Rebuild a minimal, validated
  // content header so PostalMime decodes the charset and transfer encoding.
  const charset = part.parameters?.charset || "utf-8",
    encoding = part.encoding || "8bit";
  if (
    !/^[a-z0-9_.-]{1,48}$/i.test(charset) ||
    !/^(?:7bit|8bit|binary|quoted-printable|base64)$/i.test(encoding)
  )
    return;
  const result = await imap.fetchOne(
    String(uid),
    {
      bodyParts: [{ key, maxLength: maxText + 1 }],
    },
    { uid: true },
  );
  const bytes = result?.bodyParts?.get(key);
  if (!bytes || bytes.length > maxText || result.uid !== uid) return;
  const preamble =
    "Content-Type: " +
    part.type +
    "; charset=" +
    charset +
    "\r\nContent-Transfer-Encoding: " +
    encoding +
    "\r\n\r\n";
  const body = await PostalMime.parse(Buffer.concat([Buffer.from(preamble), bytes])).catch(
    () => null,
  );
  const text = body && replyText(body);
  if (!text) return;
  return {
    uid,
    authenticated,
    text,
    subject: (meta.subject ?? "").slice(0, 512),
    messageId: meta.messageId,
    inReplyTo: meta.inReplyTo ?? "",
    references: meta.references?.match(messageID)?.slice(-32) ?? [],
  };
}

async function scanInbox(imap, auth, PostalMime, after) {
  const box = await imap.mailboxOpen("INBOX", { readOnly: true });
  const cursor = { validity: String(box.uidValidity), uid: box.uidNext - 1 };
  if (!/^[1-9]\d*$/.test(cursor.validity) || !Number.isSafeInteger(cursor.uid) || cursor.uid < 0)
    throw Error("Invalid mailbox cursor.");
  const messages = [];
  if (
    after?.validity !== cursor.validity ||
    !Number.isSafeInteger(after.uid) ||
    after.uid < 0 ||
    after.uid >= cursor.uid
  )
    return { cursor, messages };
  // Bound UID windows even across a long offline interval. A closed upper
  // bound avoids IMAP's reversed n:* range and concurrent-delivery races.
  cursor.uid = Math.min(cursor.uid, after.uid + 4096);
  const found = await imap.search(
    {
      uid: after.uid + 1 + ":" + cursor.uid,
      from: auth.address,
      smaller: maxMail + 1,
    },
    { uid: true },
  );
  if (!Array.isArray(found)) throw Error("Inbox search refused.");
  const ids = [
    ...new Set(found.filter((id) => Number.isInteger(id) && id > after.uid && id <= cursor.uid)),
  ].sort((a, b) => a - b);
  if (ids.length > batch) cursor.uid = ids[batch - 1];
  if (ids.length) {
    const selected = ids.slice(0, batch);
    const rows = await imap.fetchAll(
      selected,
      {
        envelope: true,
        size: true,
        bodyStructure: true,
        headers: [
          "From",
          "To",
          "Subject",
          "Message-ID",
          "In-Reply-To",
          "References",
          "Authentication-Results",
          "Received-SPF",
        ],
      },
      { uid: true },
    );
    for (const row of rows.sort((a, b) => a.uid - b.uid)) {
      if (!selected.includes(row.uid)) continue;
      const msg = await readMessage(imap, row, auth, PostalMime);
      if (msg) messages.push(msg);
    }
  }
  return { cursor, messages };
}

export async function openMail(input, load = loadMail) {
  const auth = validateMail(input);
  const { server } = providers[auth.provider];
  const starttls = auth.provider === "icloud";
  const options = {
    auth: { user: auth.owner, pass: auth.password },
    logger: false,
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 30000,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
  };
  let smtp, ImapFlow, PostalMime;
  try {
    const sdk = await load();
    ({ ImapFlow, PostalMime } = sdk);
    smtp = sdk.nodemailer.createTransport({
      ...options,
      host: "smtp." + server,
      port: starttls ? 587 : 465,
      secure: !starttls,
      requireTLS: starttls,
      dnsTimeout: 12000,
      disableFileAccess: true,
      disableUrlAccess: true,
      debug: false,
    });
  } catch {
    throw Error("Dotmail unavailable. Verify the mail connection in local settings.");
  }
  let client, wake,
    closed = false;
  function disconnect() {
    const current = client;
    client = undefined;
    current?.close();
  }
  async function scan(after) {
    try {
      if (closed) throw Error();
      if (!client?.usable) {
        disconnect();
        const next = new ImapFlow({
          ...options,
          host: "imap." + server,
          port: 993,
          secure: true,
          disableAutoIdle: !wake,
          maxIdleTime: 240_000,
          disableBinary: true,
          disableCompression: true,
          maxLiteralSize: maxMail,
          maxResponseSize: 2 * maxMail,
          clientInfo: { name: "Codex IM" },
        });
        client = next;
        const changed = () => {
          if (client === next && !closed) wake?.();
        };
        next.on("exists", ({ count, prevCount }) => {
          if (count > prevCount) changed();
        });
        next.on("close", changed);
        next.on("error", () => {
          changed();
          if (client === next) disconnect();
        });
        await next.connect();
        if (!next.capabilities?.has("IDLE") && next.options)
          next.options.disableAutoIdle = true;
      }
      return await scanInbox(client, auth, PostalMime, after);
    } catch {
      disconnect();
      throw Error("Dotmail IMAP unavailable. Check IMAP access and your app password.");
    }
  }
  return {
    watch(onChange) { wake = onChange; },
    get idleSupported() { return Boolean(client?.capabilities?.has("IDLE")); },
    async verify() {
      try {
        if (closed || !(await smtp.verify())) throw Error();
      } catch {
        throw Error("Dotmail SMTP verification failed. Check your app password.");
      }
    },
    async send({ subject, text, messageId, inReplyTo } = {}) {
      if (
        closed ||
        typeof subject !== "string" ||
        !subject ||
        controls.test(subject) ||
        subject.length > 512 ||
        typeof text !== "string" ||
        !text.trim() ||
        Buffer.byteLength(text) > maxText ||
        !validID(messageId) ||
        (inReplyTo && !validID(inReplyTo))
      )
        throw Error("Invalid Dotmail message.");
      try {
        const info = await smtp.sendMail({
          envelope: { from: auth.owner, to: [auth.address] },
          from: auth.owner,
          to: auth.address,
          subject,
          text,
          messageId,
          ...(inReplyTo ? { inReplyTo, references: [inReplyTo] } : {}),
        });
        if (info.accepted?.length !== 1 || info.accepted[0] !== auth.address) throw Error();
      } catch {
        throw Error("Dotmail SMTP delivery unconfirmed. Do not retry automatically.");
      }
    },
    async cursor() {
      return (await scan()).cursor;
    },
    scan,
    close() {
      closed = true;
      disconnect();
      smtp.close();
    },
  };
}
