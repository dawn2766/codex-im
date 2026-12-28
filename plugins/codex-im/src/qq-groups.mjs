import { qqBody } from "./format.mjs";
import { createHash } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { boundedText, readState, validId } from "./config.mjs";
import { ReplyPages } from "./replies.mjs";

export const openId = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(s);

export function groupList(groups = []) {
  if (!Array.isArray(groups) || groups.length > 16)
    throw Error("Configure up to 16 QQ groups.");
  const ids = new Set(),
    names = new Set();
  return groups.map((group) => {
    if (
      !openId(group?.id) ||
      ids.has(group.id) ||
      Object.keys(group).some(
        (k) => !["id", "members", "alias", "notify"].includes(k),
      )
    )
      throw Error("Choose unique QQ group OpenIDs.");
    const { id, members, alias = "", notify = false } = group;
    if (
      !Array.isArray(members) ||
      !members.length ||
      members.length > 32 ||
      !members.every(openId) ||
      new Set(members).size !== members.length
    )
      throw Error("Choose 1–32 unique member OpenIDs for each QQ group.");
    if (
      typeof notify !== "boolean" ||
      typeof alias !== "string" ||
      !/^[a-zA-Z0-9_\p{Script=Han}-]{0,32}$/u.test(alias) ||
      (notify && !alias) ||
      names.has(alias.toLowerCase())
    )
      throw Error("Use a unique group alias for notifications.");
    ids.add(id);
    if (alias) names.add(alias.toLowerCase());
    return { id, members: [...members], alias, notify };
  });
}

// The sole place allowed to create an interactive tag. Untrusted model text
// and notification bodies cannot target arbitrary members or @everyone.
export function groupContent(text, member) {
  if (member === undefined) return qqBody(boundedText(text));
  if (!openId(member)) throw Error("Invalid QQ member OpenID.");
  const tag = '<qqbot-at-user id="' + member + '" /> ';
  return qqBody(boundedText(text), tag);
}

const recent = (rows = [], now = Date.now()) =>
  rows.filter(
    (r) =>
      openId(r?.id) &&
      openId(r.member) &&
      /^\d{4,8}$|^$/.test(r.code) &&
      r.at <= now &&
      now - r.at < 30 * 60_000,
  );

export async function groupCandidates(qq) {
  if (!validId(qq?.appId) || !validId(qq.owner)) return [];
  const state = await readState("qq", "qq:" + qq.appId + ":" + qq.owner);
  return recent(state.groupCandidates).map(({ id, member, code }) => ({
    id,
    member,
    code,
  }));
}

const help =
  "@机器人 提问或发送指令。/more 继续阅读，/new 新对话，/status 查看状态。仅文字，回复全群可见。";

// The SDK serializes callbacks. A slow model turn must not block private DMs,
// pairing discovery or shutdown. Only the bounded group queue touches the
// isolated client. The listener store contains receipts, never chat history.
export function createGroupRouter({
  cfg,
  service,
  store,
  signal,
  verifyConfig,
  factory = async (options) =>
    new (await import("./codex.mjs")).GroupCodex(options),
}) {
  const groups = groupList(cfg.qq.groups);
  const threads = new Map();
  const pages = new ReplyPages(1);
  const pending = new Set();
  let work,
    client,
    running,
    lastDiscovery = 0,
    queued = 0,
    quick = 0,
    closed = false;
  let tail = Promise.resolve(),
    controls = Promise.resolve();
  const valid = async () =>
    !closed &&
    !signal.aborted &&
    (await verifyConfig()) &&
    !closed &&
    !signal.aborted;

  async function forget(key) {
    pages.clear(key);
    const id = threads.get(key);
    if (!id) return;
    threads.delete(key);
    await client.forget(id);
  }

  async function run(key, text) {
    if (text === "/more") return pages.more(key)[0];
    if (text === "/new") {
      await forget(key);
      return "下一条提问将开启新对话。";
    }
    if (text.startsWith("/")) return help;
    if (text.length > 12000 || [...text].length > 6000)
      return "请将问题缩短至 6000 字以内。";
    pages.clear(key);
    if (!client) {
      work ??= await mkdtemp(join(tmpdir(), "codex-im-group-"));
      client = await factory({
        workspace: work,
        codexPath: cfg.codexPath,
        model: cfg.qq.model,
        effort: cfg.qq.effort,
        turnTimeoutMinutes: Math.min(cfg.turnTimeoutMinutes ?? 30, 5),
      });
    }
    signal.throwIfAborted();
    const id = threads.get(key);
    if (!id && threads.size >= 16) await forget(threads.keys().next().value);
    const remember = (next) => {
      threads.delete(key);
      threads.set(key, next);
    };
    if (id) remember(id);
    const output = await client.run(id, text, remember, signal);
    return pages.start(key, output)[0];
  }

  async function handle(m, text, key, receipt, fast) {
    if (store.data.groupSeen?.includes(receipt) || !(await valid())) return;
    await store.update((s) => ({
      groupSeen: [...(s.groupSeen || []).slice(-511), receipt],
    }));
    if (!(await valid())) return;
    let answer;
    if (fast) {
      if (text === "/status") {
        const state =
          running === key ? "回答中" : threads.has(key) ? "续聊中" : "新对话";
        answer = "群聊 · " + state + " · 仅文字，回复全群可见。";
      } else answer = text === "/help" ? help : "群聊请求较多，请稍后再试。";
    } else {
      try {
        running = key;
        answer = await run(key, text);
      } catch (e) {
        answer =
          e.code === "EISOLATION"
            ? "群聊隔离不可用，请管理员更新 Codex。"
            : "未能完成回答，请稍后重试或发送 /new。";
      } finally {
        running = undefined;
      }
    }
    if (await valid()) await service.replyGroup(m, answer, signal);
  }

  return {
    get pending() {
      return Promise.all([tail, controls]);
    },
    async accept(m) {
      if (
        closed ||
        signal.aborted ||
        !openId(m.group) ||
        !openId(m.sender) ||
        !m.id ||
        m.reply !== m.id ||
        typeof m.text !== "string"
      )
        return;
      // Only a validated GROUP_AT_MESSAGE_CREATE reaches this route. Some
      // clients retain our leading mention. Preserve other mentions as text.
      const text = m.text
        .trim()
        .replace(/^<@!?([a-zA-Z0-9_-]{1,128})>\s*/u, (prefix, id) =>
          id === cfg.qq.appId ? "" : prefix,
        );
      const request = /^\/id(?:\s+(\d{4,8}))?$/.exec(text);
      if (request) {
        // Discovery is a local hint only, never an enrollment or a reply.
        const at = Date.now();
        if (at - lastDiscovery < 1000) return;
        lastDiscovery = at;
        if (!(await valid())) return;
        const row = {
          id: m.group,
          member: m.sender,
          code: request[1] || "",
          at,
        };
        await store.update((s) => ({
          groupCandidates: [
            row,
            ...recent(s.groupCandidates, at)
              .filter((r) => r.id !== row.id || r.member !== row.member)
              .slice(0, 15),
          ],
        }));
        return;
      }
      if (
        !text ||
        !groups.some((g) => g.id === m.group && g.members.includes(m.sender))
      )
        return;
      const key = m.group + ":" + m.sender;
      const receipt = createHash("sha256")
        .update(key + ":" + m.id)
        .digest("base64url");
      if (pending.has(receipt) || store.data.groupSeen?.includes(receipt))
        return;
      // Keep /more and /new serialized with model output. A short, separate
      // queue lets /help and /status pass without touching the model or pages.
      const fast = text === "/help" || text === "/status" || queued >= 8;
      if (fast && quick >= 4) return;
      pending.add(receipt);
      if (fast) quick++;
      else queued++;
      const next = (fast ? controls : tail)
        .then(() => handle(m, text, key, receipt, fast))
        .catch(() => {
          if (!signal.aborted)
            console.error(
              "QQ group request or delivery unconfirmed. Not replayed.",
            );
        })
        .finally(() => {
          pending.delete(receipt);
          if (fast) quick--;
          else queued--;
        });
      if (fast) controls = next;
      else tail = next;
    },
    async close() {
      closed = true;
      client?.close();
      await Promise.all([tail, controls]);
      pages.close();
      // Windows can retain the child's cwd briefly after kill(). Remove only
      // the empty directory we created, never its contents.
      for (let attempt = 0; work && attempt < 6; attempt++) {
        try {
          await rmdir(work);
          break;
        } catch (e) {
          if (!["EBUSY", "EPERM", "EACCES"].includes(e.code)) break;
          await delay(50 * (attempt + 1));
        }
      }
    },
  };
}
