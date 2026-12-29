import { qqBody } from "./format.mjs";
import { withQuote } from "./message-text.mjs";
import { createHash } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { boundedText, defaults, readState, validId } from "./config.mjs";
import { ReplyPages } from "./replies.mjs";
import { permissionName } from "./permissions.mjs";
import { groupFile, groupFolder } from "./group-files.mjs";
import {
  assertReplyWindow,
  createJobs,
  isJobCommand,
  openId,
  scheduledPrompt,
} from "./jobs.mjs";

export { openId };

export function groupList(groups = []) {
  if (!Array.isArray(groups)) throw Error("Expected QQ group addresses.");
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
    // Keep aliases from old address books, discard the former allowlists.
    const { id, alias = "" } = group;
    if (
      (Object.hasOwn(group, "notify") && typeof group.notify !== "boolean") ||
      typeof alias !== "string" ||
      !/^[a-zA-Z0-9_\p{Script=Han}-]{0,32}$/u.test(alias) ||
      names.has(alias.toLowerCase())
    )
      throw Error("Use a unique group alias for notifications.");
    ids.add(id);
    if (alias) names.add(alias.toLowerCase());
    return { id, alias };
  });
}

export class GroupAddressError extends Error {}

// An unknown alias must never be interpreted as a real destination ID.
export function groupAddress(groups, target) {
  if (typeof target === "string" && target) {
    const group = groups.find((g) => g.alias === target);
    if (group) return group.id;
    throw new GroupAddressError(
      "未找到该群别名。请用 status 核对别名，或直接指定群 OpenID。",
    );
  }
  if (
    target &&
    typeof target === "object" &&
    Object.keys(target).length === 1 &&
    Object.hasOwn(target, "groupOpenid") &&
    openId(target.groupOpenid)
  )
    return target.groupOpenid;
  throw new GroupAddressError("请指定一个群别名或群 OpenID。");
}

// The sole place allowed to create an interactive tag. Untrusted model text
// and notification bodies cannot target arbitrary members or @everyone.
export function groupContent(text, member) {
  if (member === undefined) return qqBody(boundedText(text));
  if (!openId(member)) throw Error("Invalid QQ member OpenID.");
  const tag = '<qqbot-at-user id="' + member + '" /> ';
  return qqBody(boundedText(text), tag);
}

// Bounded local address book for optional proactive posts. An incoming
// mention is sufficient for discovery. Never persist the question or answer.
function recent(rows, now = Date.now()) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(
      (r) =>
        openId(r?.id) &&
        openId(r.member) &&
        Number.isSafeInteger(r.at) &&
        r.at <= now &&
        now - r.at < 24 * 60 * 60_000,
    )
    .slice(0, 32);
}

export async function recentGroups(qq) {
  if (!validId(qq?.appId) || !validId(qq.owner)) return [];
  const state = await readState("qq", "qq:" + qq.appId + ":" + qq.owner);
  return recent(state.recentGroups);
}

const help =
  "@机器人 提问，可带图片、文本附件或引用消息。回复全群可见。\n/new 新对话 · /more 继续阅读\n/status 状态 · /tools 工具 · /permission 权限\n/schedule 10m 总结进度\n/schedule every 1m 3 讲一个笑话\n/schedule daily 09:00 制定计划\n/remind 15m 开会\n/jobs 查看 · /edit 编号 时间 修改 · /cancel 编号 取消";
const labels = {
  "read-only": "只读",
  "workspace-write": "工作区读写",
  "danger-full-access": "完全权限",
};

// The SDK serializes callbacks. A slow model turn must not block private DMs,
// other listeners or shutdown. Only the bounded group queue touches the
// isolated client. The listener store contains routing metadata, never chat history.
export function createGroupRouter({
  cfg,
  service,
  store,
  signal,
  verifyConfig,
  factory = async (options) =>
    new (await import("./codex.mjs")).GroupCodex(options),
}) {
  const permission = permissionName(
    cfg.qq.groupPermission ?? "workspace-write",
  );
  const full = permission === "danger-full-access";
  const threads = new Map();
  const pages = new ReplyPages(1);
  const pending = new Set();
  let work,
    client,
    running,
    queued = 0,
    quick = 0,
    closed = false;
  let inbox = Promise.resolve(),
    tail = Promise.resolve(),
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

  function toolInfo() {
    return [
      "本群 · " + labels[permission],
      "im_status 状态与时间",
      "im_schedule 本人定时任务 · /jobs 查看",
      full
        ? "可运行本机命令，MCP 工具按服务授权使用。"
        : "group_files 本群文本文件" +
          (permission === "workspace-write" ? "读写" : "只读"),
      "结果全群可见。",
    ].join("\n");
  }

  async function answer(group, key, text, source, files) {
    if (!client) {
      if (!full) work ??= await mkdtemp(join(tmpdir(), "codex-im-group-"));
      client = await factory({
        workspace: full ? cfg.workspace : work,
        groupPermission: permission,
        codexPath: cfg.codexPath,
        model: cfg.qq.model,
        effort: cfg.qq.effort,
        turnTimeoutMinutes: cfg.turnTimeoutMinutes ?? defaults.turnTimeoutMinutes,
      });
    }
    signal.throwIfAborted();
    const id = threads.get(key);
    // A scheduled turn is forgotten immediately after use. It must not
    // evict a member's conversation or their unread /more pages.
    if (source && !id && threads.size >= 16)
      await forget(threads.keys().next().value);
    const remember = (next) => {
      threads.delete(key);
      threads.set(key, next);
    };
    if (id) remember(id);
    const options = {
      groupPrompt: cfg.qq.groupPrompt,
      ...(source?.quote && { referenceOnly: true }),
      imStatus: source
        ? async () => {
            if (!(await valid())) throw Error("Settings changed.");
            return (
              toolInfo() +
              "\n本机时间 " +
              new Date().toLocaleString("sv-SE", { hour12: false })
            );
          }
        : undefined,
      schedule: source
        ? async (args) => {
            if (!(await valid())) throw Error("Settings changed.");
            return jobs.tool(source, args);
          }
        : undefined,
      groupFile: async (args) => {
        if (!(await valid())) throw Error("Settings changed.");
        return groupFile(cfg, group, args, signal);
      },
    };
    return client.run(id, text, remember, signal, options, files);
  }

  async function run(m, key, text) {
    if (text === "/more") return pages.more(key)[0];
    if (text === "/new") {
      await forget(key);
      return "下一条提问将开启新对话。";
    }
    if (text.startsWith("/")) return help;
    if (text.length > 12000 || [...text].length > 6000)
      return "请将问题缩短至 6000 字以内。";
    const question = withQuote(text, m.quote);
    let batch;
    if (m.loadAttachments) {
      try {
        batch = await m.loadAttachments(signal);
      } catch (e) {
        return e.publicMessage || "无法读取附件，请检查格式和大小后重发。";
      }
    }
    try {
      if (batch && !(await valid())) throw Error("Settings changed.");
      pages.clear(key);
      const result = await answer(m.group, key, question, m, batch?.files);
      return pages.start(key, result)[0];
    } finally {
      await batch?.cleanup();
    }
  }

  // Share the model queue, never a member's chat history. Simple reminders
  // skip the model. The scheduler reserves QQ reply IDs and sequence numbers.
  const jobs = createJobs({
    store,
    signal,
    verifyConfig: valid,
    allowsPush: service.allowsPush,
    permission,
    workspace: cfg.workspace,
    async execute(job) {
      let output = job.text;
      if (job.kind === "task") {
        const key = "job:" + job.id + ":" + job.group;
        const task = tail.then(async () => {
          if (!(await valid())) return;
          // Interactive turns may have held the shared model queue past
          // QQ's reply deadline. Skip work whose result cannot be sent.
          assertReplyWindow(job);
          try {
            return await answer(job.group, key, scheduledPrompt(job));
          } catch {
            return "这次任务未能完成。";
          } finally {
            await forget(key);
          }
        });
        tail = task.then(
          () => {},
          () => {},
        );
        output = await task;
      }
      if (!output || !(await valid())) return;
      assertReplyWindow(job);
      const points = [...output.slice(0, 1800 * 2 + 1)];
      const post =
        points.length > 1800 ? points.slice(0, 1796).join("") + "…" : output;
      if (job.replyId)
        await service.replyGroup(
          {
            group: job.group,
            sender: job.sender,
            id: job.replyId,
            reply: job.replyId,
          },
          post,
          signal,
          job.replySeq ?? 2,
        );
      else
        await service.sendGroup(
          { groupOpenid: job.group },
          post,
          undefined,
          signal,
        );
    },
  });
  if (cfg.qq.groupReplies !== false) jobs.start();

  function permissionInfo(group) {
    return (
      "群聊 · " +
      labels[permission] +
      "\n" +
      (full
        ? "所有群成员均可操作本机。"
        : "本群目录 · " + groupFolder(cfg.qq, group)) +
      "\n仅可在本机设置中更改。"
    );
  }

  // Persist in arrival order. Fast /status can overtake a queued question,
  // but finishing the question later must not replace the last sender.
  async function record(m, receipt, at) {
    if (store.data.groupSeen?.includes(receipt) || !(await valid()))
      return false;
    await store.update((s) => ({
      groupSeen: [...(s.groupSeen || []).slice(-511), receipt],
      recentGroups: [
        { id: m.group, member: m.sender, at },
        ...recent(s.recentGroups)
          .filter((r) => r.id !== m.group)
          .slice(0, 31),
      ],
    }));
    return true;
  }

  async function handle(m, text, key, fast, recorded) {
    if (!(await recorded) || !(await valid())) return;
    let answer;
    if (m.notice) answer = m.notice;
    else if (m.loadAttachments && (text.startsWith("/") || isJobCommand(text)))
      answer = "请将指令或提醒和附件分开发送。";
    else if (fast) {
      if (text === "/status") {
        const state =
          running === key ? "回答中" : threads.has(key) ? "续聊中" : "新对话";
        answer =
          "群聊 · " +
          state +
          " · " +
          labels[permission] +
          "\n群聊身份提示词" +
          (cfg.qq.groupPrompt ? "已设置" : "未设置") +
          " · 回复全群可见。";
        if (service.pushStatus)
          answer += "\n" + (await service.pushStatus(m.group, signal));
      } else if (text === "/tools") answer = toolInfo();
      else if (/^\/permission(?:\s|$)/.test(text))
        answer = permissionInfo(m.group);
      else
        answer =
          text === "/help"
            ? help
            : ((await jobs.command(m, text)) ?? "群聊请求较多，请稍后再试。");
    } else {
      try {
        running = key;
        answer = await run(m, key, text);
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
      if (cfg.qq.groupReplies === false) return;
      const text = m.text.trim();
      if (!text && !m.loadAttachments && !m.notice) return;
      const key = m.group + ":" + m.sender;
      const receipt = createHash("sha256")
        .update(key + ":" + m.id)
        .digest("base64url");
      if (pending.has(receipt) || store.data.groupSeen?.includes(receipt))
        return;
      // Keep /more and /new serialized with model output. A short, separate
      // queue lets /help and /status pass without touching the model or pages.
      const fast =
        !!m.notice ||
        /^\/(?:status|help|tools|permission)(?:\s|$)/.test(text) ||
        isJobCommand(text) ||
        queued >= 8;
      if (fast && quick >= 4) return;
      pending.add(receipt);
      if (fast) quick++;
      else queued++;
      const at = Date.now();
      const recorded = inbox.then(() => record(m, receipt, at));
      inbox = recorded.catch(() => {});
      const next = (fast ? controls : tail)
        .then(() => handle(m, text, key, fast, recorded))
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
      await Promise.all([tail, controls, jobs.close()]);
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
