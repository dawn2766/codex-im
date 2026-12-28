# Execution and delivery

## Local components

A Codex marketplace install starts a small stdio MCP server. The setup skill and suggested prompts lead to the same local settings manager as the optional Windows shortcut. The listener opens the local Codex app-server over child-process pipes when needed. Dot messages take a separate, opt-in route through the owner's mail provider and Dotmail. The plugin needs no public webhook.

| MCP tool | Authority |
| --- | --- |
| `status` | Local configuration presence, default destinations, permission ceilings, limits, authorized QQ aliases and lock presence. No credentials, email addresses, prompt text, owner IDs or network test |
| `open_settings` | Opens the local browser. On first setup it can install pinned runtime dependencies into the private user directory. The one-time URL stays local |
| `notify` | One explicitly requested DM to the owner of the specified channel |
| `notify_file` | One approved regular file from the configured export root to a bound DM |
| `notify_group` | One text message to an enabled QQ group alias. An optional single mention requires a member OpenID on that group's allowlist |

A request to send a completion notice is handled in that Codex task. There is no global transcript reader, automatic forwarding rule or delivery guarantee after a task exits. The local listener disables the plugin's own MCP server in its child Codex process to avoid recursive use.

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

## Dotmail

The optional [Dotmail](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) bridge uses SMTP and read-only IMAP over TLS with a supported mailbox belonging to the ChatGPT account owner. Its destination is a single locally configured Dot address. It has no access to Dot's main chat through this route. The owner explicitly verifies the mailbox in local settings. Verification installs separately locked packages, checks SMTP credentials and captures an inbox cursor without sending mail. The plugin pins each authorized DM to its current binding. A new binding requires fresh verification.

- **Outbound.** A single `/dot` message or ordinary text while `/engine dot` is selected sends only that text and a request to reply on the same thread. Local history, permissions, model, identity prompt and files stay out of the email. Mail setup or send failures do not fall back to a local Codex turn.
- **Replies.** The recipient must be the owner and the sender must match the configured Dot address. The listener matches a random topic token or message references for the originating DM. Explicit sender authentication failures are rejected. Each channel tracks up to 12 topics with a 48-hour activity window. A new topic does not erase previous messages or Dot's memory. IMAP IDLE wakes the listener when available, with periodic reconciliation and a polling fallback. The first matching QQ response within two minutes can use the original message ID and sequence 2. Later responses use the platform's proactive message path.
- **Proactive mail.** Only one bound DM may receive new, unrelated messages. A new message must have the `[Codex IM]` subject prefix, no reply references and a recognized receiving-provider authentication result for the Dot domain. Missing evidence prevents proactive forwarding. Ordinary correlated replies may still work.
- **Privacy and reliability.** The listener reads selected headers and a bounded text part from matching inbox messages. It does not fetch attachments or remote images. Forwarded text cannot trigger commands. The channel state keeps mailbox progress, topic references and recent receipt digests without the mail body. The email accounts can retain their own copies. The listener records a receipt before sending the IM message, so delivery can be lost if interrupted. [Setup and troubleshooting](DOT.md)

## Delivery

- **WeChat** uses QR pairing, optional PIN confirmation and cursor-based iLink polling. Only fresh owner DM text is accepted. Proactive sends use the latest matching context token when present. Tencent's upstream adapter also allows omitting the token, so a first notification can be attempted without prior inbound text. Platform acceptance depends on the account. File delivery reserves an upload, sends protocol-encrypted bytes to a trusted WeChat CDN and submits a native file item. [Tencent adapter](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/send.ts) · [Upload](https://github.com/Tencent/openclaw-weixin/blob/main/src/cdn/upload.ts)
- **QQ** uses Tencent's QR connector, Node.js SDK gateway and authenticated HTTP APIs. Replies carry the event message ID. A proactive message omits that ID. File delivery uses a type-4 upload and a separate type-7 message to the DM. [QQ API guide](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html) · [Message limits](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [Mentions](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/text-chain.html)
- **Files** are disabled by default. Paths, canonical containment, common sensitive names, symlinks, junctions, hard links, file identity, size and modification time are checked before transfer. Only the IM subtree can be selected inside Codex home. The proactive sender checks configuration and credential revisions around file selection and credential loading. This cannot revoke an in-flight upload. The checks do not inspect document contents.
- **Reliability** uses per-channel writer locks, atomic state replacement, bounded ingress and the last 512 DM receipts per channel plus a separate 512 group receipts. Receipts are recorded before execution. A crash can lose work. Uncertain sends and turns are never blindly retried. Each owner DM runs one task at a time. Only final text is forwarded and long responses are shortened. Provider reply windows can be shorter than a task.

[Codex app-server protocol](https://developers.openai.com/codex/app-server) · [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) · [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25)
