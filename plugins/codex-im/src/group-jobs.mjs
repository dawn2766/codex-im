import { randomInt } from "node:crypto";

const maxJobs = 32;
const clock = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
export const openId = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const chineseReminder = /^(\d+)\s*(秒|分钟|小时|天)\s*后提醒我[：:\s]*([\s\S]*)$/u;
export function isGroupJobCommand(text) {
  return (
    /^\/(?:schedule|remind|jobs|cancel)(?:\s|$)/.test(text) ||
    chineseReminder.test(text)
  );
}
const validText = (text) =>
  typeof text === "string" &&
  text.length <= 1000 &&
  text.trim().length > 0 &&
  text.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text) &&
  [...text].length <= 500;
const usage =
  "例如 /schedule 10m 总结进度、/schedule 18:00 生成报告、/schedule daily 09:00 列出计划，或 /remind 10s 喝水。时间按本机时区计算。";

// Advance by a calendar day, not by 24 hours across a daylight-saving change.
function nextClock(value, now) {
  const [hour, minute] = value.split(":").map(Number);
  const date = new Date(now);
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= now) {
    date.setDate(date.getDate() + 1);
    date.setHours(hour, minute, 0, 0);
  }
  return date.getTime();
}

function parse(input) {
  const chinese = chineseReminder.exec(input);
  if (chinese) {
    const unit = { 秒: "s", 分钟: "m", 小时: "h", 天: "d" }[chinese[2]];
    input = "/remind " + chinese[1] + unit + " " + chinese[3];
  }
  if (!/^\/(?:remind|schedule)(?:\s|$)/.test(input)) return;
  const match = /^\/(remind|schedule)\s+(?:(daily)\s+)?(\S+)\s+([\s\S]+)$/.exec(
    input,
  );
  if (!match) return usage;
  const [, command, daily, when, body] = match;
  if (!validText(body)) return "请输入 1 至 500 字的任务或提醒内容。";
  const now = Date.now();
  let at;
  if (clock.test(when)) at = nextClock(when, now);
  else {
    const delay = /^(\d+)([smhd])$/.exec(when);
    if (daily || !delay) return usage;
    const seconds =
      Number(delay[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[delay[2]];
    at = now + seconds * 1000;
    if (seconds <= 0 || !Number.isFinite(new Date(at).getTime())) return usage;
  }
  return {
    kind: command === "remind" ? "remind" : "task",
    at,
    daily: daily ? when : "",
    text: body.trim(),
  };
}

function describe(job) {
  const date = new Date(job.at);
  const pad = (n) => String(n).padStart(2, "0");
  const when = job.daily
    ? "每天 " + job.daily
    : pad(date.getMonth() + 1) +
      "-" +
      pad(date.getDate()) +
      " " +
      [date.getHours(), date.getMinutes(), date.getSeconds()]
        .map(pad)
        .join(":");
  return (job.kind === "remind" ? "提醒 " : "任务 ") + job.id + " · " + when;
}

export function createGroupJobs({
  store,
  signal,
  execute,
  verifyConfig,
  permission = "read-only",
  workspace = "",
}) {
  // The listener store already scopes these rows to one bot and paired owner.
  // A changed permission or workspace invalidates even a recurring job.
  const since = Date.now();
  let timer,
    running,
    started = false,
    closed = false;
  const stopped = () => closed || signal?.aborted;
  function jobs(data) {
    if (!Array.isArray(data.groupJobs)) return [];
    const ids = new Set();
    return data.groupJobs
      .slice(0, maxJobs)
      .filter((j) => {
        if (
          !openId(j?.group) ||
          !openId(j.sender) ||
          typeof j.id !== "string" ||
          !/^\d{6}$/.test(j.id) ||
          ids.has(j.id) ||
          j.permission !== permission ||
          j.workspace !== workspace ||
          !["task", "remind"].includes(j.kind) ||
          !validText(j.text) ||
          !Number.isSafeInteger(j.at) ||
          j.at < 0 ||
          j.at > 8640000000000000 ||
          typeof j.daily !== "string" ||
          (j.daily && !clock.test(j.daily))
        )
          return false;
        ids.add(j.id);
        return true;
      })
      .sort((a, b) => a.at - b.at);
  }

  async function command(m, text) {
    if (
      stopped() ||
      !openId(m?.group) ||
      !openId(m.sender) ||
      typeof text !== "string"
    )
      return;
    const mine = (j) => j.group === m.group && j.sender === m.sender;
    const input = text.trim();
    if (input === "/jobs") {
      const own = jobs(store.data).filter(mine);
      if (!own.length) return "你在本群没有待执行的任务或提醒。";
      return (
        own
          .map(
            (j) =>
              describe(j) +
              " · " +
              [...j.text.replace(/\s+/g, " ")].slice(0, 36).join(""),
          )
          .join("\n") + "\n按本机时间执行，发送 /cancel 编号 可取消。"
      );
    }
    const cancel = /^\/cancel(?:\s+(\d{6}))?$/.exec(input);
    if (/^\/cancel(?:\s|$)/.test(input) && !cancel?.[1])
      return "发送 /jobs 查看编号，再用 /cancel 编号 取消。";
    const spec = cancel ? null : parse(input);
    if (!cancel && (!spec || typeof spec === "string")) return spec;
    let reply;
    await store.update((data) => {
      const rows = jobs(data);
      if (cancel) {
        const index = rows.findIndex((j) => mine(j) && j.id === cancel[1]);
        if (index < 0) return {};
        rows.splice(index, 1);
        reply = "已取消 " + cancel[1] + "。";
      } else {
        if (
          rows.length >= maxJobs ||
          rows.filter((j) => j.group === m.group).length >= 8 ||
          rows.filter(mine).length >= 4
        ) {
          reply = "定时任务已达上限，请先用 /jobs 查看并取消不需要的任务。";
          return {};
        }
        let id;
        do id = String(randomInt(100000, 1000000));
        while (rows.some((j) => j.id === id));
        const job = {
          id,
          group: m.group,
          sender: m.sender,
          permission,
          workspace,
          ...spec,
        };
        rows.push(job);
        reply = "已添加" + describe(job) + "（本机时间）。请保持 QQ 接收开启。";
      }
      return { groupJobs: rows };
    });
    arm();
    return reply ?? "未找到你在本群的该任务。";
  }

  // Claim one occurrence durably before making any model or delivery call.
  // An uncertain send must never be retried, including after a restart.
  async function fire() {
    let selected;
    await store.update((data) => {
      const now = Date.now();
      const keep = [];
      for (const job of jobs(data)) {
        const missed = job.at < Math.max(since, now - 5 * 60_000);
        if (job.at > now || (!missed && selected)) {
          keep.push(job);
          continue;
        }
        if (!missed) selected = job;
        if (job.daily) keep.push({ ...job, at: nextClock(job.daily, now) });
      }
      return { groupJobs: keep };
    });
    try {
      if (selected && !stopped() && (await verifyConfig()) && !stopped())
        await execute(selected);
    } catch {
      console.error(
        "QQ scheduled job could not be executed. Skipping this occurrence.",
      );
    }
  }

  function arm(recheck = 0) {
    clearTimeout(timer);
    if (!started || stopped() || running) return;
    const rows = jobs(store.data);
    const prune = rows.length !== (store.data.groupJobs?.length ?? 0);
    if (!prune && !rows.length) return;
    const wait = Math.max(recheck, prune ? 0 : rows[0].at - Date.now());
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
            console.error("QQ scheduled job could not be saved.");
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
    return running;
  }

  return {
    command,
    start() {
      if (started || stopped()) return;
      started = true;
      signal?.addEventListener("abort", close, { once: true });
      arm();
    },
    close,
  };
}
