# Execution and delivery

## Local components

A Codex marketplace install starts a small stdio MCP server. The setup skill and suggested prompts lead to the same local settings manager as the optional Windows shortcut. The listener opens the local Codex app-server over child-process pipes when needed. There is no hosted relay or inbound public webhook.

| MCP tool | Authority |
| --- | --- |
| `status` | Local configuration presence, permission ceilings, limits, authorized QQ aliases and lock presence. No credentials, URLs, owner IDs or network test |
| `open_settings` | Opens the local browser. On first setup it can install pinned runtime dependencies into the private user directory. The one-time URL stays local |
| `notify` | One explicitly requested DM to the owner of the specified channel |
| `notify_file` | One approved regular file from the configured export root to a bound DM |
| `notify_group` | One text message to an enabled QQ group alias. An optional single mention requires a member OpenID on that group's allowlist |

A request to send a completion notice is handled in that Codex task. There is no global transcript reader, automatic forwarding rule or delivery guarantee after a task exits. The local listener disables the plugin's own MCP server in its child Codex process to avoid recursive use.

The UI manager binds an ephemeral loopback port. An authenticated local IPC handshake issues a single-use URL fragment valid for 60 seconds. The browser clears the fragment, exchanges it for an HttpOnly session and obtains a separate tab proof. Requests validate Host, Origin and CSRF proof. Sessions expire after eight hours. The QR code is rendered locally. Closing a tab leaves started listeners running.

## Identity and permissions

A DM must match its bound owner. QR confirmation or a private one-time phrase proves the binding. QQ and WeChat each get an independent thread. The recorded ID is checked for compatible workspace and idle state before resume. The role and custom prompt are user-level framing. Changing the local profile invalidates persisted DM overrides.

| Private mode | Native turn policy |
| --- | --- |
| `read-only` | Read-only sandbox, network disabled, interactive approval declined |
| `workspace-write` | Configured workspace as writable root, system temp excluded, network disabled, interactive approval declined |
| `danger-full-access` | Full system access subject to host policy, no command approvals. Enabled explicitly on the computer |

Read-only limits writes. Local readable data, separately authorized MCP servers and external services can have wider access. Only bind a trusted owner. QQ groups have a separate model-only process, temporary directory and ephemeral threads keyed by group and member. The bridge checks native isolation, an empty environment list and absence of inherited instructions before submitting group text. An unsupported server fails closed. [QQ configuration](QQ.md)

## Delivery

- **WeChat** uses QR pairing, optional PIN confirmation and cursor-based iLink polling. Only fresh owner DM text is accepted. Proactive sends use the latest matching context token when present. Tencent's upstream adapter also allows omitting the token, so a first notification can be attempted without prior inbound text. Platform acceptance depends on the account. File delivery reserves an upload, sends protocol-encrypted bytes to a trusted WeChat CDN and submits a native file item. [Tencent adapter](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/send.ts) · [Upload](https://github.com/Tencent/openclaw-weixin/blob/main/src/cdn/upload.ts)
- **QQ** uses Tencent's QR connector, Node.js SDK gateway and authenticated HTTP APIs. Replies carry the event message ID. A proactive message omits that ID. File delivery uses a type-4 upload and a separate type-7 message to the DM. [QQ API guide](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html) · [Message limits](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [Mentions](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/text-chain.html)
- **Files** are disabled by default. Paths, canonical containment, common sensitive names, symlinks, junctions, hard links, file identity, size and modification time are checked before transfer. Only the IM subtree can be selected inside Codex home. The proactive sender checks configuration and credential revisions around file selection and credential loading. This cannot revoke an in-flight upload. The checks do not inspect document contents.
- **Reliability** uses per-channel writer locks, atomic state replacement, bounded ingress and the last 512 DM receipts per channel plus a separate 512 group receipts. Receipts are recorded before execution. A crash can lose work. Uncertain sends and turns are never blindly retried. Each owner DM runs one task at a time. Only final text is forwarded and long responses are shortened. Provider reply windows can be shorter than a task.

[Codex app-server protocol](https://developers.openai.com/codex/app-server) · [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) · [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25)
