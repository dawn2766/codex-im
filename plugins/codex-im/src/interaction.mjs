import { randomInt } from "node:crypto";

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
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029]|\r(?!\n)|\x60{3}|<\s*(?:qqbot|@)|@everyone|(?:同意|approve)\s*\d{6}/iu.test(
    s,
  );

// Approval details must fit in one message, verbatim. Never grant based on
// a truncated diff, a Markdown link label or a request for secret input.
function card(request, id, index, weixin) {
  const { kind, questions } = request;
  const q = questions?.[index];
  const lines = [];
  let prefix = "",
    instructions;
  if (kind === "input") {
    if (!q?.question || q.isSecret) return;
    if (questions.length > 1) prefix = `(${index + 1}/${questions.length}) `;
    if (q.header && q.header !== q.question) lines.push(q.header);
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
      : "文字";
    const skip =
      questions.length > 1
        ? "发“跳过”将跳过整组，之前的回答也不提交。"
        : "也可发“跳过”。";
    instructions = "直接回复" + hint + "。" + skip;
  } else {
    if (!Object.hasOwn(approvals, kind) || !request.details?.trim()) return;
    prefix = "本机 Codex · " + approvals[kind] + "\n";
    if (request.reason) lines.push("原因：" + request.reason);
    lines.push(request.details);
    const scope = kind === "permissions" ? "本轮有效" : "仅限这次";
    const warning =
      kind === "confirm"
        ? "仅将决定传给桌面任务，不授予系统权限。"
        : "可能超出当前沙箱。请核对以上全部内容。";
    instructions =
      warning + "\n回“拒绝”或复制下一行批准（" + scope + "）\n同意" + id;
  }
  if (!lines.every(validText)) return;
  const body = lines.join("\n").replaceAll("\r\n", "\n");
  if (
    /(?:\bBearer\s+[\w.\-]+|\b(?:sk-|ghp_|github_pat_|AKIA)[\w-]{12,}|-----BEGIN [^-]*PRIVATE KEY|(?:password|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*\S)/iu.test(
      body,
    )
  )
    return;
  const literal =
    weixin && kind !== "input"
      ? "\x60\x60\x60\n" + body + "\n\x60\x60\x60"
      : body;
  const text = `${prefix}${literal}\n\n${instructions}`;
  if ([...text].length <= 1800) return text;
}

export function interactionReply(text, pending) {
  if (/^(?:查看请求|show request)$/i.test(text)) return { kind: "show" };
  if (
    pending &&
    (pending.question ? /^(?:跳过|skip)$/i : /^(?:拒绝|deny)$/i).test(text)
  )
    return { kind: "decline" };
  const grant = /^(?:同意|approve) *(\d{6})$/i.exec(text);
  if (grant) return { kind: "approve", id: grant[1] };
  if (pending?.question && text && !/^\/[a-z][\w-]*(?:\s|$)/i.test(text))
    return { kind: "answer", value: text };
}

// Exactly one live prompt per owner DM. Each request lives for at most the
// active turn. Only an explicit, fresh typed approval can consume its number.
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
    if (!p || p.signal.aborted) return;
    return p;
  }
  #fresh(m, opened) {
    // QQ timestamps can have only second precision.
    if (this.service.identity.startsWith("qq:"))
      opened = Math.floor(opened / 1000) * 1000;
    return m.reply && (m.receivedAt == null || m.receivedAt >= opened);
  }
  // A real contribution gives the task a fresh QQ reply window and budget.
  // Unrelated messages such as /status must never move its reply target.
  #useMessage(m) {
    this.stopTyping?.();
    this.stopTyping = undefined;
    this.message = m;
    this.sequence = 1;
  }
  setSteer(send) {
    const opened = Date.now();
    const available = () =>
      !this.signal.aborted &&
      this.steer === steer &&
      !this.pending &&
      !this.reserved;
    const steer = async (m, text) => {
      await this.check();
      if (!available() || !this.#fresh(m, opened)) return false;
      const { message, sequence } = this;
      if (!(await send(text))) return false;
      if (available() && this.message === message && this.sequence === sequence)
        this.#useMessage(m);
      return true;
    };
    this.steer = steer;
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
      if (!count) return null;
      const answers = [];
      for (let i = 0; i < count; i++) {
        await this.check();
        if (signal.aborted) return null;
        const weixin = this.service.identity.startsWith("weixin:");
        let id;
        if (!input) {
          do {
            id = String(
              weixin ? randomInt(100000, 550000) : randomInt(550000, 1000000),
            );
          } while (this.#issued.has(id));
          this.#issued.add(id);
        }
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
    const cancel = () => resolve();
    const p = { ...prompt, resolve, opened: Date.now(), signal };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const sent = this.service.send(prompt.text, this.reply, signal, {
        sequence: this.sequence++,
        literal: true,
        ...(this.desktop && { proactive: true }),
      });
      await Promise.race([sent, promise]);
      if (signal.aborted) return;
      this.#current = p;
      return await promise;
    } finally {
      signal.removeEventListener("abort", cancel);
      this.#current = undefined;
    }
  }
  async respond(m, reply) {
    const p = this.pending;
    if (!p) return "当前没有待回答或待审批的请求。";
    await this.check();
    if (p !== this.pending) return "请求已失效。";
    if (reply.kind === "show") return p.text;
    if (!this.#fresh(m, p.opened))
      return "这条消息早于当前请求。发“查看请求”重新核对。";
    let value = reply.value;
    const q = p.question;
    if (reply.kind === "decline") value = null;
    else if (reply.kind === "approve" && !q && reply.id === p.id) value = true;
    else if (reply.kind === "answer" && q && value) {
      if ([...value].length > 1000) return "回答限 1,000 字符，请缩短后重发。";
      if (q.options?.length) {
        const byNumber = /^\d+$/.test(value) && q.options[Number(value) - 1];
        const option = byNumber || q.options.find((o) => o.label === value);
        if (option) value = option.label;
        else if (!q.isOther)
          return "请直接回复选项序号。发“查看请求”重看选项。";
      }
    } else return "回复与当前请求不匹配。发“查看请求”重新核对。";
    this.#useMessage(m);
    this.#current = undefined;
    p.resolve(value);
  }
}
