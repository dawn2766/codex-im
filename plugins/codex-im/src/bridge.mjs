import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readState, save, stateFile } from "./config.mjs";
import { ReplyPages } from "./replies.mjs";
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
  error: "Dot 已离线。请在电脑上检查隧道连接。",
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
  "/engine dot 切换到 Dot",
  "/engine codex 返回本机 Codex",
  "/engine default 恢复默认",
  "/dot 消息 仅这条发给 Dot",
  "",
  "本机 Codex",
  "/new 新建对话（未固定时）",
  "/stop 中断任务",
  "/more 继续阅读长回复",
  "/file 相对路径 获取已授权的文件",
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
    data = { ...data, conversationEpoch, thread: null };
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
    model = "",
    effort = "",
    prompt = "",
    settingsEpoch = "",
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
  }
  get permission() {
    return this.options.permission;
  }
  async change(patch) {
    const next = { ...this.options, ...patch };
    const values = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => v !== this.local[k]),
    );
    await this.store.update({ overrides: { revision: this.revision, values } });
    this.options = next;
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
        ...(activity ? [activity] : []),
        this.taskController ? "/stop 中断任务" : "/config 查看设置",
      ].join("\n");
    return [
      "本机 Codex · 对话" + session,
      "模型 " + (model || "默认") + " · 推理 " + (effort || "默认"),
      this.permissionSummary(),
      "身份提示词 " + (prompt ? "已设置" : "未设置"),
      "文件导出 " + (this.prepareFile ? "已开启" : "已关闭"),
    ].join("\n");
  }
  dotIssue() {
    if (!this.dot) return dotUnavailable;
    return dotIssues[this.dot.status?.()];
  }
  permissionSummary() {
    return `权限 ${permissions[this.permission]} · 上限 ${permissions[this.local.permission]}`;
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
    if (models.length && !target && arg !== "default")
      return "没有找到该模型。发送 /model 查看列表。";
    const effort = this.options.effort;
    const reset =
      effort && target?.efforts.length && !target.efforts.includes(effort);
    await this.change({ model, ...(reset ? { effort: "" } : {}) });
    return (
      "模型已设为 " +
      (model || "Codex 默认") +
      "。" +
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
      await this.store.update({ thread: null });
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
      (!m.text.trim() && !m.loadAttachments) ||
      this.queueSize >= 32
    )
      return Promise.resolve();
    this.queueSize++;
    const op = this.receipts.then(() => this.record(m));
    this.receipts = op
      .catch(() => {})
      .finally(() => {
        this.queueSize--;
      });
    return this.receipts.then(() => op);
  }
  async record(m) {
    if (this.signal?.aborted || (this.store.data.seen || []).includes(m.id))
      return;
    await this.store.update((s) => ({
      seen: [...(s.seen || []).slice(-511), m.id],
      ...(m.reply ? { reply: m.reply } : {}),
    }));
    if (this.verifyConfig && !(await this.verifyConfig()))
      return this.reply("设置已更改。请在电脑上重新启动接收。", m.reply);
    const text = m.text.trim();
    if (Array.from(text).length > 6000)
      return this.reply("消息限 6,000 字符，请分开发送。", m.reply);
    const [cmd] = text.split(/\s+/, 1);
    const arg = text.slice(cmd.length).trim();
    if (cmd !== "/permission") this.confirmUntil = 0;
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
      return this.reply(this.summary(false, activity), m.reply);
    }
    if (text === "/config") return this.reply(this.summary(true), m.reply);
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
        await this.dot.send(body, m.reply);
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
    if (this.busy)
      return this.reply(
        this.taskController
          ? "已有任务在执行，请稍候或发 /stop 中断。"
          : "已有任务在执行，请稍候。",
        m.reply,
      );
    if (cmd === "/file" && this.engine === "codex") {
      if (!this.prepareFile)
        return this.reply("请先在电脑上开启文件导出。", m.reply);
      if (!arg)
        return this.reply("/file 相对路径\n例如 /file 周报.pdf", m.reply);
      this.begin(async () => {
        try {
          const descriptor = await this.prepareFile(arg);
          this.signal?.throwIfAborted();
          await this.service.sendFile(descriptor, m.reply, this.signal);
        } catch {
          if (!this.signal?.aborted)
            await this.reply(
              "未确认文件送达。请先核对收件记录、导出目录和文件大小。",
              m.reply,
            );
        }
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

    const controller = new AbortController();
    this.pages.close();
    this.taskController = controller;
    const signal = this.signal
      ? AbortSignal.any([controller.signal, this.signal])
      : controller.signal;
    this.begin(async () => {
      let output, attachments;
      const stopTyping = this.service.typing?.start(
        m.reply,
        signal,
        this.codex.turnMs,
      );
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
        output = await this.codex.run(
          this.configuredThread || this.store.data.thread,
          text,
          (id) => this.store.update({ thread: id }),
          signal,
          this.options,
          attachments?.files,
        );
      } catch (error) {
        output =
          m.loadAttachments && !attachments
            ? error?.publicMessage || "无法读取附件，请检查格式和大小后重发。"
            : "任务未完成。发送 /config 检查模型和权限。";
      } finally {
        stopTyping?.();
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
        (!this.verifyConfig || (await this.verifyConfig()))
      )
        await this.reply(this.pages.start("dm", output), m.reply);
    });
  }
  begin(task) {
    this.busy = true;
    this.active = Promise.resolve()
      .then(() => {
        this.signal?.throwIfAborted();
        return task();
      })
      .catch(() =>
        console.error("Delivery or execution not confirmed; not replayed."),
      )
      .finally(() => {
        this.busy = false;
        this.active = null;
      });
  }
  async reply(text, context) {
    const parts = Array.isArray(text) ? text : [text];
    for (const [index, part] of parts.entries()) {
      if (this.signal?.aborted) return;
      if (index && this.verifyConfig && !(await this.verifyConfig())) return;
      try {
        await this.service.send(part, context, this.signal, {
          sequence: index + 1,
        });
      } catch {
        this.pages.keepUnsent("dm", parts.slice(index + 1));
        console.error("Message delivery was not confirmed; not retried.");
        return;
      }
    }
  }
}
