import { createInterface } from "node:readline";
import { boundedText, channelName } from "./config.mjs";
import { notify, status } from "./services.mjs";
const specs = [
  {
    name: "status",
    description:
      "Read local messaging readiness, without sending or exposing credentials.",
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
        channel: { enum: ["qq", "weixin"], type: "string" },
        text: { type: "string", minLength: 1, maxLength: 1800 },
      },
      required: ["channel", "text"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
];
export async function handle(m, api = { notify, status }) {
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
      serverInfo: { name: "ternpost", version: "0.1.0" },
    });
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: specs });
  if (m.method !== "tools/call") return err(-32601, "Unknown method");
  const { name, arguments: a = {} } = m.params || {};
  if (!a || typeof a !== "object" || Array.isArray(a))
    return err(-32602, "Invalid arguments");
  try {
    if (name === "status" && Object.keys(a).length === 0)
      return ok({
        content: [{ type: "text", text: JSON.stringify(await api.status()) }],
      });
    if (
      name !== "notify" ||
      Object.keys(a).some((k) => !["channel", "text"].includes(k))
    )
      return err(-32602, "Invalid tool or arguments");
    const text = await api.notify(channelName(a.channel), boundedText(a.text));
    return ok({ content: [{ type: "text", text }] });
  } catch {
    return ok({
      isError: true,
      content: [
        {
          type: "text",
          text: "Could not confirm delivery or readiness. Check local setup and platform permissions; do not resend automatically.",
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
