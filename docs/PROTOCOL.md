# Protocol and scope

The optional listener and the plugin's stdio MCP server are separate processes. Only the listener accepts inbound DMs; only the bound owner can address it. The MCP server has just two tools: `status` (local, no network) and `notify` (one fixed destination, explicit send). There is no ingress HTTP listener or general-purpose command runner. The project is independent of DeepSeek Harness.

| Boundary | Choice |
| --- | --- |
| WeChat | iLink: QR + confirmed owner, getupdates cursor, text-only sendmessage using the reply context. No desktop hooking or contact enumeration. Requires service availability; phone verification digits, when requested, must be entered by the owner in the local terminal. |
| QQ | QQ Open Platform: official Node SDK for WebSocket heartbeat/reconnection; REST access token and C2C sending. App-specific OpenID, not QQ number. Outbound without msg_id needs active-message rights; passive replies are subject to platform windows. |
| Codex | Native app-server JSONL over private stdio. Creates a new local thread on first message or resumes a locally selected thread UUID in the same workspace. Requests read-only filesystem and no network for the sandbox. Any command/file approval request routed to this bridge is declined, not approved via IM. No arbitrary shell, write mode, group chat, attachment, reasoning stream or tool log forwarding. |
| Crash / retries | Single listener lock per channel; last 512 receipts per owner/bot, stored before execution. Duplicate filtering is not an exactly-once protocol. Crash after recording may drop the request; never silently rerun a model turn or retry an uncertain send. Only poll reads retry with capped exponential backoff and jitter; QQ gateway recovery is handled by its SDK. |
| Sharing | One in-flight turn per channel. Busy arrivals get a short busy response; no unbounded task queue. Incoming timestamps over five minutes old are skipped, even after reconnect. Invalid, non-text, or group messages are ignored. A long answer is shortened at a Unicode code-point boundary; full text remains in Codex. |
| Independent hosts | Notifications do not need an active Codex process. Running the sender on an always-on trusted server with its own authorization can send to a bound recipient while the desktop is off; it cannot operate an offline desktop's threads. No hosted service or native Dot connector is included. |

### Sources

- [Codex app-server](https://developers.openai.com/codex/app-server) and [public OpenAI plugin examples](https://github.com/openai/plugins).
- [Model Context Protocol](https://modelcontextprotocol.io/specification/2025-11-25) for MCP handshake and tools.
- [Tencent Weixin adapter](https://github.com/Tencent/openclaw-weixin) provides public wire-protocol reference; Ternpost implements its own adapter, not the OpenClaw plugin.
- [QQ Bot platform message API](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html), [official QQ Bot Node SDK](https://www.npmjs.com/package/@tencent-connect/qqbot-nodejs).
- [dsh-im](https://github.com/xmanrui/dsh-im) illustrates another harness integration; no dsh-im source, credentials or bot identities are bundled.
