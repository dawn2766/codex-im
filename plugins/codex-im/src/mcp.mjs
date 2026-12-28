import { version } from "./version.mjs";
import { createInterface } from "node:readline";
import { boundedText, channelName } from "./config.mjs";
import { FileSelectionError } from "./files.mjs";
import { notify, notifyFile, notifyGroup, status } from "./services.mjs";
import { openSettings } from "./runtime.mjs";
import { ApiError } from "./net.mjs";
const channel = { enum: ["qq", "weixin"], type: "string" };
const outbound = {
  readOnlyHint: false,
  idempotentHint: false,
  openWorldHint: true,
};
const specs = [
  {
    name: "status",
    description:
      "Read local messaging readiness, permissions and file export availability, without sending or exposing credentials.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "notify",
    description:
      "Send one explicitly requested message to the bound owner's DM. For 完成任务后微信通知我, call this once after verification with channel weixin and a short outcome. No arbitrary recipients.",
    inputSchema: {
      type: "object",
      properties: {
        channel,
        text: { type: "string", minLength: 1, maxLength: 1800 },
      },
      required: ["channel", "text"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "notify_file",
    description:
      "Send exactly one native file attachment to the locally bound owner DM, only when the user explicitly authorizes that file and channel. The local export directory must be enabled; no URLs, arbitrary recipients, or folders.",
    inputSchema: {
      type: "object",
      properties: {
        channel,
        path: {
          type: "string",
          minLength: 1,
          maxLength: 4096,
          description:
            "Absolute or export-root-relative path of the precise authorized file.",
        },
      },
      required: ["channel", "path"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "notify_group",
    description:
      "Send one explicitly requested text to a locally enabled QQ group alias from status. Only mention a single explicitly requested, authorized member OpenID. Never post private data or files.",
    inputSchema: {
      type: "object",
      properties: {
        alias: { type: "string", minLength: 1, maxLength: 32 },
        text: { type: "string", minLength: 1, maxLength: 1800 },
        member: { type: "string", minLength: 1, maxLength: 64 },
      },
      required: ["alias", "text"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "open_settings",
    description:
      "打开 Codex IM 设置。Open local graphical settings for WeChat/QQ pairing, model, reasoning effort, permissions, identity, groups and listeners. First launch may install locked npm dependencies. Never return a secret or sign-in URL.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { ...outbound, destructiveHint: false },
  },
];
function errorMessage(e, name) {
  if (name === "open_settings")
    return "无法打开本机配置。请检查 Node.js 22.16+、npm 与浏览器，或安装 GitHub Release 中的 Windows 控制台。";
  if (e instanceof FileSelectionError) return e.message;
  if (e instanceof ApiError) {
    switch (Number(e.code)) {
      case 40034105:
        return "QQ 拒绝群通知。请群主或管理员在机器人资料卡开启「机器人主动在群聊内发言」。";
      case 40034035:
      case 40034102:
      case 40054013:
        return "用户尚未开启 QQ 主动消息或已拒收，请勿重复发送。";
      case -14:
        return "微信登录已过期。请在 Codex IM 设置中重新绑定。";
    }
    return (
      e.message +
      ". Check platform permissions and quotas. Do not retry automatically."
    );
  }
  return "Could not confirm delivery or readiness. Check local pairing, authorized destinations and platform permissions. Do not resend automatically.";
}
export async function handle(
  m,
  api = { notify, notifyFile, notifyGroup, status, openSettings },
) {
  if (m?.id == null) return;
  const ok = (result) => ({ jsonrpc: "2.0", id: m.id, result }),
    err = (code, message) => ({
      jsonrpc: "2.0",
      id: m.id,
      error: { code, message },
    });
  if (m.method === "initialize") {
    const v = m.params?.protocolVersion;
    return ok({
      protocolVersion: [
        "2024-11-05",
        "2025-03-26",
        "2025-06-18",
        "2025-11-25",
      ].includes(v)
        ? v
        : "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "codex-im", version },
    });
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: specs });
  if (m.method !== "tools/call") return err(-32601, "Unknown method");
  const { name, arguments: a = {} } = m.params || {};
  if (!a || typeof a !== "object" || Array.isArray(a))
    return err(-32602, "Invalid arguments");
  const def = specs.find((s) => s.name === name);
  if (!def || def.inputSchema.required?.some((k) => !Object.hasOwn(a, k)))
    return err(-32602, "Invalid tool or arguments");
  for (const [key, value] of Object.entries(a)) {
    if (
      !Object.hasOwn(def.inputSchema.properties, key) ||
      typeof value !== "string" ||
      !value.trim()
    )
      return err(-32602, "Invalid tool or arguments");
    const field = def.inputSchema.properties[key];
    if (
      (field.maxLength &&
        (value.length > field.maxLength * 2 ||
          Array.from(value).length > field.maxLength)) ||
      (field.enum && !field.enum.includes(value))
    )
      return err(-32602, "Invalid tool or arguments");
  }
  try {
    const call = {
      status: async () => JSON.stringify(await api.status()),
      open_settings: () => api.openSettings(),
      notify: () => api.notify(channelName(a.channel), boundedText(a.text)),
      notify_group: () =>
        api.notifyGroup(a.alias, boundedText(a.text), a.member),
      notify_file: () => api.notifyFile(channelName(a.channel), a.path),
    };
    const text = await call[name]();
    return ok({ content: [{ type: "text", text }] });
  } catch (e) {
    return ok({
      isError: true,
      content: [
        {
          type: "text",
          text: errorMessage(e, name),
        },
      ],
    });
  }
}
export async function serve(input = process.stdin, output = process.stdout) {
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    let r;
    try {
      r = await handle(JSON.parse(line));
    } catch {
      r = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      };
    }
    if (r) output.write(JSON.stringify(r) + "\n");
  }
}
