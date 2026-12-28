import { createHash } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { boundedText, readState, validId } from "./config.mjs";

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
  const content = boundedText(text)
    .replace(/<(?=\s*(?:qqbot|@))/giu, "＜")
    .replace(/@everyone/giu, "＠everyone");
  if (member === undefined) return { msg_type: 0, content };
  if (!openId(member)) throw Error("Invalid QQ member OpenID.");
  const tag = '<qqbot-at-user id="' + member + '" /> ';
  return { msg_type: 2, markdown: { content: tag + content } };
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
  "在群里 @机器人 提问。/new 清空自己的对话，/status 查看状态。群聊不支持访问本机、文件或设置，回复全群可见。";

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
  let work,
    client,
    lastDiscovery = 0,
    queued = 0,
    closed = false;
  let tail = Promise.resolve();
  const valid = async () =>
    !closed &&
    !signal.aborted &&
    (await verifyConfig()) &&
    !closed &&
    !signal.aborted;

  async function forget(key) {
    const id = threads.get(key);
    if (!id) return;
    threads.delete(key);
    await client.forget(id);
  }

  async function run(key, text) {
    if (text === "/help") return help;
    if (text === "/status")
      return (
        "Codex IM · 群聊 · 仅文本 · " +
        (threads.has(key) ? "正在续聊" : "新对话") +
        "。回复全群可见。"
      );
    if (text === "/new") {
      await forget(key);
      return "已重置你的群聊上下文。下一条提问会开启新对话。";
    }
    if (text.startsWith("/")) return help;
    if (text.length > 12000 || [...text].length > 6000)
      return "请将问题缩短至 6000 字以内。";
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
    const points = [...output];
    return points.length <= 1750
      ? output
      : points.slice(0, 1700).join("") + "\n…内容较长，请继续提问。";
  }

  async function handle(m, text) {
    const key = m.group + ":" + m.sender;
    const receipt = createHash("sha256")
      .update(key + ":" + m.id)
      .digest("base64url");
    if (store.data.groupSeen?.includes(receipt) || !(await valid())) return;
    await store.update((s) => ({
      groupSeen: [...(s.groupSeen || []).slice(-511), receipt],
    }));
    if (!(await valid())) return;
    let answer;
    try {
      answer = await run(key, text);
    } catch (e) {
      answer =
        e.code === "EISOLATION"
          ? "当前 Codex 无法建立隔离的群聊，请管理员更新 Codex。"
          : "本次对话未完成，请稍后重试或用 /new 开始新对话。";
    }
    if (await valid()) await service.replyGroup(m, answer, signal);
  }

  return {
    get pending() {
      return tail;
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
      const text = m.text.trim();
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
        queued >= 8 ||
        !groups.some((g) => g.id === m.group && g.members.includes(m.sender))
      )
        return;
      queued++;
      tail = tail
        .then(() => handle(m, text))
        .catch(() => {
          if (!signal.aborted)
            console.error(
              "QQ group request or delivery unconfirmed. Not replayed.",
            );
        })
        .finally(() => {
          queued--;
        });
    },
    async close() {
      closed = true;
      client?.close();
      await tail;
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
