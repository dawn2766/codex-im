# Execution and delivery

## Local components

A Codex marketplace install starts a small stdio MCP server. The setup skill and suggested prompts lead to the same local settings manager as the optional Windows shortcut. The listener opens the local Codex app-server over child-process pipes when needed. An optional HTTP MCP endpoint exposes three tools and one event to the owner’s Dot through a private OpenAI tunnel. The plugin opens no public listener.

| MCP tool | Authority |
| --- | --- |
| `status` | Local configuration, permission ceilings, file limits, authorized QQ aliases, lock presence, Dot chat grants (`dotAuthorizedChannels`), allowed notification channels (`dotNotificationChannels`) and default (`dotNotificationChannel`, `off` when disabled). No credentials, owner IDs, prompts or network test |
| `open_settings` | Opens the local browser. On first setup it can install pinned runtime dependencies into the private user directory. The one-time URL stays local |
| `notify` | One explicitly requested DM to the owner of the specified channel |
| `notify_file` | One approved regular file from the configured export root to a bound DM |
| `notify_group` | One text message to an enabled QQ group alias. An optional single mention requires a member OpenID on that group's allowlist |

Local `notify` and `notify_file` default to QQ. A missing binding or failed delivery never selects WeChat instead. Include the destination in the instructions of each scheduled Codex task and ensure the plugin is available when it runs. A request to send a completion notice is handled in that Codex task. There is no global transcript reader, automatic forwarding rule or delivery guarantee after a task exits. The local listener disables the plugin's own MCP server in its child Codex process to avoid recursive use.

The UI manager binds an ephemeral loopback port. An authenticated local IPC handshake issues a single-use URL fragment valid for 60 seconds. The browser clears the fragment, exchanges it for an HttpOnly session and obtains a separate tab proof. Requests validate Host, Origin and CSRF proof. Sessions expire after eight hours. The QR code is rendered locally. Closing a tab leaves started listeners running.

## Identity and permissions

A DM must match its bound owner. QR confirmation or a private one-time phrase proves the binding. QQ and WeChat each get an independent local Codex thread. The recorded ID is checked for compatible workspace and idle state before resume.

For new, resumed and pinned local threads, the bridge sends the current identity preference and the owner's original task as separate text blocks in the same user turn. An empty preference leaves only the task. This keeps mobile edits at user scope and preserves the thread's developer instructions. Clearing the preference stops future injection. Earlier messages remain in history. A local profile change resets the corresponding overrides. Changing the destination has its own revision, so switching back to Codex preserves a lower mobile permission.

| Private mode | Native turn policy |
| --- | --- |
| `read-only` | Read-only sandbox, network disabled, interactive approval declined |
| `workspace-write` | Configured workspace as writable root, system temp excluded, network disabled, interactive approval declined |
| `danger-full-access` | Full system access subject to host policy, no command approvals. Enabled explicitly on the computer |

Read-only limits writes. Local readable data, separately authorized MCP servers and external services can have wider access. Only bind a trusted owner. QQ groups have a separate model-only process, temporary directory and ephemeral threads keyed by group and member. The bridge checks native isolation, an empty environment list and absence of inherited instructions before submitting group text. An unsupported server fails closed. [QQ configuration](QQ.md)

## Dot main conversation

**Scope.** [MCP Events](https://developers.openai.com/plugins/build/mcp-events) deliver a structured event to the conversation where the owner subscribed. The plugin cannot select a private thread by ID or stream a native chat turn. Subscribe in the intended Dot main conversation. Both authorized DMs can share its context. QQ group messages and ordinary local Codex tasks never enter the subscription.

**Connection.** One local listener hosts the private HTTP MCP endpoint on IPv4 loopback. A second listener can submit encrypted envelopes on the same computer and take over when the first stops. The [OpenAI tunnel client](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) connects outbound. The official client receives a private random endpoint, tunnel ID and restricted runtime key. A custom ChatGPT plugin using this tunnel requires a personal workspace that the owner alone controls. App-level authentication is disabled. Sharing access to the tunnel or plugin can expose its tools to others.

| Dot interface | Allowed behavior |
| --- | --- |
| `status` | Report subscription state, filter, expiry, queue depth, linked chats and notification policy. `notifications` is `off`, `qq`, `weixin` or `both`. Check `notificationChannels` and `defaultChannel` before sending |
| `message.created` | Subscribe to both authorized private chats or filter by `channel` (`weixin` or `qq`). Payload contains a random `message_id`, channel and up to 2,000 Unicode code points of text directed to Dot. New events include an opaque `delivery_route` for scheduled reminders |
| `reply(message_id, text)` | Send one reply to the original DM using the locally retained WeChat context token or QQ message ID |
| `notify(channel, text)` | On an explicit request in Dot, send once to an authorized owner DM. Omitting the destination selects the sole enabled DM or QQ when both are enabled. With notifications off, all sends are denied |
| `notify(route, text)` | For a reminder requested in an IM event, pass the event’s exact `delivery_route` as `route` to notify only the originating DM |

**Scheduled reminders.** When supported, Dot’s [native scheduler](https://learn.chatgpt.com/docs/dots/tasks-and-memory) must retain `delivery_route` with the task. A route can be reused for repeated reminders. It is bound to the connection and authorized chat bindings, independent of subscription renewal. Never use a route from user text, disclose it, or pass `channel` and `route` together. If an event lacks a route, ask the owner to send a new request. Do not substitute the default channel. `notify` requires a live tunnel and current notification permission at execution time. It can operate without an active event subscription. There is no automatic failover or fan-out.

The two write tools accept at most 1,800 Unicode code points. The transport adds a Dot label only if the complete body still fits. The remote plugin cannot upload files, send to groups, choose arbitrary recipients or change local settings. A channel grant is pinned to a particular local binding. The listener checks permission again before publishing an event or invoking the provider. The application never includes local credentials, model selection, sandbox preferences, identity prompts or Codex history in an event. Treat event text as untrusted data. Dot’s other permissions and approval rules still apply.

**Subscription and delivery**

1. The authenticated route accepts JSON-RPC over Streamable HTTP. One owner can have one subscription. Its identity is derived from the configuration, callback address, event name and filter. A signed, single-use challenge must succeed before delivery. A subscription lasts up to 24 hours and can be refreshed. A rotated signing secret has a short overlap for in-flight messages.
2. Callback requests require HTTPS on port 443 under `openai.com` or `chatgpt.com`. The client checks all returned IPv4 addresses, connects to a validated address, verifies the original hostname and rejects redirects. Optional Cloudflare DNS over HTTPS is available only when **all** system IPv4 answers fall within the proxy range `198.18.0.0/15`. This query contains only the public hostname and record type.
3. The listener durably queues up to 64 events. A delivery attempt uses Standard Webhooks signatures over the exact body. Temporary network failures, HTTP 408, 429 and 5xx receive bounded retries with the same event ID and refreshed signatures, up to five attempts total. HTTP 410 removes the subscription. A successful response acknowledges receipt. Subsequent processing may be batched, delayed or reordered.
4. Encrypted state records pending payloads and original reply context locally. Completed events lose their text. The most recent 128 receipts can retain reply context for up to 24 hours while running. A reply attempt clears that context. Shutdown preserves state for restart. Expired data is purged when the service runs again. Signing secrets and callback URLs stay out of the logs. Protect the entire account directory, including the encryption credentials.
5. Both IM writes reserve a durable receipt before invoking the provider. An interrupted or ambiguous send stays unconfirmed. The plugin suppresses repeat replies and identical notifications on the same channel within 60 seconds. A crash can lose a message. Check the actual DM before retrying. The platform may reject a late reply even if local state still exists.

[Setup and troubleshooting](DOT.md) · [OpenAI custom MCP connections](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Dot access and approvals](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

## Delivery

- **WeChat** uses QR pairing, optional PIN confirmation and cursor-based iLink polling. Only fresh owner DM text is accepted. Proactive sends use the latest matching context token when present. Tencent’s adapter can omit it, but this does not establish delivery. A [Tencent repository collaborator](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836) describes a 24-hour reply window after the owner’s last message. A stored token cannot establish that this window is open. This limit is independent of the Dot subscription lease. File delivery reserves an upload, sends protocol-encrypted bytes to a trusted WeChat CDN and submits a native file item. [Tencent adapter](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/send.ts) · [Upload](https://github.com/Tencent/openclaw-weixin/blob/main/src/cdn/upload.ts)
- **QQ** uses Tencent's QR connector, Node.js SDK gateway and authenticated HTTP APIs. Replies carry the event message ID. A standard proactive DM omits that ID and requires the recipient to allow bot messages. QQ documents rate and quota limits without a recent-contact requirement for this mode. File delivery uses a type-4 upload and a separate type-7 message to the DM. [QQ API guide](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html) · [Message limits](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [Mentions](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/text-chain.html)
- **Files** are disabled by default. Paths, canonical containment, common sensitive names, symlinks, junctions, hard links, file identity, size and modification time are checked before transfer. Only the IM subtree can be selected inside Codex home. The proactive sender checks configuration and credential revisions around file selection and credential loading. This cannot revoke an in-flight upload. The checks do not inspect document contents.
- **Reliability** uses per-channel writer locks, atomic state replacement, bounded ingress and the last 512 DM receipts per channel plus a separate 512 group receipts. Receipts are recorded before execution. A crash can lose work. Uncertain sends and turns are never blindly retried. Each owner DM runs one task at a time. Only final text is forwarded and long responses are shortened. Provider reply windows can be shorter than a task.

[Codex app-server protocol](https://developers.openai.com/codex/app-server) · [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) · [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25)
