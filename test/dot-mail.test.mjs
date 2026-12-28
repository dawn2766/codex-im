import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { openMail, validateMail } from "../plugins/codex-im/src/dot-mail.mjs";

const auth = {
  provider: "gmail",
  owner: "me@gmail.com",
  address: "agent@dotmail.com",
  password: "fake-app-password",
};
const sent = { subject: "任务", text: "给我一个进度", messageId: "<request@example.com>" };
const start = { validity: "45", uid: 80 };
const pass = "mx.google.com; dmarc=pass (p=reject) header.from=dotmail.com";
function letter(uid, result = pass) {
  return {
    uid,
    envelope: { from: [{ address: auth.address }], to: [{ address: auth.owner }] },
    headers: Buffer.from(
      [
        "From: " + auth.address,
        "To: " + auth.owner,
        "Subject: Re: test",
        "Message-ID: <reply" + uid + "@dotmail.com>",
        "In-Reply-To: " + sent.messageId,
        "References: <first@example.com> " + sent.messageId,
        ...(result ? ["Authentication-Results: " + result] : []),
        "",
        "",
      ].join("\r\n"),
    ),
    size: 1024,
    bodyStructure: { type: "text/plain", encoding: "8bit", size: 45 },
    body: "已处理\r\nOn Wednesday, me wrote:\r\n> private prompt",
  };
}

// Model the provider operations in memory. No SDK install, network or credentials.
async function fixture(rows = [], account = auth) {
  const log = { actions: [], reads: [], mailbox: { uidValidity: 45n, uidNext: 100 } };
  const smtp = {
    async verify() {
      return true;
    },
    async sendMail(m) {
      log.sent = m;
      return { accepted: [account.address] };
    },
    close() {
      log.closed = true;
    },
  };
  class ImapFlow extends EventEmitter {
    constructor(opts) {
      super();
      log.client = this;
      log.imap = opts;
    }
    async connect() {
      this.usable = true;
      log.actions.push("connect");
    }
    close() {
      this.usable = false;
      log.actions.push("close");
    }
    async mailboxOpen(folder, opts) {
      log.selected = { folder, ...opts };
      return log.mailbox;
    }
    async search(query, options) {
      log.search = { query, options };
      return rows.map((r) => r.uid);
    }
    async fetchAll(ids, query) {
      log.metadata = query;
      return rows.filter((r) => ids.includes(r.uid));
    }
    async fetchOne(uid, query, options) {
      log.reads.push({ uid, query, options });
      const row = rows.find((r) => r.uid === Number(uid));
      return {
        uid: row.uid,
        bodyParts: new Map([[query.bodyParts[0].key, Buffer.from(row.body)]]),
      };
    }
  }
  const PostalMime = {
    async parse(data) {
      const [raw, body] = data.toString().split("\r\n\r\n");
      if (body) return raw.includes("text/html") ? { html: body } : { text: body };
      const headers = raw.split("\r\n").map((line) => ({
        key: line.split(":")[0].toLowerCase(),
        value: line.slice(line.indexOf(":") + 1).trim(),
      }));
      const h = Object.fromEntries(headers.map(({ key, value }) => [key, value]));
      return {
        headers,
        subject: h.subject,
        messageId: h["message-id"],
        inReplyTo: h["in-reply-to"],
        references: h.references,
      };
    },
  };
  const mail = await openMail(account, async () => ({
    nodemailer: {
      createTransport(opts) {
        log.smtp = opts;
        return smtp;
      },
    },
    ImapFlow,
    PostalMime,
  }));
  return { log, mail, smtp };
}

test("Dotmail accepts only matching provider accounts, safe headers and actual Dotmail domains", () => {
  assert.deepEqual(validateMail({ ...auth, owner: "  ME@gmail.com " }), auth);
  assert.equal(validateMail({ ...auth, password: "abcd 1234" }).password, "abcd1234");
  assert.ok(validateMail({ ...auth, address: "my.agent@workspace-0042.dotmail.com" }));
  for (const bad of [
    { provider: "__proto__" },
    { provider: "smtp.local" },
    { owner: "user@wrong.example" },
    { owner: "a+b@gmail.com\r\nBcc: x" },
    { address: "dot@a.dotmail.com.evil" },
    { address: ".dot@dotmail.com" },
    { address: "a..b@dotmail.com" },
    { address: "test@dotmail.com\n" },
    { password: "" },
    { password: "1234\r\npassword" },
  ])
    assert.throws(() => validateMail({ ...auth, ...bad }));
});

test("mailbox watch coalesces server-side arrival signals and ignores other changes after close", async () => {
  const { mail, log } = await fixture([]);
  let wakes = 0;
  mail.watch(() => wakes++);
  await mail.cursor();
  const client = log.client;
  assert.equal(log.imap.disableAutoIdle, false);
  client.capabilities = new Set(["IDLE"]);
  assert.equal(mail.idleSupported, true);
  client.emit("exists", { count: 6, prevCount: 6 });
  client.emit("exists", { count: 7, prevCount: 6 });
  assert.equal(wakes, 1);
  mail.close();
  client.emit("exists", { count: 8, prevCount: 7 });
  assert.equal(wakes, 1);
});

test("Dotmail verifies without sending, uses TLS, and fixes both SMTP recipients", async () => {
  for (const [provider, server, domain] of [
    ["gmail", "gmail.com"],
    ["qq", "qq.com"],
    ["163", "163.com"],
    ["126", "126.com"],
    ["icloud", "mail.me.com", "icloud.com"],
  ]) {
    const account = { ...auth, owner: "local@" + (domain || server), provider };
    const { mail, log } = await fixture([], account);
    await mail.verify();
    assert.equal(log.sent, undefined);
    await mail.cursor();
    assert.equal(log.imap.host, "imap." + server);
    assert.equal(log.imap.port, 993);
    assert.ok(log.imap.secure && log.imap.tls.rejectUnauthorized);
    assert.equal(log.smtp.host, "smtp." + server);
    assert.equal(log.smtp.port, provider === "icloud" ? 587 : 465);
    assert.ok(log.smtp.secure || log.smtp.requireTLS);
    assert.ok(log.smtp.disableFileAccess && log.smtp.disableUrlAccess);
    assert.equal(log.imap.logger, false);
    assert.equal(log.smtp.logger, false);
    await mail.send({ ...sent, inReplyTo: "<last@dotmail.com>", to: "other@example.com" });
    assert.equal(log.sent.to, auth.address);
    assert.deepEqual(log.sent.envelope, { from: account.owner, to: [auth.address] });
    assert.deepEqual(log.sent.references, ["<last@dotmail.com>"]);
    mail.close();
    assert.ok(log.closed && !log.client.usable);
  }
});

test("Dotmail blocks message header injection, never retries SMTP or leaks upstream text", async () => {
  await assert.rejects(
    openMail(auth, async () => {
      throw Error(auth.password);
    }),
    /^Error: Dotmail unavailable\./,
  );
  const { mail, log, smtp } = await fixture();
  for (const field of ["messageId", "subject", "inReplyTo"])
    await assert.rejects(mail.send({ ...sent, [field]: "<id@a>\r\nBCC: example" }), /Invalid/);
  await assert.rejects(mail.send({ ...sent, text: { path: "file" } }), /Invalid/);
  assert.equal(log.sent, undefined);
  let tries = 0;
  smtp.sendMail = smtp.verify = async () => {
    tries++;
    throw Error(auth.password);
  };
  await assert.rejects(mail.verify(), /^Error: Dotmail SMTP verification failed\./);
  await assert.rejects(mail.send(sent), /^Error: Dotmail SMTP delivery unconfirmed\./);
  assert.equal(tries, 2);
  smtp.sendMail = async () => ({ accepted: [] });
  await assert.rejects(mail.send(sent), /unconfirmed/);
});

test("Dotmail only fetches the selected body part, trims quoted history and keeps reply IDs", async () => {
  const row = letter(81);
  row.bodyStructure = {
    type: "multipart/mixed",
    childNodes: [
      { type: "text/plain", part: "1", disposition: "attachment" },
      {
        type: "multipart/alternative",
        childNodes: [
          { type: "text/html", part: "2.1" },
          { type: "text/plain", part: "2.2" },
        ],
      },
      { type: "message/rfc822", part: "3", childNodes: [{ type: "text/plain", part: "3.1" }] },
    ],
  };
  const { mail, log } = await fixture([row]);
  const { messages, cursor } = await mail.scan(start);
  assert.deepEqual(log.selected, { folder: "INBOX", readOnly: true });
  assert.equal(log.search.query.from, auth.address);
  assert.equal(log.search.query.uid, "81:99");
  assert.ok(log.search.options.uid && log.search.query.smaller);
  assert.equal(log.metadata.source, undefined);
  assert.equal(log.reads.length, 1);
  assert.equal(log.reads[0].query.bodyParts[0].key, "2.2");
  assert.ok(log.reads[0].query.bodyParts[0].maxLength);
  assert.deepEqual(messages, [
    {
      uid: 81,
      authenticated: true,
      text: "已处理",
      subject: "Re: test",
      messageId: "<reply81@dotmail.com>",
      inReplyTo: sent.messageId,
      references: ["<first@example.com>", sent.messageId],
    },
  ]);
  assert.deepEqual(cursor, { validity: "45", uid: 99 });
  assert.deepEqual((await mail.scan(cursor)).messages, []);
  assert.deepEqual(log.actions, ["connect"]);
});

test("Dotmail rejects ambiguous recipients, spoofing, failed auth, attachments and oversized bodies", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => letter(81 + i));
  rows[0].envelope.from[0].address += ".evil";
  rows[1].envelope.to[0].address = "wrong@example.com";
  rows[2].envelope.cc = [{ address: "other@example.com" }];
  rows[3].envelope.from.push({ address: auth.address });
  rows[4] = letter(85, "mx.google.com; spf=softfail");
  rows[5] = letter(86, "mx.google.com; dkim=fail");
  rows[6] = letter(87, "mx.google.com; dmarc=fail");
  rows[7].size = 1024 ** 2;
  rows[8].bodyStructure.disposition = "attachment";
  rows[9].bodyStructure.size = 1024 ** 2;
  const { mail, log } = await fixture(rows);
  assert.deepEqual((await mail.scan(start)).messages, []);
  assert.equal(log.reads.length, 0);
});

test("Dotmail distinguishes verified new messages from unauthenticated replies and strips HTML quotes", async () => {
  const rows = [
    letter(81, ""),
    letter(82, "mx.google.com.evil; dmarc=pass header.from=dotmail.com"),
    letter(83, "mx.google.com; dkim=pass header.i=@wrong.com"),
    letter(84, "mx.google.com; dkim=pass header.i=@dotmail.com"),
  ];
  rows[3].bodyStructure.type = "text/html";
  rows[3].body =
    '<head>private</head><p>Hi &amp; hello</p><script>private</script><img src="https://example.org/"><blockquote>private</blockquote>';
  const { mail } = await fixture(rows.reverse());
  const { messages } = await mail.scan(start);
  assert.deepEqual(
    messages.map((m) => m.authenticated),
    [false, false, false, true],
  );
  assert.equal(messages[3].text, "Hi & hello");
});

test("Dotmail does not promote a buried authentication result, duplicate From or malformed reply", async () => {
  const rows = [
    letter(81, "untrusted.example; dmarc=none\r\nAuthentication-Results: " + pass),
    letter(82, "mx.google.com; dmarc=pass (header.from=dotmail.com) header.from=example.net"),
    letter(83, pass + "\r\nFrom: unrelated@example.com"),
    letter(84),
  ];
  rows[3].headers = Buffer.from(rows[3].headers.toString().replace(sent.messageId, "not-an-id"));
  const { mail } = await fixture(rows);
  const { messages } = await mail.scan(start);
  assert.deepEqual(
    messages.map((m) => m.authenticated),
    [false, false],
  );
});

test("Dotmail pages by UID, refuses failed search, reconnects and resets safely on mailbox replacement", async () => {
  const rows = Array.from({ length: 15 }, (_, i) => letter(81 + i));
  const { mail, log } = await fixture(rows);
  const first = await mail.scan(start);
  assert.equal(first.messages.length, 10);
  assert.equal(first.cursor.uid, 90);
  assert.equal((await mail.scan(first.cursor)).messages.length, 5);
  log.client.search = async () => false;
  await assert.rejects(mail.scan(start), /Dotmail IMAP/);
  assert.ok(!log.client.usable);
  log.mailbox.uidValidity = 321n;
  assert.deepEqual(await mail.scan(start), {
    cursor: { validity: "321", uid: 99 },
    messages: [],
  });
  assert.deepEqual(log.actions, ["connect", "close", "connect"]);
  log.client.emit("error", Error(auth.password));
  assert.ok(!log.client.usable);
  mail.close();
  await assert.rejects(mail.cursor(), /Dotmail IMAP/);
});
