import { createHash } from "node:crypto";
import { readState, save, stateFile } from "./config.mjs";
import { truncate } from "./net.mjs";
import {
  permissionName,
  modelName,
  effortName,
  promptText,
  EFFORTS,
} from "./permissions.mjs";

const dotUnavailable =
  "此私聊尚未授权 Dot。请在本机 Dot 设置中连接并授权，或用 /engine codex 返回。消息未转发。";
const help = [
  "文字发送给当前对话对象。下列指令只影响本人私聊。",
  "/engine codex | dot | default 切换对话对象",
  "/dot 消息 单次发给 Dot 主会话",
  "/new 新建未固定的 Codex 对话 · /stop 停止本机任务",
  "/status 运行状态 · /config 当前配置",
  "/model [模型 ID] · /effort [推理强度]",
  "/permission [read | write | full] 不超过本机上限",
  "/prompt 身份提示词 · /prompt clear 清除 · /prompt default 恢复",
  "/reset 恢复本机模型、强度和身份提示词，保留当前权限",
  "/file 相对路径（Codex 模式，需开启本机文件导出）",
  "省略参数可查看选项，/model default 和 /effort default 恢复本机设置。",
].join("\n");

const aliases = {
  read: "read-only",
  write: "workspace-write",
  full: "danger-full-access",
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
  summary() {
    const { model, effort, prompt, permission } = this.options;
    if (this.engine === "dot")
      return [
        "Codex IM · Dot" +
          (this.dot?.status?.() === "subscribed"
            ? " · 已订阅"
            : this.dot
              ? " · 等待连接或订阅"
              : " · 未授权"),
        "使用 Dot 自身设置。本机模型、权限和身份提示词不转发。",
        "回复可能延迟，/engine codex 返回原 Codex 对话。",
      ].join("\n");
    return [
      "Codex IM: " + (this.busy ? "执行中 (working)" : "就绪"),
      "对话对象 Codex" + (this.dot ? " · 可用 /dot 临时提问" : ""),
      "模型 " + (model || "Codex 默认") + " · 推理 " + (effort || "默认"),
      "权限 " + permission + "（上限 " + this.local.permission + "）",
      "身份提示词" + (prompt ? "已设置" : "未设置"),
      "文件导出" + (this.prepareFile ? "已开启" : "已关闭"),
      "对话" +
        (this.configuredThread
          ? "已固定"
          : this.store.data.thread
            ? "已连接"
            : "待新建"),
    ].join("\n");
  }
  async setPermission(arg) {
    const usage =
      "权限 " +
      this.permission +
      "，本机上限 " +
      this.local.permission +
      "。可选 /permission read、write 或 full。";
    const match =
      /^(read|read-only|write|workspace-write|full|danger-full-access)( confirm)?$/.exec(
        arg,
      );
    if (!match) return usage;
    const value = aliases[match[1]] || match[1];
    try {
      permissionName(value, this.local.permission);
    } catch {
      return "超过本机授权上限，请先在电脑上调整权限。\n" + usage;
    }
    if (
      value === "danger-full-access" &&
      this.permission !== value &&
      !(match[2] && Date.now() < this.confirmUntil)
    ) {
      this.confirmUntil = Date.now() + 60_000;
      return "完全权限允许在电脑上运行命令、读写工作区外文件并联网，无需逐次审批。确认请在 60 秒内发送 /permission full confirm。";
    }
    this.confirmUntil = 0;
    await this.change({ permission: value });
    return "当前权限 " + value + "，下一次任务生效。";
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
        "。可选 /effort " +
        choices.join(" | ") +
        " | default";
      if (!arg) return usage;
      const effort = arg === "default" ? this.local.effort : arg;
      if (effort && !choices.includes(effort))
        return "该模型不支持此强度。\n" + usage;
      await this.change({ effort });
      return "推理强度 " + (effort || "默认") + "。";
    }
    const usage =
      "当前模型 " +
      (current || "Codex 默认") +
      "。发送 /model 模型ID 或 /model default。\n" +
      (models.length
        ? models.map((m) => m.id).join("\n")
        : "暂时无法读取模型列表，可直接指定模型 ID。");
    if (!arg) return usage;
    let model;
    try {
      model = modelName(arg === "default" ? this.local.model : arg);
    } catch {
      return "模型 ID 格式无效。\n" + usage;
    }
    const target = models.find((m) => (model ? m.id === model : m.isDefault));
    if (models.length && !target && arg !== "default")
      return "当前模型列表中没有该 ID。\n" + usage;
    const effort = this.options.effort;
    const reset =
      effort && target?.efforts.length && !target.efforts.includes(effort);
    await this.change({ model, ...(reset ? { effort: "" } : {}) });
    return (
      "模型 " +
      (model || "Codex 默认") +
      "。" +
      (reset ? "原推理强度不适用，已恢复模型默认值。" : "")
    );
  }
  async command(cmd, arg) {
    if (cmd === "/engine") {
      if (!["codex", "dot", "default"].includes(arg))
        return this.summary() + "\n/engine codex | dot | default";
      const engine = arg === "default" ? this.defaultEngine : arg;
      if (engine === "dot" && !this.dot) return dotUnavailable;
      await this.store.update({
        route: arg === "default" ? null : { engine, epoch: this.engineEpoch },
      });
      this.engine = engine;
      return this.summary();
    }
    if (this.engine === "dot") {
      if (cmd === "/new")
        return "当前连接到同一个 Dot 主会话。请在 Dot 内管理上下文。";
      return "当前使用 Dot，Codex 指令请先发送 /engine codex。";
    }
    if (cmd === "/permission") return this.setPermission(arg);
    if (cmd === "/model" || cmd === "/effort")
      return this.selectModel(cmd, arg);
    if (cmd === "/prompt") {
      if (!arg)
        return (
          "身份提示词" +
          (this.options.prompt ? "已设置" : "未设置") +
          "。发送 /prompt 提示词 设置，/prompt clear 清除，/prompt default 恢复本机设置。"
        );
      let prompt;
      try {
        prompt = promptText(
          arg === "clear" ? "" : arg === "default" ? this.local.prompt : arg,
        );
      } catch {
        return "提示词最多 2,000 个字符，请去掉控制字符。";
      }
      await this.change({ prompt });
      return (
        (prompt ? "已更新" : "已清除") +
        "身份提示词。下次任务生效，历史内容仍保留。" +
        (this.configuredThread ? "" : "如需独立的上下文，请发送 /new。")
      );
    }
    if (cmd === "/reset" && !arg) {
      await this.change({ ...this.local, permission: this.permission });
      return (
        "已恢复本机模型、推理强度和身份提示词，权限不变。\n" + this.summary()
      );
    }
    if (cmd === "/new" && !arg) {
      if (this.configuredThread)
        return "本机已固定对话，请在电脑上解除固定后再试。";
      const id = this.store.data.thread;
      await this.store.update({ thread: null });
      if (id) await this.codex.forget?.(id);
      return "下一条消息将开启新对话。模型、权限和身份提示词保持不变。";
    }
    return "未识别的指令，请发 /help 查看用法。";
  }
  accept(m) {
    // Ignore foreign senders before disk, reply or Codex.
    if (
      this.signal?.aborted ||
      m.group ||
      m.sender !== this.service.owner ||
      !m.id ||
      typeof m.text !== "string" ||
      !m.text.trim() ||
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
      return this.reply("本机设置已更改，请重启监听后继续。", m.reply);
    const text = m.text.trim();
    if (Array.from(text).length > 6000)
      return this.reply("消息太长，请缩短到 6,000 个字符以内。", m.reply);
    const [cmd] = text.split(/\s+/, 1);
    const arg = text.slice(cmd.length).trim();
    if (cmd !== "/permission") this.confirmUntil = 0;
    if (text === "/status" || text === "/config")
      return this.reply(this.summary(), m.reply);
    if (text === "/help") return this.reply(help, m.reply);
    if (text === "/stop") {
      if (this.engine === "dot")
        return this.reply("请在 Dot 主会话中管理已提交的任务。", m.reply);
      if (!this.taskController)
        return this.reply("当前没有执行中的 Codex 任务。", m.reply);
      this.taskController.abort();
      return this.reply("已请求中断任务。已执行的操作不会撤销。", m.reply);
    }
    // A one-off /dot request is independent of the current local turn.
    if (cmd === "/dot" || (this.engine === "dot" && !text.startsWith("/"))) {
      if (!this.dot) return this.reply(dotUnavailable, m.reply);
      const body = cmd === "/dot" ? arg : text;
      if (!body) return this.reply("用法 /dot 消息。仅本条发给 Dot。", m.reply);
      if (Array.from(body).length > 2000)
        return this.reply("请将 Dot 消息缩短到 2,000 个字符以内。", m.reply);
      try {
        await this.dot.send(body, m.reply);
      } catch (e) {
        // A late reply may still need QQ's first reply sequence for this ID.
        if (e?.code === "DOT_RELAY_UNCONFIRMED") return;
        return this.reply(
          "Dot 提交未确认。请检查隧道、订阅和频道授权。发送 /engine codex 可返回本机对话。",
          m.reply,
        );
      }
      return;
    }
    if (this.busy)
      return this.reply("已有任务在执行，请等待完成或发送 /stop。", m.reply);
    if (cmd === "/file" && this.engine === "codex") {
      if (!arg || !this.prepareFile)
        return this.reply(
          "请先在本机启用文件导出，然后发送 /file 相对路径。",
          m.reply,
        );
      this.begin(async () => {
        try {
          const descriptor = await this.prepareFile(arg);
          this.signal?.throwIfAborted();
          await this.service.sendFile(descriptor, m.reply, this.signal);
        } catch {
          if (!this.signal?.aborted)
            await this.reply(
              "未确认文件送达，请检查导出目录、文件大小和消息权限后再试。",
              m.reply,
            );
        }
      });
      return;
    }
    if (text.startsWith("/"))
      return this.reply(truncate(await this.command(cmd, arg)), m.reply);

    const controller = new AbortController();
    this.taskController = controller;
    const signal = this.signal
      ? AbortSignal.any([controller.signal, this.signal])
      : controller.signal;
    this.begin(async () => {
      let output;
      try {
        output = await this.codex.run(
          this.configuredThread || this.store.data.thread,
          text,
          (id) => this.store.update({ thread: id }),
          signal,
          this.options,
        );
      } catch {
        output =
          "任务未正常结束。请先检查本机 Codex 对话、模型和权限。可发 /config 查看设置，或用 /new 开启新对话。";
      } finally {
        this.taskController = null;
      }
      if (!signal.aborted) await this.reply(truncate(output), m.reply);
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
    try {
      if (!this.signal?.aborted)
        await this.service.send(text, context, this.signal);
    } catch {
      console.error("Message delivery was not confirmed; not retried.");
    }
  }
}
