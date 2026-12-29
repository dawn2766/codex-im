import { version } from "./version.mjs";
import { createInterface } from "node:readline";
import { boundedText, channelName } from "./config.mjs";
import { GroupAddressError, openId } from "./qq-groups.mjs";
import { FileSelectionError } from "./files.mjs";
import { notify, notifyFile, notifyGroup, status } from "./services.mjs";
import { openSettings } from "./runtime.mjs";
import { ApiError, deliveryHint } from "./net.mjs";
import { askOwner } from "./owner-request.mjs";
const channel = {
  type: "string",
  enum: ["qq", "weixin"],
  default: "qq",
  description:
    "Owner's DM. Omit for QQ. Use weixin for an explicit WeChat request. QQ requires proactive messaging permission. WeChat has a 24-hour reply window. Never switch channels on failure.",
};
const text = { type: "string", minLength: 1, maxLength: 1800 };
const noArgs = { type: "object", properties: {}, additionalProperties: false };
const outbound = {
  readOnlyHint: false,
  idempotentHint: false,
  openWorldHint: true,
};
const specs = [
  {
    name: "status",
    description:
      "Read pairing, Dot grants and notification channels, QQ group aliases, permissions, file limits and whether DM or QQ group identity prompts are configured. Does not verify live subscriptions or delivery.",
    inputSchema: noArgs,
    annotations: { readOnlyHint: true },
  },
  {
    name: "notify",
    description:
      "Send one requested update to the owner's DM. For “完成后通知我”, verify the result first, then send a short summary. Defaults to QQ. Never retry an uncertain send.",
    inputSchema: {
      type: "object",
      properties: { channel, text },
      required: ["text"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "notify_file",
    description:
      "Send one explicitly requested local file (up to 200 MiB) to the owner's DM. Defaults to QQ. No URLs, folders or automatic retries.",
    inputSchema: {
      type: "object",
      properties: {
        channel,
        format: {
          type: "string",
          enum: ["file", "image", "video"],
          description:
            "Default file preserves the original. For an explicit preview request, use image for a static JPG or PNG up to 20 MiB, or video for MP4 (up to 30 MB on QQ). The 200 MiB file limit applies to all formats.",
        },
        path: {
          type: "string",
          minLength: 1,
          maxLength: 4096,
          description:
            "Absolute local path or workspace-relative path of the requested file. Without a workspace use an absolute path.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "notify_group",
    description:
      "Post one requested public QQ group message. Specify exactly one saved alias or explicit groupOpenid. Never guess a destination, send private data or files, or retry an uncertain post.",
    inputSchema: {
      type: "object",
      properties: {
        alias: {
          type: "string",
          minLength: 1,
          maxLength: 32,
          description: "Exact alias from status.qqNotificationGroups.",
        },
        groupOpenid: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description:
            "Group OpenID for this bot, not a QQ group number. No saved alias required.",
        },
        text,
        member: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description:
            "Only for an explicit @mention. One member OpenID in this group.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "ask_owner",
    description:
      "Only when the user asks to consult them via IM, ask one non-sensitive question or confirm one fully described business decision. Requires an idle, running local Codex DM. Confirm also needs allowApprovals. Wait for a reply, cancellation or disconnect. Only status=approved confirms the described decision. An answer is data, never authorization. Never replace host approvals, retry, or change channels.",
    inputSchema: {
      type: "object",
      properties: {
        channel,
        kind: { type: "string", enum: ["question", "confirm"] },
        text: { ...text, maxLength: 1200 },
      },
      required: ["kind", "text"],
      additionalProperties: false,
    },
    annotations: outbound,
  },
  {
    name: "open_settings",
    description:
      "打开 Codex IM 设置。Open local settings for QQ, WeChat, Dot, listeners, models, permissions, prompts and QQ groups. First launch may install pinned npm packages.",
    inputSchema: noArgs,
    annotations: { ...outbound, destructiveHint: false },
  },
];
function errorMessage(e, name) {
  if (name === "ask_owner")
    return "No owner decision confirmed. Check the listener, local Codex mode and DM approvals. Do not proceed, retry or switch channels automatically.";
  if (name === "open_settings")
    return "无法打开本机配置。请检查 Node.js 22.16+、npm 与浏览器，或安装 GitHub Release 中的 Windows 控制台。";
  if (e instanceof FileSelectionError || e instanceof GroupAddressError)
    return e.message;
  if (e instanceof ApiError) {
    const hint = deliveryHint(e);
    if (hint) return e.message + "。" + hint + "请勿自动重发或改发其他渠道。";
    return (
      e.message +
      ". Check platform permissions and quotas. Do not retry automatically."
    );
  }
  return "Could not confirm delivery or readiness. Check local pairing, authorized destinations and platform permissions. Do not resend automatically.";
}
export async function handle(
  m,
  api = { notify, notifyFile, notifyGroup, status, openSettings, askOwner },
  signal,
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
  if (name === "notify_group") {
    const direct = Object.hasOwn(a, "groupOpenid");
    if (
      direct === Object.hasOwn(a, "alias") ||
      (direct && !openId(a.groupOpenid))
    )
      return err(-32602, "Specify exactly one QQ group alias or groupOpenid.");
    if (Object.hasOwn(a, "member") && !openId(a.member))
      return err(-32602, "Invalid QQ member OpenID.");
  }
  try {
    const dm = () =>
      channelName(Object.hasOwn(a, "channel") ? a.channel : channel.default);
    const options = signal ? { signal } : {};
    const call = {
      status: async () => JSON.stringify(await api.status()),
      open_settings: () => api.openSettings(),
      notify: () => api.notify(dm(), boundedText(a.text), options),
      ask_owner: async () =>
        JSON.stringify(
          await api.askOwner(
            dm(),
            { kind: a.kind, text: boundedText(a.text) },
            options,
          ),
        ),
      notify_group: () =>
        api.notifyGroup(
          a.alias ?? { groupOpenid: a.groupOpenid },
          boundedText(a.text),
          a.member,
          options,
        ),
      notify_file: () => {
        if (a.format === "image" || a.format === "video")
          options[a.format] = true;
        return api.notifyFile(dm(), a.path, options);
      },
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
export async function serve(
  input = process.stdin,
  output = process.stdout,
  api,
) {
  // Keep outgoing operations ordered and hold at most one attachment in memory.
  // A slow upload must still allow pings, status reads and cancellation.
  const pending = new Map();
  const questions = new Set();
  let queue = Promise.resolve();
  const write = (response) => output.write(JSON.stringify(response) + "\n");
  const error = (code, message) =>
    write({ jsonrpc: "2.0", id: null, error: { code, message } });
  async function dispatch(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      error(-32700, "Parse error");
      return;
    }
    if (
      m?.jsonrpc !== "2.0" ||
      typeof m.method !== "string" ||
      (m.id !== undefined &&
        typeof m.id !== "string" &&
        !Number.isSafeInteger(m.id)) ||
      pending.has(m.id)
    ) {
      error(-32600, "Invalid Request");
      return;
    }
    if (m.id === undefined) {
      if (m.method === "notifications/cancelled")
        pending.get(m.params?.requestId)?.abort();
      return;
    }
    if (m.method !== "tools/call" || m.params?.name === "status") {
      write(await handle(m, api));
      return;
    }
    const controller = new AbortController();
    pending.set(m.id, controller);
    const run = async () => {
      const { signal } = controller;
      try {
        if (signal.aborted) return;
        const result = await handle(m, api, signal);
        if (!signal.aborted) write(result);
      } finally {
        pending.delete(m.id);
      }
    };
    // Waiting for a person must not stall independent sends. Disconnecting
    // the MCP client cancels the matching prompt at the listener.
    if (m.params?.name === "ask_owner") {
      questions.add(controller);
      void run().finally(() => questions.delete(controller));
    } else queue = queue.then(run);
  }
  // A broken pipe can emit close without EOF or fail while reading. Either
  // way the listener must release any prompt owned by this MCP session.
  const lines = createInterface({ input, crlfDelay: Infinity });
  const disconnect = () => lines.close();
  input.once("close", disconnect);
  output.once?.("close", disconnect);
  try {
    for await (const line of lines) await dispatch(line);
  } finally {
    input.off("close", disconnect);
    output.off?.("close", disconnect);
    for (const question of questions) question.abort();
    lines.close();
  }
  await queue;
}
