import { randomInt } from "node:crypto";

const ttl = 5 * 60_000;
const approvals = {
  command: "执行命令",
  file: "修改文件",
  permissions: "本轮额外权限",
  confirm: "桌面任务确认",
};
const validText = (s) =>
  typeof s === "string" &&
  s.length <= 3600 &&
  s.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029]|\r(?!\n)|\x60{3}|<\s*(?:qqbot|@)|@everyone|\/(?:approve|answer|deny)\b/iu.test(
    s,
  );

// Approval details must fit in one message, verbatim. Never grant based on
// a truncated diff, a Markdown link label or a request for secret input.
function card(request, id, index, weixin) {
  const { kind, questions } = request;
  const q = questions?.[index];
  const lines = [];
  let heading, instructions;
  if (kind === "input") {
    if (!q?.question || q.isSecret) return;
    heading =
      "请回答" +
      (questions.length > 1 ? ` · ${index + 1}/${questions.length}` : "");
    if (q.header) lines.push(q.header);
    lines.push(q.question);
    if (q.options?.length) {
      for (const [i, option] of q.options.entries()) {
        if (
          !option.label ||
          !validText(option.label) ||
          !validText(option.description ?? "")
        )
          return;
        lines.push(
          `${i + 1}. ${option.label}` +
            (option.description ? " — " + option.description : ""),
        );
      }
    }
    const hint = q.options?.length
      ? "选项序号" + (q.isOther ? "或文字" : "")
      : "你的回答";
    const skip =
      questions.length > 1 ? "跳过整组，不提交之前的选择" : "跳过本次提问";
    instructions = `回答 /answer ${id} ${hint}\n${skip} /deny ${id}`;
  } else {
    if (!Object.hasOwn(approvals, kind) || !request.details?.trim()) return;
    heading = "请求审批 · " + approvals[kind];
    if (request.reason) lines.push("原因：" + request.reason);
    lines.push(request.details);
    const scope = kind === "permissions" ? "允许本轮" : "仅允许这次";
    const warning =
      kind === "confirm"
        ? "仅将决定传给桌面任务，不授予系统权限。"
        : "可能超出当前沙箱。请核对以上全部内容。";
    instructions = `${warning}\n${scope} /approve ${id}\n拒绝 /deny ${id}`;
  }
  if (!lines.every(validText)) return;
  const body = lines.join("\n").replaceAll("\r\n", "\n");
  if (
    /(?:\bBearer\s+[\w.\-]+|\b(?:sk-|ghp_|github_pat_|AKIA)[\w-]{12,}|-----BEGIN [^-]*PRIVATE KEY|(?:password|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*\S)/iu.test(
      body,
    )
  )
    return;
  const literal = weixin ? "\x60\x60\x60\n" + body + "\n\x60\x60\x60" : body;
  const text = `本机 Codex · ${heading} · ${id}\n${literal}\n\n${instructions}\n请单独发文字，从首次发送起最多 5 分钟有效。/pending 查看`;
  if ([...text].length <= 1800) return text;
}

export const isInteractionCommand = (cmd) =>
  ["/pending", "/answer", "/approve", "/deny"].includes(cmd);

// Exactly one live prompt per owner DM. Each request lives for at most the
// active turn. Only an explicit, fresh typed command can consume its number.
export class Interactions {
  #tail = Promise.resolve();
  #end = new AbortController();
  #issued = new Set();
  #current;
  constructor({
    service,
    message,
    signal,
    check,
    allowApprovals,
    stopTyping,
    desktop = false,
  }) {
    this.service = service;
    this.message = message;
    this.desktop = desktop;
    this.sequence = 1;
    this.signal = AbortSignal.any([signal, this.#end.signal]);
    this.check = check;
    this.allowApprovals = allowApprovals === true;
    this.stopTyping = stopTyping;
  }
  close() {
    this.#end.abort();
  }
  get reply() {
    return this.message.reply;
  }
  get remaining() {
    if (!this.message.replyUntil) return 3;
    if (this.reserved) return 1;
    return Math.min(3, (this.stopTyping?.usedReply ? 4 : 5) - this.sequence);
  }
  get pending() {
    const p = this.#current;
    if (!p || p.signal.aborted || Date.now() >= p.until) return;
    return p;
  }
  request(request, cancel) {
    const signal = cancel
      ? AbortSignal.any([this.signal, cancel])
      : this.signal;
    const run = this.#tail.then(async () => {
      if (signal.aborted || (!this.desktop && !this.reply) || this.reserved)
        return null;
      const input = request.kind === "input";
      if (!input && !this.allowApprovals) return null;
      const count = input ? request.questions?.length : 1;
      if (!count || count > 8 || this.#issued.size + count > 32) return null;
      const answers = [];
      for (let i = 0; i < count; i++) {
        await this.check();
        if (signal.aborted) return null;
        const weixin = this.service.identity.startsWith("weixin:");
        let id;
        do {
          id = String(
            weixin ? randomInt(100000, 550000) : randomInt(550000, 1000000),
          );
        } while (this.#issued.has(id));
        this.#issued.add(id);
        const text = card(request, id, i, weixin);
        if (!text || this.remaining < 2) return null;
        this.stopTyping?.();
        const value = await this.#ask(
          { id, text, question: input ? request.questions[i] : null },
          signal,
        );
        if (value === undefined || signal.aborted) return null;
        await this.check();
        if (signal.aborted) return null;
        if (value === null) {
          this.declined = true;
          return null;
        }
        if (!input) return value === true;
        answers.push(value);
      }
      return answers;
    });
    this.#tail = run.catch(() => null);
    return this.#tail;
  }
  async #ask(prompt, signal) {
    const { promise, resolve } = Promise.withResolvers();
    const deadline = new AbortController();
    const expire = () => {
      resolve();
      deadline.abort();
    };
    const timer = setTimeout(() => {
      this.expired = true;
      expire();
    }, ttl);
    const p = { ...prompt, resolve, until: Date.now() + ttl, signal };
    signal.addEventListener("abort", expire, { once: true });
    try {
      const sent = this.service.send(prompt.text, this.reply, deadline.signal, {
        sequence: this.sequence++,
        literal: true,
        ...(this.desktop && { proactive: true }),
      });
      await Promise.race([sent, promise]);
      if (deadline.signal.aborted || Date.now() >= p.until) return;
      this.#current = p;
      return await promise;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", expire);
      this.#current = undefined;
    }
  }
  async command(m, cmd, arg) {
    const p = this.pending;
    if (!p) return "当前没有待回答或待审批的请求。";
    await this.check();
    if (p !== this.pending) return "请求已失效。";
    if (cmd === "/pending") return p.text;
    const match = /^(\d{6})(?:\s+([\s\S]+))?$/.exec(arg);
    if (match?.[1] !== p.id || !m.reply)
      return "编号不匹配或已过期。发 /pending 查看当前请求。";
    let value = match[2];
    const q = p.question;
    if (cmd === "/deny" && !value) value = null;
    else if (cmd === "/approve" && !q && !value) value = true;
    else if (cmd === "/answer" && q && value) {
      if ([...value].length > 1000) return "回答限 1,000 字符，请缩短后重发。";
      if (q.options?.length) {
        const option = /^\d+$/.test(value)
          ? q.options[Number(value) - 1]
          : q.options.find((o) => o.label === value);
        if (option) value = option.label;
        else if (!q.isOther || /^\d+$/.test(value))
          return "请按 /pending 中的选项序号回答。";
      }
    } else return "指令与请求不符。发 /pending 查看用法。";
    // A fresh reply context avoids consuming the original QQ message's
    // limited reply budget. Never substitute a later unrelated DM.
    this.message = m;
    this.stopTyping = undefined;
    this.sequence = 1;
    this.#current = undefined;
    p.resolve(value);
  }
}
