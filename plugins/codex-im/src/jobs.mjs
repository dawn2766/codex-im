import { randomInt } from "node:crypto";
import { validId } from "./config.mjs";
import { deliveryHint, groupPushGuide } from "./net.mjs";
import { PERMISSIONS } from "./permissions.mjs";

const maxJobs = 32;
const maxDate = 8640000000000000;
const lateAllowance = 5 * 60_000;
const durationMs = { s: 1000, m: 60_000, h: 3600_000, d: 86400_000 };
const units = { 秒: "s", 分钟: "m", 小时: "h", 天: "d" };
const clock = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
const jobId = (value) => typeof value === "string" && /^\d{6}$/.test(value);
export const openId = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);

class ReplyExpired extends Error {}

// Check again after generation. For legacy one-off reminders the due time
// plus the five-minute lateness allowance is a conservative fallback.
export function assertReplyWindow(job) {
  if (!job?.replyId) return;
  const until = job.replyUntil ?? job.at + lateAllowance;
  if (!Number.isSafeInteger(until) || Date.now() >= until)
    throw new ReplyExpired("The QQ reply window has expired.");
}

// Give fresh model turns an ordinal without feeding past outputs back as input.
export function scheduledPrompt(job) {
  if (!Number.isInteger(job?.runIndex) || !Number.isInteger(job?.total))
    return job?.text;
  const instruction = /[\u3400-\u9fff]/u.test(job.text)
    ? `这是第 ${job.runIndex} 次，共 ${job.total} 次。只执行本次任务。若是创作，请根据本次序号变换角度，避免重复。`
    : `This is run ${job.runIndex} of ${job.total}. Perform only this run. For creative work, vary the angle by run number to avoid repeating content.`;
  return job.text + "\n\n" + instruction;
}

const chineseNumber =
  "(\\d+|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])";
const countdown = new RegExp(
  "^" + chineseNumber + "\\s*(秒|分钟|小时|天)\\s*后",
  "u",
);
const calendar =
  /^(?:(明天|每天|每周[一二三四五六日天]|\d{4}-\d\d-\d\d)\s*)?(\d{1,2}[:：]\d\d)(?!\d)/u;
const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const seriesStart = new RegExp(
  "^(?:请)?每(?:过|隔)?\\s*(?:" + chineseNumber + "\\s*)?(秒|分钟|小时|天)",
  "u",
);
const seriesEnd = new RegExp(
  "[，,；;\\s]\\s*(?:连续|一共|总共|共|重复)\\s*(?:(?:讲|说|做|发|执行|提醒)\\s*)?" +
    chineseNumber +
    "\\s*(?:次|个|遍)" +
    // Both native QQ face tags and ordinary emoji can precede a final @bot.
    /(?:[。.!！\p{Extended_Pictographic}\uFE0F\u200D\s]|\[<face,id=\d+\/?>\]|<faceType=\d+,faceId="[\w-]+",ext="[\w+/=-]*">)*$/u
      .source,
  "u",
);
const every = /^every\s+(\d+)([smhd])\s+(\d+)$/;
const position = /^(?:第(\d{1,2})个|#(\d{1,2}))$/u;

function smallNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digit = (s) => "零一二三四五六七八九".indexOf(s.replace("两", "二"));
  const [tens, units] = value.split("十");
  return units === undefined
    ? digit(tens)
    : (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0);
}

function intervalText(ms) {
  for (const unit of ["天", "小时", "分钟", "秒"]) {
    const scale = durationMs[units[unit]];
    if (ms % scale === 0) return ms / scale + " " + unit;
  }
}

function create(when, raw) {
  const reminder = /^(?:提醒我?|通知我)[：:\s]*/u.exec(raw);
  if (reminder)
    return {
      action: "create",
      kind: "remind",
      when,
      text: raw.slice(reminder[0].length),
    };
  if (/^(?:给我)?(?:讲|说|写|生成|整理|总结|检查|执行|汇报|发送)/u.test(raw))
    return {
      action: "create",
      kind: "task",
      when,
      text: raw.replace(/^执行[：:\s]+/u, ""),
    };
}

function series(input) {
  const start = seriesStart.exec(input);
  if (!start) return;
  const end = seriesEnd.exec(input);
  if (!end) return;
  const raw = input
    .slice(start[0].length, end.index)
    .trim()
    .replace(/^[，,]\s*/u, "")
    .trim();
  const delay = smallNumber(start[1] ?? "1") + units[start[2]];
  return create("every " + delay + " " + smallNumber(end[1]), raw);
}
const validText = (text) =>
  typeof text === "string" &&
  text.length <= 1000 &&
  text.trim().length > 0 &&
  text.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text) &&
  [...text].length <= 500;
const usage = "试试「一分钟后提醒我喝水」或「每周五 17:00 整理周报」。";
const idHint = "请先发「查看任务」，再说要修改或取消哪一项。";

// Advance by local calendar days, not 24-hour increments across DST changes.
function nextClock(value, now, weekday, tomorrow = false) {
  const [hour, minute] = value.split(":").map(Number);
  const date = new Date(now);
  const offset = weekday ? (weekday - date.getDay() + 7) % 7 : Number(tomorrow);
  date.setDate(date.getDate() + offset);
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= now) {
    date.setDate(date.getDate() + (weekday ? 7 : 1));
    date.setHours(hour, minute, 0, 0);
  }
  return date.getTime();
}

function schedule(when, now) {
  const repeated = every.exec(when.trim());
  if (repeated) {
    const [, amount, unit, rawCount] = repeated;
    const intervalMs = Number(amount) * durationMs[unit];
    const total = Number(rawCount);
    if (
      intervalMs < 10000 ||
      total < 1 ||
      total > 32 ||
      now + intervalMs * total > maxDate
    )
      return;
    return {
      at: now + intervalMs,
      daily: "",
      intervalMs,
      remaining: total,
      total,
    };
  }
  const parts = when.trim().split(/\s+/);
  const value = parts.pop();
  if (!parts.length && !clock.test(value)) {
    const delay = /^(\d+)([smhd])$/.exec(value);
    if (!delay) return;
    const at = now + Number(delay[1]) * durationMs[delay[2]];
    if (at > now && at <= maxDate) return { at, daily: "" };
    return;
  }
  if (!clock.test(value)) return;
  const prefix = parts.join(" ");
  if (/^\d{4}-\d\d-\d\d$/.test(prefix)) {
    const [year, month, day] = prefix.split("-").map(Number);
    const [hour, minute] = value.split(":").map(Number);
    const date = new Date(year, month - 1, day, hour, minute);
    if (
      date.getTime() > now &&
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day &&
      date.getHours() === hour &&
      date.getMinutes() === minute
    )
      return { at: date.getTime(), daily: "" };
    return;
  }
  if (/^weekly [1-7]$/.test(prefix)) {
    const weekday = Number(parts[1]);
    return { at: nextClock(value, now, weekday), daily: value, weekday };
  }
  if (["", "tomorrow", "daily"].includes(prefix))
    return {
      at: nextClock(value, now, undefined, prefix === "tomorrow"),
      daily: prefix === "daily" ? value : "",
    };
}

function timePrefix(input) {
  const delay = countdown.exec(input);
  if (delay)
    return [
      smallNumber(delay[1]) + units[delay[2]],
      input.slice(delay[0].length).trim(),
    ];
  const date = calendar.exec(input);
  if (!date) return;
  const [, prefix = "", at] = date;
  let cadence = prefix;
  if (prefix === "每天") cadence = "daily";
  if (prefix === "明天") cadence = "tomorrow";
  if (prefix.startsWith("每周"))
    cadence =
      "weekly " + ("一二三四五六日".indexOf(prefix[2].replace("天", "日")) + 1);
  return [
    (cadence + " " + at.replace("：", ":")).trim(),
    input.slice(date[0].length).trim(),
  ];
}

// Handle short, standalone requests locally. Leave conversational wording
// and questions to Codex, which uses the same validated scheduler.
function parse(input) {
  if (!input || input.length > 1200 || input.startsWith("/")) return;
  input = input.replace(/^(?:请\s*|please\s+)/iu, "");
  if (/^(?:查看(?:定时)?任务|查看提醒|list tasks)[。.!！?？]?$/iu.test(input))
    return { action: "list" };
  if (/[?？]$/u.test(input)) return;
  const cancel = /^(?:取消\s*|cancel\s+)(\S.{0,499}?)\s*[。！!.]?$/iu.exec(
    input,
  );
  if (cancel) return { action: "cancel", target: cancel[1] };
  const move = /^(?:把\s*(\S.*?)\s*改到|move\s+(\S.*?)\s+to\s+)\s*(.+)$/iu.exec(
    input,
  );
  if (move) {
    const time = timePrefix(move[3]);
    if (time && !time[1])
      return { action: "update", target: move[1] ?? move[2], when: time[0] };
  }
  const repeated = series(input);
  if (repeated) return repeated;
  const time = timePrefix(input);
  if (time) return create(...time);
  const reminder =
    /^remind me to (.+) in (one|\d+) (seconds?|minutes?|hours?|days?)$/i.exec(
      input,
    );
  if (reminder)
    return {
      action: "create",
      kind: "remind",
      when:
        (/^one$/i.test(reminder[2]) ? "1" : reminder[2]) +
        reminder[3][0].toLowerCase(),
      text: reminder[1],
    };
  const weekly = /^every (\w+) at (\d{1,2}:\d\d) (.+)$/i.exec(input);
  if (weekly) {
    const day = weekdays.indexOf(weekly[1].toLowerCase()) + 1;
    if (!day) return;
    const when = "weekly " + day + " " + weekly[2];
    const body = weekly[3].replace(/^remind me to /i, "");
    return {
      action: "create",
      kind: body === weekly[3] ? "task" : "remind",
      when,
      text: body,
    };
  }
}

function preview(text, limit) {
  const body = [...text.replace(/\s+/g, " ")];
  return body.length > limit
    ? body.slice(0, limit).join("") + "…"
    : body.join("");
}

function repeat(job) {
  return job.weekday ? "每周" + "日一二三四五六"[job.weekday % 7] : "每天";
}

function describe(job, number) {
  const date = new Date(job.at);
  const pad = (n) => String(n).padStart(2, "0");
  const when =
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    " " +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(":");
  let cadence = "";
  if (job.daily) cadence = repeat(job) + " " + job.daily;
  if (job.total)
    cadence =
      "每隔 " +
      intervalText(job.intervalMs) +
      " · 剩余 " +
      job.remaining +
      "/" +
      job.total;
  const kind = job.kind === "remind" ? "提醒" : "任务";
  if (number && !job.total)
    return number + ". " + kind + " · " + friendlyTime(job) + " · ";
  const label = number ? number + ". " + kind : kind + " " + job.id;
  return label + " · " + (cadence ? cadence + " · 下次 " : "") + when + " · ";
}

// Keep the full timestamp and management details in the list. A conversational
// acknowledgement still comes from the committed job, never a model guess.
function friendlyTime(job, when) {
  if (job.daily) return repeat(job) + " " + job.daily;
  if (job.total === 1 && when) return intervalText(job.intervalMs) + "后";
  const delay = /^(\d+)([smhd])$/.exec(when?.trim() ?? "");
  if (delay) {
    const unit = { s: "秒", m: "分钟", h: "小时", d: "天" }[delay[2]];
    return Number(delay[1]) + " " + unit + "后";
  }
  const at = new Date(job.at);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const day =
    at.toDateString() === now.toDateString()
      ? "今天"
      : at.toDateString() === tomorrow.toDateString()
        ? "明天"
        : (at.getFullYear() === now.getFullYear()
            ? ""
            : at.getFullYear() + "年") +
          (at.getMonth() + 1) +
          "月" +
          at.getDate() +
          "日";
  return day + " " + at.toTimeString().slice(0, at.getSeconds() ? 8 : 5);
}

function confirmation(job, action, when) {
  const body = preview(job.text, 64);
  const intro = action === "create" ? "好，" : "改好了，";
  if (job.total > 1) {
    if (action === "update" && clock.test(when))
      return (
        intro +
        "「" +
        body +
        "」下次在" +
        friendlyTime(job) +
        "，还剩 " +
        job.remaining +
        " 次。"
      );
    const request =
      job.kind === "remind"
        ? "提醒你" + body
        : /^(?:给我)?(?:讲|说|写|生成|整理|总结|汇报)/u.test(body)
          ? "给你" + body.replace(/^给我/u, "")
          : "执行一次「" + body + "」";
    const count = job.remaining === job.total ? "，共 " : "，还剩 ";
    return (
      intro +
      "每隔 " +
      intervalText(job.intervalMs) +
      request.replace(/[。.!！]$/u, "") +
      count +
      job.remaining +
      " 次。"
    );
  }
  const verb = job.kind === "remind" ? "提醒你" : "执行任务「";
  const end =
    job.kind === "task" ? "」。" : /[。！？!?…]$/u.test(body) ? "" : "。";
  return intro + friendlyTime(job, when) + verb + body + end;
}

// The tool can validate before reserving a mutation. Carry the resolved
// clock across async checks so HH:MM cannot roll over to the next day.
const resolvedTimes = new WeakMap();
export function prepareJob(args) {
  if (resolvedTimes.has(args)) return args;
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    !["list", "create", "update", "cancel"].includes(args.action)
  )
    return "请选择创建、查询、修改或取消定时任务。";
  const { action } = args;
  const edit = action === "update" || action === "cancel";
  if (edit && !jobId(args.id)) return idHint;
  const fields = ["kind", "when", "text"];
  const allowed = [
    "action",
    ...(edit ? ["id"] : []),
    ...(["create", "update"].includes(action) ? fields : []),
  ];
  if (Object.keys(args).some((k) => !allowed.includes(k)))
    return "参数不匹配，只能在当前对话中管理自己的任务。";
  if (action === "update" && !fields.some((k) => Object.hasOwn(args, k)))
    return "请提供新的时间、内容或任务类型。";
  const needs = (key) => action === "create" || Object.hasOwn(args, key);
  if (needs("kind") && !["task", "remind"].includes(args.kind))
    return "请指定任务类型 task 或提醒类型 remind。";
  let time;
  if (needs("when")) {
    if (typeof args.when === "string" && args.when.length <= 64)
      time = schedule(args.when, Date.now());
    if (!time) return "时间无效或已过期。" + usage;
  }
  if (needs("text") && !validText(args.text))
    return "请输入 1 至 500 字的任务或提醒内容。";
  const request = Object.freeze({ ...args });
  resolvedTimes.set(request, time);
  return request;
}

function lastDue(job) {
  return job.total ? job.at + job.intervalMs * (job.remaining - 1) : job.at;
}

function advance(job, count) {
  return {
    ...job,
    at: job.at + job.intervalMs * count,
    remaining: job.remaining - count,
    ...(job.replyId && { replySeq: job.replySeq + count }),
  };
}

function validReply(job) {
  if (job.replyId === undefined)
    return job.replyUntil === undefined && job.replySeq === undefined;
  if (
    job.daily ||
    typeof job.replyId !== "string" ||
    !job.replyId ||
    job.replyId.length > 1024
  )
    return false;
  // A one-time reminder persisted by an earlier listener.
  if (job.replyUntil === undefined && job.replySeq === undefined)
    return !job.total && job.kind === "remind";
  return (
    Number.isSafeInteger(job.replyUntil) &&
    job.replyUntil >= lastDue(job) + lateAllowance &&
    job.replyUntil <= job.at + 60 * 60_000 &&
    Number.isInteger(job.replySeq) &&
    job.replySeq >= 2 &&
    job.replySeq + (job.remaining ?? 1) <= 5 &&
    (job.total ?? 1) <= 3
  );
}

function validSeries(job) {
  const fields = [job.intervalMs, job.remaining, job.total];
  if (fields.every((value) => value === undefined)) return true;
  return (
    Number.isSafeInteger(job.intervalMs) &&
    job.intervalMs >= 10000 &&
    job.intervalMs % 1000 === 0 &&
    Number.isInteger(job.total) &&
    job.total >= 1 &&
    job.total <= 32 &&
    Number.isInteger(job.remaining) &&
    job.remaining >= 1 &&
    job.remaining <= job.total &&
    !job.daily &&
    lastDue(job) <= maxDate
  );
}

export function createJobs({
  store,
  signal,
  execute,
  verifyConfig,
  allowsPush,
  permission = "read-only",
  workspace = "",
  privateChat = false,
}) {
  const key = privateChat ? "privateJobs" : "groupJobs";
  const identity = store.data.identity ?? store.identity;
  const supportsQQReplies = !privateChat || identity?.startsWith("qq:");
  const sameAccount = () =>
    identity === (store.data.identity ?? store.identity);
  const access = () =>
    typeof permission === "function" ? permission() : permission;
  const inScope = (m) =>
    privateChat
      ? m?.group === undefined && validId(m?.sender)
      : openId(m?.group) && openId(m.sender);
  // Diagnostic only. Keep a bounded, short-lived hint per sender and chat.
  // Never retain provider messages, credentials or completed task contents.
  const failures = new Map();
  // Keep the last numbered list per sender and chat for this account.
  // An earlier job firing or being removed must not shift later positions.
  const selections = new Map();
  const scopeKey = (m) => (m.group ?? "") + ":" + m.sender;
  const since = Date.now();
  let timer,
    running,
    modelTask,
    started = false,
    closed = false;
  const stopped = () => closed || signal?.aborted || !sameAccount();

  // The store belongs to one paired account. Preserve old groupJobs rows,
  // including their daily clock, and never carry jobs into a different scope.
  function jobs(data) {
    if (!Array.isArray(data[key])) return [];
    const ids = new Set();
    const current = access();
    return data[key]
      .slice(0, maxJobs)
      .filter((j) => {
        if (
          !inScope(j) ||
          !jobId(j.id) ||
          ids.has(j.id) ||
          (privateChat && j.identity !== identity) ||
          !PERMISSIONS.includes(current) ||
          j.permission !== current ||
          j.workspace !== workspace ||
          !["task", "remind"].includes(j.kind) ||
          !validText(j.text) ||
          !Number.isSafeInteger(j.at) ||
          j.at < 0 ||
          j.at > maxDate ||
          !validSeries(j) ||
          !validReply(j) ||
          (j.replyId && !supportsQQReplies) ||
          typeof j.daily !== "string" ||
          (j.daily && !clock.test(j.daily)) ||
          (j.weekday !== undefined &&
            (!j.daily ||
              !Number.isInteger(j.weekday) ||
              j.weekday < 1 ||
              j.weekday > 7))
        )
          return false;
        ids.add(j.id);
        return true;
      })
      .sort((a, b) => a.at - b.at);
  }

  function stale(rows) {
    return rows.length !== (store.data[key]?.length ?? 0);
  }

  async function prune() {
    if (stopped() || !stale(jobs(store.data))) return;
    await store.update((data) => (stopped() ? {} : { [key]: jobs(data) }));
    arm();
  }

  function list(m, own, numbered, hint = "") {
    const key = scopeKey(m);
    const last = failures.get(key);
    const issue =
      last && Date.now() - last.at < 86400000
        ? "\n最近一次异常 · " + last.hint
        : "";
    if (numbered) {
      // There are at most maxJobs active scopes. Drop only inactive ones.
      const active = new Set(jobs(store.data).map(scopeKey));
      for (const scope of selections.keys())
        if (!active.has(scope)) selections.delete(scope);
      if (own.length)
        selections.set(
          key,
          own.map((job) => job.id),
        );
    }
    if (!own.length)
      return (
        "你在" +
        (privateChat ? "当前私聊" : "本群") +
        "没有待执行的任务或提醒。" +
        issue
      );
    const labels = own.map((j, i) => describe(j, numbered ? i + 1 : undefined));
    const suffix =
      (numbered ? "\n可说「把第1个改到 16:00」或「取消第1个」。" : "") + issue;
    // Keep each task visible in a single message, even for emoji-heavy text.
    const budget =
      1800 - hint.length - labels.join("\n").length - suffix.length;
    const limit = Math.max(1, Math.floor(budget / own.length / 2) - 1);
    return (
      hint +
      own.map((j, i) => labels[i] + preview(j.text, limit)).join("\n") +
      suffix
    );
  }

  const sameScope = (m, j) => j.group === m.group && j.sender === m.sender;
  function byName(m, target) {
    const name = target.toLowerCase();
    return jobs(store.data).filter(
      (j) => sameScope(m, j) && j.text.toLowerCase().includes(name),
    );
  }

  // “取消编译” may refer to ordinary work. Only intercept named edits
  // when there is at least one matching schedule for this sender and chat.
  function matches(m, text, { readOnly = false } = {}) {
    if (stopped() || !inScope(m) || typeof text !== "string") return false;
    const args = parse(text.trim());
    // A typed answer describing a schedule must not create or change one.
    if (readOnly) return args?.action === "list";
    return (
      !!args &&
      (!args.target ||
        position.test(args.target) ||
        byName(m, args.target).length > 0)
    );
  }

  async function command(m, text) {
    if (stopped() || !inScope(m) || typeof text !== "string") return;
    const args = parse(text.trim());
    if (!args) return;
    if (m.quote !== undefined || m.loadAttachments)
      return "请单独发一条消息管理定时任务。";
    const { action, target } = args;
    if (!target) return tool(m, args, signal, true);
    const ordinal = position.exec(target);
    let job;
    if (ordinal) {
      const ids = selections.get(scopeKey(m));
      const id = ids?.[Number(ordinal[1] ?? ordinal[2]) - 1];
      job = jobs(store.data).find((j) => j.id === id && sameScope(m, j));
      if (!job) return "没有这个选项，请重新发「查看任务」。";
    } else {
      const candidates = byName(m, target);
      if (candidates.length > 1)
        return list(m, candidates, true, "有多项符合，请选一项。\n");
      job = candidates[0];
      if (!job) return "未找到对应的定时任务或提醒。发「查看任务」核对。";
    }
    let { when } = args;
    // A change to just the time of day keeps a recurring job recurring.
    if (job.daily && clock.test(when))
      when = (job.weekday ? "weekly " + job.weekday : "daily") + " " + when;
    return tool(m, { action, id: job.id, ...(when && { when }) });
  }

  async function tool(m, args, turnSignal = signal, numbered = false) {
    const cancelled = () => stopped() || turnSignal?.aborted;
    if (cancelled() || !inScope(m))
      return "接收已停止或会话不匹配，无法管理任务。";
    const request = prepareJob(args);
    if (typeof request === "string") return request;
    const { action, id, kind, text, when } = request;
    const { group, sender } = m;
    const own = (j) => sameScope(m, j);
    const scope = privateChat ? "当前私聊" : "本群";
    const current = access();
    if (!PERMISSIONS.includes(current)) return "当前权限无效，无法管理任务。";
    try {
      if (action === "list") {
        await prune();
        if (cancelled()) return "接收已停止，无法查看任务。";
        return list(m, jobs(store.data).filter(own), numbered);
      }
      const missing = "未找到你在" + scope + "的该任务。请发「查看任务」核对。";
      const before = id && jobs(store.data).find((j) => own(j) && j.id === id);
      if (id && !before) return missing;
      let time = resolvedTimes.get(request) ?? before;
      if (before?.total && clock.test(when)) {
        const { intervalMs, remaining, total } = before;
        time = { ...time, intervalMs, remaining, total };
        if (!validSeries(time)) return "时间无效。" + usage;
      }
      const shortReply =
        supportsQQReplies &&
        time &&
        !time.daily &&
        Number.isSafeInteger(m.replyUntil) &&
        m.replyUntil <= Date.now() + 55 * 60_000 &&
        lastDue(time) <= m.replyUntil &&
        (time.total ?? 1) <= Math.min(3, m.replyBudget ?? 3) &&
        typeof m.id === "string" &&
        m.id.length > 0 &&
        m.id.length <= 1024 &&
        m.reply === m.id;
      // Network I/O must not hold the shared state writer. Refuse only a
      // known denial and re-check the job after the asynchronous lookup.
      if (action !== "cancel" && !shortReply && allowsPush) {
        const allowed = await allowsPush(group, turnSignal);
        if (cancelled()) return "操作已中断，未修改任务。";
        if (allowed === false)
          return (
            (action === "create" ? "这次没设上。" : "这次没改成。") +
            (group
              ? "QQ 返回本群主动通知已关闭。" + groupPushGuide
              : "请在 QQ 机器人资料卡开启「允许主动发消息」。")
          );
        // Do not consume a short countdown waiting for the platform. Absolute
        // times must stay pinned, even if a clock boundary passed meanwhile.
        if (when && (time?.intervalMs || /^\d+[smhd]$/.test(when.trim())))
          time = schedule(when, Date.now());
      }
      let reply = "接收已停止或权限已变更，请重新操作。";
      await store.update((data) => {
        if (cancelled() || access() !== current) return {};
        const rows = jobs(data);
        const index = rows.findIndex((j) => own(j) && j.id === id);
        if (action !== "create" && index < 0) {
          reply = missing;
          return {};
        }
        if (action !== "create" && rows[index] !== before) {
          reply = "任务刚刚有变动，请发「查看任务」核对后重试。";
          return {};
        }
        if (action === "cancel") {
          const [job] = rows.splice(index, 1);
          reply =
            "已取消" +
            (job.kind === "remind" ? "提醒" : "任务") +
            "「" +
            preview(job.text, 64) +
            "」。";
        } else {
          let job;
          if (action === "create") {
            if (
              rows.length >= maxJobs ||
              (!privateChat &&
                rows.filter((j) => j.group === group).length >= 8) ||
              rows.filter(own).length >= (privateChat ? 16 : 4)
            ) {
              reply = "定时任务已达上限。请发「查看任务」，取消不需要的任务。";
              return {};
            }
            // Never reuse an ID still referenced by a displayed position.
            const listed = selections.get(scopeKey(m));
            let next;
            do next = String(randomInt(100000, 1000000));
            while (rows.some((j) => j.id === next) || listed?.includes(next));
            job = {
              id: next,
              sender,
              ...(privateChat ? { identity } : { group }),
              permission: current,
              workspace,
            };
            rows.push(job);
          } else {
            job = rows[index] = { ...rows[index] };
          }
          if (when !== undefined) {
            if (!time || time.at <= Date.now()) {
              reply = "时间已过，请重新选择。";
              return {};
            }
            delete job.weekday;
            delete job.intervalMs;
            delete job.remaining;
            delete job.total;
            Object.assign(job, time);
          }
          if (kind !== undefined) job.kind = kind;
          if (text !== undefined) job.text = text.trim();
          delete job.replyId;
          delete job.replyUntil;
          delete job.replySeq;
          if (shortReply) {
            job.replyId = m.reply;
            job.replyUntil = m.replyUntil + lateAllowance;
            job.replySeq = 2;
          }
          reply = confirmation(job, action, when);
          if (
            privateChat &&
            identity?.startsWith("weixin:") &&
            (job.daily ||
              lastDue(job) >= (data.lastInboundAt ?? Date.now()) + 86400000)
          )
            reply +=
              "\n部分安排可能超出微信 24 小时回复窗口。请在执行前一天内私聊我，例如发 /status。";
        }
        return { [key]: rows };
      });
      arm();
      return reply;
    } catch {
      return "无法确认任务已保存。请发「查看任务」核对后再操作。";
    }
  }

  // Claim one occurrence durably before making any model or delivery call.
  // An uncertain send must never be retried, including after a restart.
  async function fire() {
    let selected;
    await store.update((data) => {
      if (stopped()) return {};
      const now = Date.now();
      const keep = [];
      const cutoff = Math.max(since, now - lateAllowance);
      for (let job of jobs(data)) {
        // After sleep or a slow turn, keep at most the most recent due run.
        // Never replay offline or stale occurrences. Keep the initial cadence.
        if (job.total && job.at <= now) {
          const latest = Math.floor((now - job.at) / job.intervalMs);
          const skip = Math.max(
            Math.ceil((cutoff - job.at) / job.intervalMs),
            Math.min(job.remaining - 1, latest),
          );
          if (skip >= job.remaining) continue;
          if (skip) job = advance(job, skip);
        }
        const missed = job.at < cutoff;
        if (
          job.at > now ||
          (!missed && (selected || (modelTask && job.kind === "task")))
        ) {
          keep.push(job);
          continue;
        }
        if (!missed)
          selected = job.total
            ? { ...job, runIndex: job.total - job.remaining + 1 }
            : job;
        if (job.daily)
          keep.push({ ...job, at: nextClock(job.daily, now, job.weekday) });
        else if (job.remaining > 1) keep.push(advance(job, 1));
      }
      return { [key]: keep };
    });
    if (!selected || stopped()) return;
    // One model at a time, but a slow model must not starve plain reminders
    // or push them past QQ's reply window. Keep a single wake-up timer.
    if (selected.kind === "remind") return deliver(selected);
    modelTask = deliver(selected).finally(() => {
      modelTask = undefined;
      arm();
    });
  }

  async function deliver(selected) {
    try {
      if (
        (await verifyConfig()) &&
        !stopped() &&
        selected.permission === access()
      ) {
        assertReplyWindow(selected);
        await execute(selected);
        const key = scopeKey(selected);
        if (failures.get(key)?.id === selected.id) failures.delete(key);
      }
    } catch (error) {
      if (!stopped()) {
        const key = scopeKey(selected);
        failures.delete(key);
        if (failures.size >= maxJobs)
          failures.delete(failures.keys().next().value);
        failures.set(key, {
          id: selected.id,
          at: Date.now(),
          hint:
            error instanceof ReplyExpired
              ? "QQ 原消息已超过 60 分钟回复时限，本次结果未发送。"
              : deliveryHint(error) || "未确认送达，请先核对聊天记录。",
        });
      }
      console.error(
        "Scheduled job could not be executed. Skipping this occurrence.",
      );
    }
  }

  function arm(recheck = 0) {
    clearTimeout(timer);
    if (!started || stopped() || running) return;
    const rows = jobs(store.data);
    const needsCleanup = stale(rows);
    const next = modelTask
      ? rows.find((job) => job.kind === "remind")
      : rows[0];
    if (!needsCleanup && !next) return;
    const wait = Math.max(recheck, needsCleanup ? 0 : next.at - Date.now());
    // Recheck the wall clock after sleep and avoid overflowing Node's timeout.
    if (wait > 60000) timer = setTimeout(arm, 60000);
    else
      timer = setTimeout(() => {
        if (stopped()) return;
        let backoff = 0;
        running = fire()
          .catch(() => {
            // A persistently full disk must not cause a zero-delay retry loop.
            backoff = 60000;
            console.error("Scheduled job could not be saved.");
          })
          .finally(() => {
            running = undefined;
            arm(backoff);
          });
      }, wait);
    timer.unref?.();
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", close);
    return Promise.all([running, modelTask]);
  }

  return {
    matches,
    command,
    tool,
    prune,
    start() {
      if (started || stopped()) return;
      started = true;
      signal?.addEventListener("abort", close, { once: true });
      arm();
    },
    close,
  };
}
