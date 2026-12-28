# Architecture and protocol · v0.2

The optional foreground companion accepts new owner DMs and drives a local app-server over newline-delimited stdio. The native Codex plugin exposes only `status`, `notify`, and `notify_file`. No public webhook, arbitrary destination, friend enumeration, or general shell endpoint. Codex IM is independent of DeepSeek Harness.

| Boundary | Choice |
| --- | --- |
| WeChat | iLink QR, status poll and owner confirmation; manual phone PIN when requested. Bound user only, with cursor-based text polling. Native file: getuploadurl, protocol-encrypted CDN upload, then native file_item with attachment data and recent reply context. |
| QQ | Official Tencent QR connector for bot authorization and verified owner OpenID; use nonce DM if absent. Official QQ Bot Node SDK WebSocket heartbeat/reconnect for new private text. REST token and fixed C2C endpoints for notifications; native files use type-4 upload then type-7 message, not a URL. SDK's QR and gateway deps are installed by the companion, not needed for stdio MCP sends. |
| Identity & authority | One approved owner per channel, one locally chosen project; commands and file requests from strangers, groups/bots and stale events ignored. Roles are assistant/reviewer/developer hints, not model or permission overrides. Workspace write is explicit local opt-in; app-server requests native read-only/workspace-write with sandbox network disabled and approval on request. The bridge rejects interactive approval/permission requests. Other configured integrations may be independently privileged. |
| Files | Export disabled by default, including upgrades. Local opt-in to a root; verify path containment on real files, block root/path credential directories, symlinks/junctions and hard links, verify file identity/size, snapshot bytes before uploading. Explicit owner `/file` or explicitly requested MCP notification/CLI. Known credential names are not a content scanner. Never transmit provider URLs or arbitrary targets. |
| Crash/retry | Per-channel lock; setup locks both channels and serializes/rolls back credential/config commits. Last 512 IDs saved before execution, so no exactly-once guarantee. Crash after recording may drop a request; no blind retry of turns or uncertain delivery. Provider polling uses capped backoff; cancellation stops new file messages after an upload when possible. |
| Runtime | One turn per channel; bounded ingress. Busy arrivals get a short response. Long final replies are Unicode-truncated. Only text inbound plus explicit file request command, only final answer forwarded; no live token, logs or attachment parsing. |
| Offline desktop | Sending can run on a separately authorized always-on host without model inference; it cannot operate disconnected desktop Codex threads. No cloud bridge or Dot connector provisioned. |

### Upstream references

- [Codex app-server](https://developers.openai.com/codex/app-server) and [OpenAI plugin examples](https://github.com/openai/plugins); [Model Context Protocol](https://modelcontextprotocol.io/specification/2025-11-25).
- [Tencent's Weixin adapter](https://github.com/Tencent/openclaw-weixin) for iLink handshake, QR statuses, PIN and file wire format; independent implementation.
- [QQ bot API](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html); npm packages [official QR connector](https://www.npmjs.com/package/@tencent-connect/qqbot-connector) and [official QQ Bot Node SDK](https://www.npmjs.com/package/@tencent-connect/qqbot-nodejs), installed separately under their upstream terms; no vendor sources bundled.
- [dsh-im](https://github.com/xmanrui/dsh-im) by xmanrui (MIT): public reference for the assistant/harness IM onboarding workflow. No dsh-im source or private credentials copied; Codex IM invokes official APIs/SDKs and owns its own bridge and UX.

## Local desktop control plane (0.3)

The manager binds an ephemeral **127.0.0.1** port, not a public webhook. A local authenticated IPC launcher issues a one-time, 60-second URL fragment. The browser removes it before exchanging it for an HttpOnly SameSite session and a separate origin-scoped tab proof. Sessions expire after eight hours; all API actions require an exact Origin and Host. QR codes are drawn locally; no telemetry, CDN, credential in a QR rendering service or cloud backend. Closing the tab leaves explicitly started workers running. Quit stops only workers owned by this manager. See [Windows operation](windows-install.md).
