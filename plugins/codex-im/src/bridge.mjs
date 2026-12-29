import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readState, save, stateFile } from "./config.mjs";
import { assertReplyWindow, createJobs, scheduledPrompt } from "./jobs.mjs";
import { ReplyPages } from "./replies.mjs";
import { Interactions, interactionReply } from "./interaction.mjs";
import { withQuote } from "./message-text.mjs";
import { imToolSchema, mentionsInterval } from "./im-tools.mjs";
import {
  permissionName,
  modelName,
  effortName,
  promptText,
  EFFORTS,
} from "./permissions.mjs";

const engineNames = { codex: "Codex", dot: "Dot" };
const dotUnavailable = "此私聊未授权 Dot。请在电脑的 Dot 设置中勾选并保存。";
const dotIssues = {
  starting: "Dot 正在连接。稍后用 /status 查看。",
  listening: "Dot 尚未订阅。请将电脑上的订阅指令发到 Dot 主会话。",
  filtered:
    "Dot 目前只订阅了另一个私聊。请在主会话停止旧订阅，再订阅全部已授权私聊。",
  error: "Dot 已离线。请在电脑上检查隧道连接。",
};
const providerIssues = {
  EPROVIDERPIN:
    "固定对话属于其他模型服务商。请在电脑上取消固定或改用当前服务商的对话。",
  EPROVIDERAUTH:
    "服务商拒绝了本次请求。请检查本机 Codex 的登录状态、API 密钥和模型访问权限。",
  EPROVIDERMODEL: "服务商找不到所选模型。发 /model 查看或直接指定模型 ID。",
  EPROVIDERRATE: "模型服务商限流或额度不足。请稍后重试或检查账户额度。",
};
const dotActivity = {
  sending: "正在向 Dot 投递消息。",
  waiting: "消息已受理，正在等 Dot 回复。",
  slow: "已等待超过 2 分钟。请在 Dot 主会话查看处理进度。",
  failed: "消息未送达 Dot。请检查订阅和网络。",
  unconfirmed: "已请求发送回复，尚未确认送达。请勿重复提交。",
  unavailable: "暂时无法获取 Dot 进度。",
};
const help = [
  "私聊指令",
  "/status 查看状态 · /config 查看设置",
  "/tools 查看私聊工具",
  "/engine dot 切换到 Dot",
  "/engine codex 返回本机 Codex",
  "/engine default 恢复默认",
  "/dot 消息 仅这条发给 Dot",
  "",
  "本机定时 · 直接说",
  "一分钟后提醒我喝水",
  "每周五 17:00 整理周报",
  "查看任务 · 把周报改到 16:00 · 取消周报",
  "",
  "本机 Codex",
  "/new 新建对话（未固定时）",
  "/stop 中断任务",
  "任务执行中可直接发文字补充或追问。",
  "收到问题，直接回序号或文字，也可发“跳过”。",
  "审批请核对后复制“同意”开头的整行，或回“拒绝”。发“查看请求”重看。",
  "/more 继续阅读长回复",
  "/file 路径 取回文件（绝对路径或工作区相对路径）",
  "/image 路径 预览 JPG、PNG 图片",
  "/video 路径 发送 MP4 视频",
  "",
  "私聊设置 · 不带参数可查看选项",
  "/model 模型 ID",
  "/effort 推理强度",
  "/permission read | write | full",
  "/prompt 身份提示词 · /prompt clear 清除",
  "/reset 恢复模型、强度和提示词，保留权限",
].join("\n");

const aliases = {
  read: "read-only",
  write: "workspace-write",
  full: "danger-full-access",
};
const permissions = {
  "read-only": "只读",
  "workspace-write": "工作区可写",
  "danger-full-access": "完全权限",
};
const validators = {
  model: modelName,
  effort: effortName,
  prompt: promptText,
  permission: permissionName,
};
const fileSent = "文件已发送到当前私聊。";
const fileFailed = "未确认文件送达。请先核对收件记录、文件路径和大小。";

function standaloneText(m) {
  return (
    m.reply &&
    !m.transcript &&
    !m.forwarded &&
    m.quote === undefined &&
    !m.loadAttachments
  );
}

// Ignore quoted examples and ambiguous instructions when inferring a file request.
function fileRequest(text) {
  const input = text
    .normalize("NFKC")
    .replace(/`[^`]*`|“[^”]*”|「[^」]*」|"[^"]*"|‘[^’]*’/gu, " ")
    .replace(/\s+/g, " ");
  if (
    /(?:不|别|勿|禁止|无需|取消|如何|怎么|解释)[^,。!?;]{0,24}(?:发|传|返回|附上|附件)/u.test(
      input,
    ) ||
    /[发传](?:送?到.{0,8}群|[^,。!?;]{0,32}给(?!我)|.{0,6}(?:消息|提醒|通知|验证码|链接))|邮箱|邮件/u.test(
      input,
    ) ||
    /\b(?:not|never|don['’]t|without|explain|email|how to|message|reminder|link|(?:send|share|return|attach) [^,!?;]{0,64}\bto (?!me\b)\w+)\b/iu.test(
      input,
    )
  )
    return;
  // A text request like "send me another explanation" should keep its
  // conversation history without triggering a transfer.
  const deliverable =
    /文件|附件|截图|图片|照片|原图|图表|视频|报告|[周月日年简]报|文档|表格|幻灯片|演示稿|压缩包|脚本|源码|(?:整理|生成|导出|打包)(?:完成|好|完)?后|(?:\b(?:attachments?|files?|screenshots?|images?|pictures?|photos?|videos?|reports?|slides?|documents?|spreadsheets?|archives?|pdf|xlsx?|docx?|pptx?|csv|zip)|\.[a-z0-9]{1,10})\b/iu.test(
      input,
    );
  if (
    (deliverable &&
      /(?:发|传)(?:送)?(?:给我|我|过来)|给我(?:发|传)|\b(?:send|share|return|attach) me\b/iu.test(
        input,
      )) ||
    /(?:作为|以)附件(?:形式)?(?:发|返回)/u.test(input) ||
    /(?:发送|返回|附上|发回|(?<![开研转])发|(?<![上宣])传)\s*(?:一[份张个段]|这个|该)?(?:文件|附件|截图|图片|照片|原图|图表|视频|[^\s,。!?;]+\.\w+\b)/u.test(
      input,
    ) ||
    /\b(?:send|share|return|attach) (?:the |an? |this )?(?:attachment|file|screenshot|image|picture|photo|video|report|pdf|[\w.-]+\.\w+)\b/iu.test(
      input,
    )
  )
    return {
      image:
        /\b(?:image|picture|photo|screenshot|preview|png|jpe?g)\b|图片|照片|预览|截图|原图|图表/iu.test(
          input,
        ),
      video: /\b(?:video|mp4)\b|视频/iu.test(input),
    };
}

function revision(epoch, settings) {
  return createHash("sha256")
    .update(JSON.stringify([epoch, settings]))
    .digest("hex");
}
// A v0.5 revision included the retired role field. Recognize its digest
// during migration so an owner's lower permission is not silently lost.
function matchesLegacyRevision(saved, epoch, { permission, ...rest }) {
  return ["assistant", "developer", "reviewer"].some(
    (preset) => saved === revision(epoch, { permission, preset, ...rest }),
  );
}
export async function makeStore(channel, identity, conversationEpoch) {
  let data = await readState(channel, identity),
    tail = Promise.resolve();
  if (conversationEpoch && data.conversationEpoch !== conversationEpoch) {
    data = { ...data, conversationEpoch, thread: null, toolThread: null };
    await save(stateFile(channel), data);
  }
  return {
    get data() {
      return data;
    },
    update(patch) {
      const op = tail.then(async () => {
        // Compare inside the queue. Receipt callbacks must always run.
        if (
          typeof patch !== "function" &&
          Object.entries(patch).every(([k, v]) => isDeepStrictEqual(data[k], v))
        )
          return;
        const next = {
          ...data,
          ...(typeof patch === "function" ? patch(data) : patch),
        };
        await save(stateFile(channel), next);
        data = next;
      });
      tail = op.catch(() => {});
      return op;
    },
  };
}
export class Bridge {
  constructor({
    service,
    store,
    codex,
    dot,
    engine = "codex",
    engineEpoch = "",
    configuredThread = "",
    signal,
    permission = "read-only",
    allowApprovals = false,
    model = "",
    effort = "",
    prompt = "",
    settingsEpoch = "",
    workspace,
    runScheduled,
    prepareFile,
    verifyConfig,
  }) {
    Object.assign(this, {
      service,
      store,
      codex,
      dot,
      engineEpoch,
      configuredThread,
      signal,
      prepareFile,
      verifyConfig,
    });
    const route = store.data.route;
    this.defaultEngine = engine;
    this.allowApprovals = allowApprovals === true;
    this.engine = route?.epoch === engineEpoch ? route.engine : engine;
    if (!["dot", "codex"].includes(this.engine))
      throw Error("Invalid chat destination.");
    this.local = {
      permission: permissionName(permission),
      model: modelName(model),
      effort: effortName(effort),
      prompt: promptText(prompt),
    };
    // Do not copy the local identity prompt into the channel state. Binding
    // overrides to the local revision also invalidates them on a GUI reset.
    this.revision = revision(settingsEpoch, this.local);
    const saved = store.data.overrides;
    this.options = { ...this.local };
    if (
      saved &&
      (saved.revision === this.revision ||
        matchesLegacyRevision(saved.revision, settingsEpoch, this.local))
    ) {
      for (const [key, validate] of Object.entries(validators)) {
        const v = saved.values?.[key];
        if (v !== undefined) this.options[key] = validate(v, permission);
      }
    }
    this.receipts = Promise.resolve();
    this.busy = false;
    this.active = null;
    this.queueSize = 0;
    this.pages = new ReplyPages();
    this.scheduledControllers = new Set();
    if (workspace) {
      this.jobs = createJobs({
        privateChat: true,
        allowsPush: this.service.allowsPush,
        store,
        signal,
        workspace,
        permission: () => this.permission,
        verifyConfig: verifyConfig ?? (() => true),
        execute: (job) => this.executeJob(job, runScheduled),
      });
      this.jobs.start();
    }
  }
  async executeJob(job, runScheduled) {
    const inScope = () =>
      job.sender === this.service.owner &&
      job.identity === (this.store.data.identity ?? this.store.identity) &&
      job.permission === this.permission;
    if (this.signal?.aborted || !inScope()) return;
    const controller = new AbortController();
    this.scheduledControllers.add(controller);
    const signal = this.signal
      ? AbortSignal.any([this.signal, controller.signal])
      : controller.signal;
    try {
      let output = job.text;
      if (job.kind === "task") {
        // A fresh engine gets only the private preferences, never this chat's
        // thread, live RPC, attachment paths or scheduling tool.
        try {
          output = await runScheduled(
            { ...job, text: scheduledPrompt(job) },
            { ...this.options },
            signal,
          );
        } catch {
          output = "这次任务未能完成。";
        }
      }
      if (!output || signal.aborted) return;
      if (this.verifyConfig && !(await this.verifyConfig())) return;
      if (signal.aborted || !inScope()) return;
      assertReplyWindow(job);
      const context = this.service.identity.startsWith("weixin:")
        ? this.store.data.reply
        : undefined;
      // At most two UTF-16 units per code point, plus a truncation probe.
      const points = [...output.slice(0, 1800 * 2 + 1)];
      const text =
        points.length > 1800 ? points.slice(0, 1799).join("") + "…" : output;
      if (job.replyId && this.service.identity.startsWith("qq:"))
        await this.service.send(text, job.replyId, signal, {
          sequence: job.replySeq ?? 2,
        });
      else await this.service.send(text, context, signal, { proactive: true });
    } finally {
      this.scheduledControllers.delete(controller);
    }
  }
  get permission() {
    return this.options.permission;
  }
  async change(patch) {
    const prior = this.permission;
    const next = { ...this.options, ...patch };
    const values = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => v !== this.local[k]),
    );
    await this.store.update({ overrides: { revision: this.revision, values } });
    this.options = next;
    if (this.permission !== prior) {
      for (const controller of this.scheduledControllers) controller.abort();
      await this.jobs?.prune();
    }
  }
  summary(config = false, activity) {
    if (this.engine === "dot")
      return [
        "Codex IM: Dot 主会话",
        this.dotIssue() || activity || "已订阅，可直接发送消息。",
        ...(config
          ? ["使用 Dot 自身设置。本机模型、权限和身份提示词不转发。"]
          : []),
        "/engine codex 返回本机",
      ].join("\n");
    const { model, effort, prompt, permission } = this.options;
    const session = this.configuredThread
      ? "已固定"
      : this.store.data.thread
        ? "已连接"
        : "待新建";
    if (!config)
      return [
        "Codex IM: 本机 · " + (this.busy ? "执行中" : "就绪"),
        "对话" + session + " · " + permissions[permission],
        ...(this.interactions?.pending
          ? ["正在等你回复，发“查看请求”重看。"]
          : []),
        ...(activity ? [activity] : []),
        this.taskController ? "/stop 中断任务" : "/config 查看设置",
      ].join("\n");
    return [
      "本机 Codex · 对话" + session,
      "模型 " + (model || "默认") + " · 推理 " + (effort || "默认"),
      this.permissionSummary(),
      "私聊审批 " + (this.allowApprovals ? "已开启" : "未开启"),
      "身份提示词 " + (prompt ? "已设置" : "未设置"),
      ...(this.prepareFile
        ? ["文件发送 · 支持本机绝对路径和工作区相对路径"]
        : []),
    ].join("\n");
  }
  dotIssue() {
    if (!this.dot) return dotUnavailable;
    return dotIssues[this.dot.status?.()];
  }
  permissionSummary() {
    return `权限 ${permissions[this.permission]} · 上限 ${permissions[this.local.permission]}`;
  }
  async tools() {
    if (this.engine === "dot")
      return [
        "Dot 主会话 · 仅文字",
        this.dotIssue() || "可与 Dot 对话。工具由 Dot 主会话管理。",
        ...(this.jobs
          ? ["定时请求由 Dot 处理。发 /engine codex 后可查看本机任务。"]
          : []),
        "/engine codex 切回本机后发 /tools 查看本机工具。",
      ].join("\n");
    const capability = {
      "read-only": "命令只读，不能联网",
      "workspace-write": "命令可写工作区，不能联网",
      "danger-full-access": "命令可读写工作区外文件并联网",
    }[this.permission];
    const lines = [
      "本机 Codex · " + permissions[this.permission],
      capability,
      "问题直接回复 · 私聊审批" +
        (this.allowApprovals ? "已开启" : "未开启") +
        " · 发“查看请求”重看",
      ...(this.jobs
        ? ["im_status 状态与时间", "im_schedule 本机定时 · 发「查看任务」管理"]
        : []),
      this.prepareFile
        ? (this.jobs ? "im_send_file 需本条明确要求 · " : "") +
          "/file 文件 · /image 图片 · /video 视频"
        : "当前连接无法发送文件",
    ];
    try {
      const servers = (await this.codex.mcpTools()).filter(
        (s) => Number.isSafeInteger(s?.count) && s.count > 0,
      );
      const names = servers
        .filter(
          (s) =>
            typeof s.server === "string" &&
            /^[a-z][\w.-]{0,31}$/i.test(s.server) &&
            !/^(?:sk-|gh[pousr]_|xox.-|eyJ)|token|password|secret/i.test(
              s.server,
            ),
        )
        .slice(0, 10)
        .map((s) => s.server + " × " + s.count);
      const count = servers.reduce((sum, s) => sum + s.count, 0);
      lines.push(
        "MCP 已发现 " + servers.length + " 个服务，" + count + " 个工具",
      );
      if (names.length) lines.push(names.join(" · "));
      if (count) lines.push("实际可用范围取决于各服务的授权。");
    } catch {
      lines.push("暂时无法查询 MCP 工具。");
    }
    return lines.join("\n");
  }

  // Capture the source of this turn, not the latest message's reply token.
  guard(m, signal, controller) {
    const { service, permission } = this;
    const identity = service.identity;
    return async () => {
      signal?.throwIfAborted();
      if (this.verifyConfig && !(await this.verifyConfig()))
        throw Error("Settings changed.");
      signal?.throwIfAborted();
      const current = this.store.data.identity ?? this.store.identity;
      if (
        this.engine !== "codex" ||
        this.service !== service ||
        service.identity !== identity ||
        (current !== undefined && current !== identity) ||
        service.owner !== m.sender ||
        this.permission !== permission ||
        (controller && this.taskController !== controller)
      )
        throw Error("Turn ended.");
    };
  }
  // A desktop task can explicitly ask the paired owner for one decision.
  // Never attach to another running turn or put its response in chat history.
  async requestOwner({ kind, text }, caller) {
    const unavailable = { status: "unavailable" };
    if (
      this.busy ||
      this.engine !== "codex" ||
      this.signal?.aborted ||
      caller.aborted ||
      typeof text !== "string" ||
      !text.trim() ||
      !(kind === "question" || (kind === "confirm" && this.allowApprovals))
    )
      return unavailable;
    const message = {
      sender: this.service.owner,
      reply: this.service.identity.startsWith("weixin:")
        ? this.store.data.reply
        : undefined,
    };
    this.begin(async (controller, turn) => {
      const signal = AbortSignal.any([turn, caller]);
      const interactions = new Interactions({
        service: this.service,
        message,
        signal,
        desktop: true,
        check: this.guard(message, signal, controller),
        allowApprovals: this.allowApprovals,
      });
      this.interactions = interactions;
      try {
        const value = await interactions.request(
          kind === "question"
            ? {
                kind: "input",
                questions: [{ header: "来自桌面任务", question: text }],
              }
            : { kind: "confirm", details: text },
        );
        if (signal.aborted) return { status: "cancelled" };
        if (interactions.declined) return { status: "declined" };
        if (value === true && kind === "confirm") return { status: "approved" };
        if (kind === "question" && value?.[0])
          return { status: "answered", answer: value[0] };
        return unavailable;
      } finally {
        interactions.close();
      }
    });
    return (await this.active) ?? unavailable;
  }
  async sendExport(path, reply, signal, check, image = false, video = false) {
    if (!reply || typeof path !== "string" || !path.trim()) return fileFailed;
    let descriptor;
    try {
      await check();
      const options = video ? { video: true } : { image };
      descriptor = await this.prepareFile(path, options);
      await check();
      await this.service.sendFile(descriptor, reply, signal, options);
      return fileSent;
    } catch (error) {
      if (!image && !video) return fileFailed;
      if (error.publicMessage) return error.publicMessage;
      if (video)
        return descriptor
          ? "未确认视频送达，请先核对聊天记录。"
          : "请检查文件路径和大小。视频需为 MP4，QQ 最多 30 MB。要发送原件可用 /file。";
      return descriptor
        ? "未确认图片送达，请先核对聊天记录。"
        : "请检查文件路径和大小。预览支持 20 MiB 以内的静态 JPG、PNG，原文件可用 /file 发送。";
    }
  }
  turnTools(m, text, controller, signal, stopTyping) {
    const check = this.guard(m, signal, controller);
    const allowed = standaloneText(m) && this.prepareFile && fileRequest(text);
    return {
      fileRequest: !!allowed,
      schedule: async (args) => {
        await check();
        const current = this.interactions?.message ?? m;
        if (current.replyUntil && ["create", "update"].includes(args?.action)) {
          stopTyping?.();
          // Short QQ jobs use sequences 2..4. Do not spend those replies
          // on another prompt or additional pages of the confirmation.
          if (this.interactions) {
            if (this.interactions.sequence > 1 || this.interactions.reserved)
              return this.jobs.tool(
                { ...current, replyBudget: 0 },
                args,
                signal,
              );
            this.interactions.reserved = true;
          }
          if (stopTyping?.usedReply && m === current)
            return this.jobs.tool({ ...current, replyBudget: 2 }, args, signal);
        }
        return this.jobs.tool(current, args, signal);
      },
      imStatus: async () => {
        await check();
        const now = new Date().toLocaleString("sv-SE", { hour12: false });
        return [
          this.summary(true),
          "本机时间 " +
            now +
            " " +
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          "本轮工具 im_status、im_schedule" + (allowed ? "、im_send_file" : ""),
        ].join("\n");
      },
      sendFile: async (path, format = "file") => {
        if (!this.prepareFile) return "当前连接无法发送文件。";
        if (!allowed)
          return "本条消息未明确要求发送文件。可用 /file 文件路径。";
        if (format === "video" && !allowed.video)
          return "本条消息未明确要求发送视频。";
        if (format === "image" && !allowed.image)
          return "本条消息未明确要求发送图片预览。";
        if (!["file", "image", "video"].includes(format))
          return "文件发送格式无效。";
        return this.sendExport(
          path,
          this.interactions?.reply ?? m.reply,
          signal,
          check,
          format === "image",
          format === "video",
        );
      },
    };
  }
  async setPermission(arg) {
    const usage =
      this.permissionSummary() + "\n/permission read | write | full";
    const match =
      /^(read|read-only|write|workspace-write|full|danger-full-access)( confirm)?$/.exec(
        arg,
      );
    if (!match) return usage;
    const value = aliases[match[1]] || match[1];
    try {
      permissionName(value, this.local.permission);
    } catch {
      return "超过授权上限，请先在电脑上调整。\n" + this.permissionSummary();
    }
    if (
      value === "danger-full-access" &&
      this.permission !== value &&
      !(match[2] && Date.now() < this.confirmUntil)
    ) {
      this.confirmUntil = Date.now() + 60_000;
      return "完全权限允许执行命令、读写工作区外文件并联网，无需逐次审批。\n确认开启请在 60 秒内发送\n/permission full confirm";
    }
    this.confirmUntil = 0;
    await this.change({ permission: value });
    return "权限已改为" + permissions[value] + "。";
  }
  async selectModel(cmd, arg) {
    let models = [];
    try {
      models = await this.codex.models();
    } catch {
      // A temporarily unavailable catalog must not block a known model ID.
    }
    const current = this.options.model;
    const selected = models.find((m) =>
      current ? m.id === current : m.isDefault,
    );
    const choices = selected?.efforts?.length ? selected.efforts : EFFORTS;
    if (cmd === "/effort") {
      const usage =
        "当前推理强度 " +
        (this.options.effort || "默认") +
        "\n/effort " +
        choices.join(" | ") +
        " | default";
      if (!arg) return usage;
      const effort = arg === "default" ? this.local.effort : arg;
      if (effort && !choices.includes(effort))
        return "当前模型不支持该强度。\n" + usage;
      await this.change({ effort });
      return "推理强度已设为 " + (effort || "默认") + "。";
    }
    const usage =
      "当前模型 " +
      (current || "Codex 默认") +
      "\n/model 模型 ID · /model default 恢复默认\n\n" +
      (models.length
        ? models.map((m) => m.id).join("\n")
        : "暂时无法读取列表，可直接输入模型 ID。");
    if (!arg) return usage;
    let model;
    try {
      model = modelName(arg === "default" ? this.local.model : arg);
    } catch {
      return "模型 ID 格式无效。发送 /model 查看列表。";
    }
    const target = models.find((m) => (model ? m.id === model : m.isDefault));
    const effort = this.options.effort;
    const reset =
      effort && target?.efforts?.length && !target.efforts.includes(effort);
    await this.change({ model, ...(reset ? { effort: "" } : {}) });
    return (
      "模型已设为 " +
      (model || "Codex 默认") +
      "。" +
      (model && !target ? "\n自定义模型，实际可用性由服务商决定。" : "") +
      (reset ? "\n原推理强度不适用，已恢复默认。" : "")
    );
  }
  async command(cmd, arg) {
    if (cmd === "/engine") {
      if (!["codex", "dot", "default"].includes(arg))
        return (
          `当前 ${engineNames[this.engine]} · 默认 ${engineNames[this.defaultEngine]}` +
          "\n/engine codex | dot | default"
        );
      const engine = arg === "default" ? this.defaultEngine : arg;
      if (engine === "dot" && !this.dot) return dotUnavailable;
      await this.store.update({
        route: arg === "default" ? null : { engine, epoch: this.engineEpoch },
      });
      if (this.engine !== engine) this.pages.close();
      this.engine = engine;
      if (engine === "dot") {
        const issue = this.dotIssue();
        if (issue) return "已选 Dot，暂时无法对话。\n" + issue;
        this.dot.warm?.();
      }
      return "已切换到 " + engineNames[engine] + "。";
    }
    if (this.engine === "dot") {
      if (cmd === "/new")
        return "Dot 使用同一主会话。新建本机对话请先发 /engine codex。";
      return "当前使用 Dot。使用本机指令请先发 /engine codex。";
    }
    if (cmd === "/permission") return this.setPermission(arg);
    if (cmd === "/model" || cmd === "/effort")
      return this.selectModel(cmd, arg);
    if (cmd === "/prompt") {
      if (!arg)
        return (
          "身份提示词" +
          (this.options.prompt ? "已设置" : "未设置") +
          "\n/prompt 提示词 设置身份\n/prompt clear 清除\n/prompt default 恢复本机设置"
        );
      let prompt;
      try {
        prompt = promptText(
          arg === "clear" ? "" : arg === "default" ? this.local.prompt : arg,
        );
      } catch {
        return "提示词限 2,000 字符，不能包含控制字符。";
      }
      await this.change({ prompt });
      return (
        (prompt ? "已更新" : "已清除") +
        "身份提示词。历史消息保留。" +
        (this.configuredThread ? "" : "\n/new 开启新对话")
      );
    }
    if (cmd === "/reset" && !arg) {
      await this.change({ ...this.local, permission: this.permission });
      return "已恢复本机模型、推理强度和身份提示词。权限不变。";
    }
    if (cmd === "/new" && !arg) {
      if (this.configuredThread) return "已固定对话。请先在电脑上解除固定。";
      const id = this.store.data.thread;
      await this.store.update({ thread: null, toolThread: null });
      this.pages.close();
      if (id) await this.codex.forget?.(id);
      return "下一条消息将开启新对话。设置不变。";
    }
    return "未识别的指令。发送 /help 查看用法。";
  }
  accept(m) {
    // Ignore foreign senders before disk, reply or Codex.
    if (
      this.signal?.aborted ||
      m.group ||
      m.sender !== this.service.owner ||
      !m.id ||
      typeof m.text !== "string" ||
      (!m.text.trim() && !m.loadAttachments && !m.notice) ||
      this.queueSize >= 32
    )
      return Promise.resolve();
    this.queueSize++;
    // Bind the message to the question or running turn seen on arrival.
    const pending = this.interactions?.pending;
    const steer = this.interactions?.steer;
    const op = this.receipts.then(() => this.record(m, pending, steer));
    this.receipts = op
      .catch(() => {})
      .finally(() => {
        this.queueSize--;
      });
    return this.receipts.then(() => op);
  }
  async record(m, pending, steer) {
    if (this.signal?.aborted || (this.store.data.seen || []).includes(m.id))
      return;
    await this.store.update((s) => {
      const seen = [...(s.seen || []).slice(-511), m.id];
      if (!m.reply) return { seen };
      if (!this.service.identity?.startsWith("weixin:"))
        return { seen, reply: m.reply };
      // Keep the newest time and token together, including out-of-order polls.
      const now = Date.now();
      const at = Number.isSafeInteger(m.receivedAt)
        ? Math.min(m.receivedAt, now)
        : now;
      if (s.lastInboundAt <= now && at < s.lastInboundAt) return { seen };
      return { seen, reply: m.reply, lastInboundAt: at };
    });
    if (this.verifyConfig && !(await this.verifyConfig())) {
      this.interactions?.close();
      return this.reply("设置已更改。请在电脑上重新启动接收。", m.reply);
    }
    if (m.notice) {
      this.confirmUntil = 0;
      return this.reply(m.notice, m.reply);
    }
    let text = m.text.trim();
    if (Array.from(text).length > 6000)
      return this.reply("消息限 6,000 字符，请分开发送。", m.reply);
    const [cmd] = text.split(/\s+/, 1);
    const arg = text.slice(cmd.length).trim();
    if (cmd !== "/permission") this.confirmUntil = 0;
    const localJob =
      this.engine === "codex" &&
      this.jobs?.matches(m, text, { readOnly: !!pending });
    const response = interactionReply(text, pending);
    if (
      response &&
      (this.engine === "codex" || response.kind === "approve") &&
      !(response.kind === "answer" && localJob)
    ) {
      if (!standaloneText(m))
        return this.reply(
          "请在原私聊单独发送文字，不要转发或附带引用、附件、语音。",
          m.reply,
        );
      const interactions = this.interactions;
      if (!pending)
        return this.reply("当前没有待回答或待审批的请求。", m.reply);
      if (pending !== interactions?.pending)
        return this.reply("此请求已失效。发“查看请求”核对。", m.reply);
      const hint = await interactions.respond(m, response).catch(() => {
        interactions.close();
        return "请求已失效。";
      });
      if (hint) return this.reply(hint, m.reply, 1, response.kind === "show");
      if (interactions.desktop)
        return this.reply(
          response.kind === "decline"
            ? pending.question
              ? "已跳过问题。"
              : "已拒绝本次操作。"
            : response.kind === "approve"
              ? "已收到本次确认，不更改系统权限。"
              : "已收到回答。",
          m.reply,
        );
      return;
    }
    if (this.collecting && !localJob && this.collecting.add(m)) return;
    if (m.loadAttachments) {
      this.confirmUntil = 0;
      if (this.engine === "dot" || cmd === "/dot")
        return this.reply(
          "Dot 只接收文字。请发 /engine codex 后重发附件。",
          m.reply,
        );
      if (text.startsWith("/"))
        return this.reply("请将指令和附件分开发送。", m.reply);
    }
    if (text === "/status") {
      const activity = dotActivity[await this.dot?.activity?.()];
      const push = await this.service.pushStatus?.(
        undefined,
        this.signal,
        this.store.data.lastInboundAt,
      );
      if (!this.verifyConfig || (await this.verifyConfig()))
        return this.reply(
          [this.summary(false, activity), push].filter(Boolean).join("\n"),
          m.reply,
        );
      return;
    }
    if (text === "/config") return this.reply(this.summary(true), m.reply);
    if (text === "/tools") {
      const tools = await this.tools();
      if (!this.verifyConfig || (await this.verifyConfig()))
        return this.reply(tools, m.reply);
      return;
    }
    if (text === "/help") return this.reply(help, m.reply);
    if (text === "/stop") {
      if (this.engine === "dot")
        return this.reply("请在 Dot 主会话中停止任务。", m.reply);
      if (!this.taskController)
        return this.reply("当前没有可中断的任务。", m.reply);
      this.taskController.abort();
      return this.reply("已请求中断。已执行的操作不会撤销。", m.reply);
    }
    // A one-off /dot request is independent of the current local turn.
    if (cmd === "/dot" || (this.engine === "dot" && !text.startsWith("/"))) {
      const body = cmd === "/dot" ? arg : text;
      if (!body) return this.reply("/dot 消息\n仅这条发给 Dot。", m.reply);
      const issue = this.dotIssue();
      if (issue) return this.reply(issue, m.reply);
      if (Array.from(body).length > 2000)
        return this.reply("Dot 消息限 2,000 字符，请分开发送。", m.reply);
      try {
        await this.dot.send(withQuote(body, m.quote, 2000), m.reply);
      } catch (e) {
        // A late reply may still need QQ's first reply sequence for this ID.
        if (e?.code === "DOT_RELAY_UNCONFIRMED") return;
        return this.reply(
          this.dotIssue() || "未确认 Dot 收到消息。请检查订阅，避免重复发送。",
          m.reply,
        );
      }
      return;
    }
    if (localJob) {
      const receipt = await this.jobs.command(m, text);
      if (receipt) await this.reply(receipt, m.reply);
      return;
    }
    if (pending && pending !== this.interactions?.pending)
      return this.reply("原请求已结束，这条消息未提交。", m.reply);
    if (steer && !pending && !text.startsWith("/") && standaloneText(m)) {
      try {
        if (this.interactions?.steer === steer && (await steer(m, text)))
          return;
        return this.reply("这条补充未发出，请核对当前任务。", m.reply);
      } catch {
        return this.reply("未确认本轮收到补充，请先核对任务结果。", m.reply);
      }
    }
    if (this.busy) {
      const waiting = this.interactions?.pending;
      return this.reply(
        waiting
          ? waiting.question
            ? "直接回序号或文字，或发“跳过”。发“查看请求”重看。"
            : "请核对操作，复制并发送“同意”开头的整行，或回“拒绝”。发“查看请求”重看。"
          : this.taskController
            ? "已有任务在执行，请稍候或发 /stop 中断。"
            : "已有任务在执行，请稍候。",
        m.reply,
      );
    }
    if (
      (cmd === "/file" || cmd === "/image" || cmd === "/video") &&
      this.engine === "codex"
    ) {
      if (!this.prepareFile)
        return this.reply("当前连接无法发送文件。", m.reply);
      if (m.forwarded || m.quote !== undefined || m.transcript)
        return this.reply("请单独发送文件指令和路径。", m.reply);
      if (!arg)
        return this.reply(
          cmd === "/image"
            ? "/image 文件路径\n例如 /image 图表.png"
            : cmd === "/video"
              ? "/video 文件路径\n例如 /video 片段.mp4"
              : "/file 绝对路径或工作区相对路径\n例如 /file 周报.pdf",
          m.reply,
        );
      this.begin(async (controller, signal) => {
        const result = await this.sendExport(
          arg,
          m.reply,
          signal,
          this.guard(m, signal, controller),
          cmd === "/image",
          cmd === "/video",
        );
        if (!signal.aborted && result !== fileSent)
          await this.reply(result, m.reply);
      });
      return;
    }
    if (text === "/more" && this.engine === "codex")
      return this.reply(this.pages.more("dm"), m.reply);
    if (text.startsWith("/")) {
      const response = await this.command(cmd, arg);
      return this.reply(
        response.length <= 1800 ? response : this.pages.start("dm", response),
        m.reply,
      );
    }

    this.pages.close();
    this.begin(async (controller, signal) => {
      let output, attachments;
      if (!text && m.loadAttachments && this.service.collectMedia) {
        this.collecting = this.service.collectMedia(m, signal);
        if (this.collecting) {
          m = await this.collecting.ready;
          this.collecting = undefined;
          text = m.text.trim();
          if (signal.aborted) return;
        }
      }
      // Reserve all four C2C replies for a confirmation and three results.
      const stopTyping =
        m.replyUntil && mentionsInterval(text)
          ? undefined
          : this.service.typing?.start(m.reply, signal, this.codex.turnMs);
      try {
        if (m.loadAttachments) {
          attachments = await m.loadAttachments(signal);
          signal.throwIfAborted();
          if (this.verifyConfig && !(await this.verifyConfig()))
            return this.reply(
              "设置已更改，附件未提交。请重新启动接收。",
              m.reply,
            );
        }
        const tools = this.jobs
          ? this.turnTools(m, text, controller, signal, stopTyping)
          : {};
        if (m.loadAttachments || m.quote !== undefined)
          tools.referenceOnly = true;
        if (standaloneText(m)) {
          const interactions = new Interactions({
            service: this.service,
            message: m,
            signal,
            check: this.guard(m, signal, controller),
            allowApprovals: this.allowApprovals,
            stopTyping,
          });
          this.interactions = interactions;
          tools.interact = (request, cancel) =>
            interactions.request(request, cancel);
          tools.onSteer = (send) => interactions.setSteer(send);
          tools.allowApprovals = this.allowApprovals;
        }
        output = await this.codex.run(
          this.configuredThread || this.store.data.thread,
          withQuote(text, m.quote),
          (id, registered) =>
            this.store.update({
              thread: id,
              ...(this.jobs
                ? {
                    toolThread: registered ? id : null,
                    toolSchema: imToolSchema,
                  }
                : {}),
            }),
          signal,
          { ...this.options, ...tools },
          attachments?.files,
        );
      } catch (error) {
        output =
          m.loadAttachments && !attachments
            ? error?.publicMessage || "无法读取附件，请检查格式和大小后重发。"
            : providerIssues[error?.code] ||
              "任务未完成。请用 /config 核对模型和权限，并检查本机 Codex 的服务商和登录状态。";
      } finally {
        stopTyping?.();
        this.interactions?.close();
        this.taskController = null;
        if (attachments) {
          try {
            await attachments.cleanup();
          } catch {
            console.error("Temporary attachment cleanup failed.");
          }
        }
      }
      if (
        !signal.aborted &&
        m.sender === this.service.owner &&
        (this.store.data.identity ?? this.service.identity) ===
          this.service.identity &&
        (!this.verifyConfig || (await this.verifyConfig()))
      ) {
        await this.reply(
          this.pages.start("dm", output, this.interactions?.remaining),
          this.interactions?.reply ?? m.reply,
          this.interactions?.sequence ?? 1,
        );
      }
    });
  }
  begin(task) {
    const controller = new AbortController();
    const signal = this.signal
      ? AbortSignal.any([controller.signal, this.signal])
      : controller.signal;
    this.taskController = controller;
    this.busy = true;
    this.active = Promise.resolve()
      .then(() => {
        if (!signal.aborted) return task(controller, signal);
      })
      .catch(() =>
        console.error("Delivery or execution not confirmed; not replayed."),
      )
      .finally(() => {
        this.taskController = null;
        this.interactions = undefined;
        this.collecting = undefined;
        this.busy = false;
        this.active = null;
      });
  }
  async reply(text, context, sequence = 1, literal = false) {
    const parts = Array.isArray(text) ? text : [text];
    for (const [index, part] of parts.entries()) {
      if (this.signal?.aborted) return;
      if (index && this.verifyConfig && !(await this.verifyConfig())) return;
      try {
        await this.service.send(part, context, this.signal, {
          sequence: index + sequence,
          ...(literal && { literal: true }),
        });
      } catch {
        this.pages.keepUnsent("dm", parts.slice(index + 1));
        console.error("Message delivery was not confirmed; not retried.");
        return;
      }
    }
  }
}
