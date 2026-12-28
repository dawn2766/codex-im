import { version } from "./version.mjs";
import { createInterface } from "node:readline";
import { boundedText, channelName } from "./config.mjs";
import { FileSelectionError } from "./files.mjs";
import { notify, notifyFile, status } from "./services.mjs";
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
      "Send one explicitly requested message to the locally bound owner DM only. Never selects contacts or groups.",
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
];
export async function handle(m, api = { notify, notifyFile, status }) {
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
      serverInfo: { name: "ternpost", version },
    });
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: specs });
  if (m.method !== "tools/call") return err(-32601, "Unknown method");
  const { name, arguments: a = {} } = m.params || {};
  if (!a || typeof a !== "object" || Array.isArray(a))
    return err(-32602, "Invalid arguments");
  const def = specs.find((s) => s.name === name);
  if (
    !def ||
    Object.keys(a).some((k) => !Object.hasOwn(def.inputSchema.properties, k)) ||
    def.inputSchema.required?.some(
      (k) => typeof a[k] !== "string" || !a[k].trim(),
    )
  )
    return err(-32602, "Invalid tool or arguments");
  try {
    const text =
      name === "status"
        ? JSON.stringify(await api.status())
        : name === "notify"
          ? await api.notify(channelName(a.channel), boundedText(a.text))
          : await api.notifyFile(channelName(a.channel), a.path);
    return ok({ content: [{ type: "text", text }] });
  } catch (e) {
    return ok({
      isError: true,
      content: [
        {
          type: "text",
          text:
            e instanceof FileSelectionError
              ? e.message
              : "Could not confirm delivery or readiness. Check setup, file limits and platform permissions; do not resend automatically.",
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
