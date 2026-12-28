// One mailbox route per bound private listener. No main-thread access,
// arbitrary recipients, incoming commands or transfers of local Codex context.
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { channels, credential, file } from "./config.mjs";
import { openMail } from "./dot-mail.mjs";

const digest = (s) => createHash("sha256").update(s).digest("hex");
const random = () => randomBytes(16).toString("hex");
const windowMs = 48 * 60 * 60_000;
const token = /\[IM-([a-f0-9]{32})\]/;
const mailText = (text) => {
  const chars = Array.from(text.trim());
  return (
    "Dot · " +
    (chars.length > 1760
      ? chars.slice(0, 1740).join("") + "\n[… 完整内容见邮箱]"
      : chars.join(""))
  );
};

// Pin local approval to the exact IM binding. Rebinding the same channel
// must not automatically grant the new owner access to an existing mailbox.
export async function dotBindings(cfg) {
  const bindings = {};
  for (const n of channels) {
    if (n === "qq" && !(cfg.qq?.appId && cfg.qq.owner)) continue;
    let auth;
    try {
      auth = await readFile(file(n + ".auth.json"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      if (n !== "qq" || !process.env.CODEX_IM_QQ_SECRET) continue;
      auth = Buffer.from("local-env");
    }
    const key = n === "qq" ? JSON.stringify([cfg.qq.appId, cfg.qq.owner]) : n;
    bindings[n] = digest(key + ":" + digest(auth));
  }
  return bindings;
}
export async function dotChannels(cfg) {
  if (!cfg.dot?.id) return [];
  const current = await dotBindings(cfg);
  return channels.filter(
    (n) => current[n] && current[n] === cfg.dot.bindings?.[n],
  );
}
export async function connectDot({ cfg, name, ...options }) {
  if (!(await dotChannels(cfg)).includes(name)) return;
  return createDot({
    ...options,
    name,
    account: cfg.dot,
    open: async () => {
      const auth = await credential("dot");
      if (auth.id !== cfg.dot.id)
        throw Error("Verify Dot mail in local settings.");
      return openMail({ ...cfg.dot, password: auth.password });
    },
  });
}

export function createDot({
  name,
  account,
  store,
  service,
  signal,
  verifyConfig,
  open,
  report = () => {},
  now = Date.now,
  schedule = setTimeout,
}) {
  const push = account.push === name;
  let mail,
    timer,
    failures = 0,
    closed = false,
    tail = Promise.resolve();
  let checking = false,
    changed = false;
  const stopped = () => closed || signal?.aborted;
  const state = () =>
    store.data.dot?.id === account.id
      ? store.data.dot
      : {
          id: account.id,
          cursor: account.start,
          topics: [],
          seen: [],
        };
  const active = () => state().topics.filter((t) => t.expires > now());
  const check = async () => {
    if (stopped() || !(await verifyConfig()) || stopped())
      throw Error("Dot stopped.");
  };
  // All mailbox work is serialized. The shared channel store merges unrelated
  // updates so a slow IMAP request cannot overwrite a new IM receipt or cursor.
  function run(fn) {
    const op = tail.then(async () => {
      await check();
      return fn();
    });
    tail = op.catch(() => {});
    return op;
  }
  function arm(ms) {
    clearTimeout(timer);
    if (stopped() || (!push && !active().length)) {
      mail?.close();
      mail = undefined;
      report("ready");
      return;
    }
    timer = schedule(poll, ms);
    timer?.unref?.();
  }
  async function ready() {
    if (mail) return;
    mail = await open();
    mail.watch?.(() => {
      if (stopped() || failures) return;
      if (checking) changed = true;
      else arm(500);
    });
    await check();
  }
  async function receive(msg, validity) {
    const prev = state();
    const hash = digest(msg.messageId);
    if (prev.seen.includes(hash)) return;
    const ref = [msg.inReplyTo, ...msg.references].filter(Boolean);
    const tag = token.exec(msg.subject)?.[1];
    const topic = active().find(
      (t) => tag === t.key || (!tag && ref.some((id) => t.ids.includes(id))),
    );
    // A new notification must be explicitly addressed to IM. Never forward
    // unrelated mail, orphaned replies or another channel's conversation.
    const fresh =
      push &&
      msg.authenticated === true &&
      !tag &&
      !ref.length &&
      /^\[Codex IM\](?:\s|$)/i.test(msg.subject);
    if (!topic && !fresh) return;
    await check();
    const topics = prev.topics.map((t) =>
      t === topic
        ? {
            ...t,
            reply: undefined,
            ids: [...t.ids.slice(-11), msg.messageId],
            expires: now() + windowMs,
          }
        : t,
    );
    // Commit before contacting IM. Uncertain sends are never repeated.
    await store.update({
      dot: {
        ...prev,
        cursor: { validity, uid: msg.uid },
        topics,
        seen: [...prev.seen.slice(-127), hash],
      },
    });
    await check();
    // The SMTP acknowledgement used seq 1. Associate the first prompt QQ
    // reply with that same inbound request. Never retry it as a notification.
    const related =
      name === "qq" &&
      topic?.reply &&
      now() < topic.reply.until &&
      (!msg.inReplyTo || msg.inReplyTo === topic.reply.request);
    if (related)
      await service.send(mailText(msg.text), topic.reply.id, signal, {
        sequence: 2,
      });
    else
      await service.send(
        mailText(msg.text),
        name === "weixin" ? store.data.reply : undefined,
        signal,
        { proactive: true },
      );
  }
  async function poll() {
    if (stopped() || checking) return;
    checking = true;
    changed = false;
    try {
      await run(async () => {
        await ready();
        const { cursor, messages } = await mail.scan(state().cursor);
        for (const msg of messages) await receive(msg, cursor.validity);
        const prev = state();
        if (
          prev.cursor.uid !== cursor.uid ||
          prev.cursor.validity !== cursor.validity
        )
          await store.update({ dot: { ...prev, cursor } });
        failures = 0;
        report("listening");
      });
    } catch {
      if (stopped()) return;
      report("error");
      failures = Math.min(failures + 1, 6);
    } finally {
      checking = false;
    }
    // Coalesce bursts. With IDLE, only reconcile periodically in case a
    // wakeup was missed. Providers without IDLE use bounded polling.
    if (failures) arm(Math.min(300_000, 5000 * 2 ** failures));
    else if (changed) arm(500);
    else if (mail?.idleSupported) arm(180_000);
    else arm(active().length ? 15_000 : 25_000);
  }
  arm(0);
  return {
    async send(text, replyId) {
      try {
        await run(async () => {
          await ready();
          const prev = state();
          const topics = active();
          const current = topics.find((t) => t.key === prev.current);
          const key = current?.key || random();
          const messageId =
            "<" + random() + "@" + account.owner.split("@")[1] + ">";
          const topic = {
            key,
            expires: now() + windowMs,
            ids: [...(current?.ids.slice(-11) ?? []), messageId],
            ...(name === "qq" && replyId
              ? {
                  reply: {
                    id: replyId,
                    request: messageId,
                    until: now() + 120_000,
                  },
                }
              : {}),
          };
          // Persist only opaque references, never the email or phone text.
          await store.update({
            dot: {
              ...prev,
              current: key,
              topics: [topic, ...topics.filter((t) => t !== current)].slice(
                0,
                12,
              ),
            },
          });
          await check();
          await mail.send({
            subject: "Codex IM [IM-" + key + "]",
            messageId,
            inReplyTo: current?.ids.at(-1),
            text: text + "\n\n请直接回复此邮件并保留主题，回复将转到我的私聊。",
          });
        });
      } catch {
        report("error");
        throw Error("Dot delivery unconfirmed.");
      } finally {
        arm(5000);
      }
    },
    reset() {
      return run(() => store.update({ dot: { ...state(), current: null } }));
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      mail?.close();
      await tail;
      mail?.close();
    },
  };
}
