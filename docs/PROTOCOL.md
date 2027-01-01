# Execution and delivery

## Local components

Loading the plugin starts a small stdio MCP server. The setup skill and the installed Windows launcher open the same settings manager. The installer creates no desktop or Start menu entries and removes only verified legacy links during a successful upgrade. CLI listeners remain independent of that manager.

**Windows startup.** New installations follow the Codex desktop app. A per-user helper uses window events and process exits to restore enrolled listeners and stop the manager when the app exits. Windows sign-in and manual modes keep the manager independent of Codex. Updates preserve saved choices. Automatic recovery checks the binding and runtime settings recorded on a successful manual start. Retries and settings restarts cannot expand the list. [Windows setup](windows-install.md#resuming-at-windows-sign-in)

The listener opens the local Codex app-server over child-process pipes when needed. An optional HTTP MCP endpoint exposes three tools and one event to the owner’s Dot through a private OpenAI tunnel. The plugin opens no public listener.

| MCP tool | Authority |
| --- | --- |
| `status` | Local configuration, private permission ceilings, file limits, QQ group replies and permissions (`qqGroupReplies`, `qqGroupPermission`), saved group aliases, estimated WeChat reply window (`weixinReplyWindow`), lock presence, Dot chat grants (`dotAuthorizedChannels`), allowed notification channels (`dotNotificationChannels`) and default (`dotNotificationChannel`, `off` when disabled). No credentials, owner IDs, prompts or network test |
| `open_settings` | Opens the local browser. On first setup it can install pinned runtime dependencies into the private user directory. The one-time URL stays local |
| `notify` | One explicitly requested DM to the owner of the specified channel |
| `ask_owner` | Ask the owner one question or request one business decision by DM and wait for the result. [Questions and approvals](#questions-and-approvals-in-private-chat) |
| `notify_file` | Send one approved file to a bound DM. Omit `format` for the original attachment. Use `format=image` for inline JPG/PNG and `format=video` for native MP4 |
| `notify_group` | Send `text` to exactly one QQ group using either a saved `alias` or an explicit `groupOpenid`. Optional `member` mentions one explicitly specified member OpenID for that group |

Desktop `notify`, `notify_file` and `ask_owner` default to QQ. A missing binding or failed delivery never selects WeChat instead. Include the destination in the instructions of a Codex desktop automation and ensure the plugin is available when it runs. IM schedules always return to the original chat. There is no global transcript reader, automatic forwarding rule or delivery guarantee after a task exits. The local listener disables the plugin's own MCP server in its child Codex process to avoid recursive use.

Outgoing notifications run in order, keeping at most one file snapshot in memory. Ping, discovery and status remain available during an upload. The server handles `ask_owner` separately so waiting for a person does not block notifications. An [MCP cancellation](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation) skips queued sends, signals an active transfer to stop or cancels a pending question. Cancellation cannot recall a message already accepted by the service.

The UI manager listens on `127.0.0.1:3913`. If the port is busy or reserved, it asks the OS for a free loopback port. The local launcher obtains the actual URL from the manager over authenticated IPC. The settings page opens directly without a login, cookie or expiring link. Any local user or process can access and change settings. The HTTP service checks the peer address and Host. API calls require POST, the exact Origin, JSON, a custom header and a same-origin Fetch Metadata header when present. These checks reject cross-site browser requests. They do not authenticate local programs. Closing the tab leaves active listeners running.

## Model providers

Codex IM delegates authentication and provider selection to the local Codex app-server. Model and effort overrides still take priority. A valid model ID may be used even if the provider omits it from the catalog. Reopening the model picker refreshes the list. Verify that a third-party gateway supports the selected model, input types and tools in local Codex.

On demand, the listener checks metadata for the Codex home configuration and file-based login, plus the working directory’s `.codex/config.toml`. A change refreshes the app-server and model cache before the next turn. A tool query during an active turn leaves that turn running. Restart the manager or CLI listener to inherit changes to environment variables.

If the provider ID differs from the recorded thread provider, automatic DMs start a new conversation. Old history stays with the old thread. A manual pin reports the mismatch until the owner changes the pin or provider. Changing a URL or account while keeping the provider ID can resume the same DM history. Use `/new` for a clean automatic conversation. Temporary group sessions end when their app-server restarts.

## Identity and permissions

A DM must match its bound owner. QR confirmation or a private one-time phrase proves the binding. QQ and WeChat each get an independent local Codex thread. The recorded ID is checked for compatible workspace and idle state before resume.

For new, resumed and pinned local threads, the bridge sends the current identity preference and the owner's task as separate text blocks in the same user turn. An empty preference omits the identity block. This keeps mobile edits at user scope and preserves the thread's developer instructions. Clearing the preference stops future injection. Earlier messages remain in history. A local profile change resets the corresponding overrides. Changing the destination has its own revision, so switching back to Codex preserves a lower mobile permission.

All QQ groups share `qq.groupPrompt` (up to 2,000 Unicode code points). Replies and scheduled model tasks include the current prompt as a separate user input block. Plain reminders, proactive sends, Dot and private chats omit it. WeChat only accepts owner DMs. Prompt changes preserve DM overrides, running listeners and Windows startup registrations. MCP `status` reports `identityPromptConfigured` for private chats and `groupIdentityPromptConfigured.qq` for groups.

| Private mode | Native turn policy |
| --- | --- |
| `read-only` | Read-only sandbox, network disabled by default |
| `workspace-write` | Configured workspace as writable root, system temp excluded, network disabled by default |
| `danger-full-access` | Default for both owner DMs. Full system access subject to host policy. Ordinary commands run without approval |

Updates keep explicitly saved DM permissions. Read-only limits writes. Local readable data, separately authorized MCP servers and external services can have wider access. Only bind an account you control. QQ group permissions are independent.

### Questions and approvals in private chat

Local Codex sends questions and approval requests directly to the paired owner’s WeChat or QQ DM by default. Each chat has at most one pending prompt. Answer questions with a choice number or text. English approval replies are case-insensitive. Use a standalone typed message in the original DM. Quotes, forwards, attachments and voice replies cannot answer a prompt.

Questions and approvals have no separate deadline. Waiting ends when the task finishes or is cancelled, the connection closes or the request is withdrawn. The overall task time limit still applies.

| Reply | Effect |
| --- | --- |
| `2` or `Engineering` | Choose the second option or answer a free-text question. Answers can contain up to 1,000 Unicode code points |
| `Skip` | Skip the entire question set without submitting partial answers |
| `Show request` | Review the current question or approval |
| `Approve` or `同意` | Approve the current action after reviewing its scope |
| `Deny` or `拒绝` | Decline the current approval |
| `/stop` | Interrupt the active local IM task and cancel its pending prompt |

**During a local Codex task.** The same owner can add instructions or ask questions in the original DM without waiting for a prompt. Both the initial request and updates must be standalone typed messages. Quotes, forwards, voice, attachments, groups, scheduled jobs, Dot and helper turns are excluded. The listener sends updates via `turn/steer` with the current `threadId` and `expectedTurnId`. It never retries a failed update or forwards it to a later turn.

**Pending prompts.** A question takes precedence over updates. Ordinary text during approval can neither grant permission nor update the task. For a non-blocking question, the listener sends the answer to the active turn via `turn/steer`. An answer entered after successful completion can start a follow-up in the same thread. The listener never replays an uncertain answer.

**Which request gets approved?** A standalone approval applies only to the request currently pending in the original owner DM. The listener filters duplicate deliveries by message ID. A manual resend is a new message and could approve a different action. Review the latest prompt with `Show request` before deciding.

**Approval scope.** An approved command or file patch applies once. An explicit request for extra filesystem or network permissions lasts at most through the current turn. Review the complete command, diff or grant before approving. An updated patch invalidates its pending approval. The listener declines unsupported requests, including persistent grants, managed host approvals that can cover multiple connections, and details that cannot be displayed in full.

**Desktop Codex.** `ask_owner` has no separate reply timer. Caller cancellation or timeout ends the wait. The bundled `.mcp.json` sets `tool_timeout_sec` to `10800` seconds (3 hours) for all tools, matching the longest configurable local task limit.

Use `ask_owner` only when the owner explicitly asks to be consulted by DM. The selected listener must be running, idle and in local Codex mode. Pass a non-sensitive `text` string of up to 1,200 Unicode code points, a `kind` of `question` or `confirm`, and optionally `channel` (`qq` by default or `weixin`). For example, `{"channel":"weixin","kind":"question","text":"周报写给研发组还是全公司？"}` asks the owner to choose the audience on WeChat.

- If the owner chooses the engineering team, `question` returns `{"status":"answered","answer":"研发组"}`. Treat the answer as data. It cannot authorize an action.
- For `confirm`, the owner replies with `Approve` or `Deny` on its own. A result of `{"status":"approved"}` records the requested business decision only. It grants no system permissions. All required approvals in the desktop host still apply.
- A response with `status` of `declined`, `unavailable` or `cancelled` grants nothing. Never retry `ask_owner` or switch channels.

The desktop MCP process and listener communicate over a random Windows named pipe or Unix socket using TLS with a per-listener pre-shared key. The channel’s `*.owner.json` file contains the endpoint ID and key, protected with current-user DPAPI on Windows or private file permissions on Unix. Normal shutdown removes this file. The bridge keeps prompts and decisions in memory. The IM service and Codex conversation may retain messages and tool results.

### Interactive IM tools

In a local Codex DM, `/tools` reports current capabilities and loaded MCP servers. Native commands, file operations and configured MCP services depend on the current permissions, network policy and authentication. A desktop plugin may be unavailable in an IM session. Dot uses its own tools.

| Tool available to local Codex | Scope |
| --- | --- |
| `im_status` | Current chat capabilities and the computer’s time |
| `im_schedule` | The sender’s jobs in this chat |
| `im_send_file` | One local file explicitly requested in the current DM. Accepts an absolute or workspace-relative `path` and optional `format` (`file`, `image` or `video`) |
| `group_files` | Text in the current QQ group’s shared folder, subject to group permissions |

Codex registers tools when it creates a thread, including when the first message has attachments or quoted text. Registration survives restarts. In older or externally pinned threads, recognized IM requests use a temporary isolated turn without conversation history. Use `/new` after unpinning to start a conversation with the current tools. Each IM handler checks the active thread and turn. The model can correct invalid scheduling parameters before dispatch. After dispatch, an equivalent retry returns the original receipt. A different schedule change or file delivery in the same turn is explicitly reported as skipped.

During attachment or quote analysis the only interactive IM calls allowed are `group_files` list and read operations in restricted groups. Send a separate plain text request for scheduling, writing shared text or exporting a file. Native tools remain subject to the configured permissions. Scheduled turns cannot schedule another job.

### QQ group permissions

`qq.groupReplies` controls the handling of mentions across all groups the bot joins. The adapter accepts group @ events and full-group events with a structured mention of the bot. Every member can ask questions, create jobs and use the group permission. A temporary thread belongs to one member in one group. Replies and the group’s shared text files are visible to the entire group.

`qq.groupPermission` is independent of private chat permissions. The group command `/permission` only reports it.

| Local setting | Tools available to group members |
| --- | --- |
| `read-only` | List and read UTF-8 files in the group directory |
| `workspace-write` (default) | Also create and replace UTF-8 files in that directory |
| `danger-full-access` | Native Codex with commands, network access and filesystem access outside the workspace, without per-command approval |

The first two settings expose only `group_files`, `im_status` and `im_schedule` in interactive turns. The bridge checks native tool isolation, empty environments, no inherited instructions and a read-only sandbox without network access before using the model. It rejects unsupported servers. File operations are scoped to `qq-groups/<group key>/` under the configured workspace. The key depends on the bot, bound owner and group. Each shared UTF-8 file is limited to 1 MiB. Reads return up to 32 KiB per page.

**Full access requires local confirmation.** All members of all groups, including future groups, can then operate the computer. The shared directory boundary and text restrictions do not constrain native commands. Use this mode only with trusted groups.

**Proactive QQ group posts.** A group OpenID works without a local switch, registration or recent activity. The optional `qq.groups` address book maps saved aliases to group OpenIDs. Saving an alias takes effect immediately. Removing one leaves direct addressing available. QQ can still reject posts based on group permissions or platform limits. [QQ configuration and CLI examples](QQ.md)

## Local IM schedules

Use ordinary chat messages in local Codex DMs or mention the bot in a QQ group. Only the sender's own tasks in the current chat are eligible. Dot uses its own scheduler. Switch back with `/engine codex` to manage local tasks.

| Message | Effect |
| --- | --- |
| `Remind me to drink water in one minute` | Post the reminder text when due |
| `Every Friday at 17:00 prepare the weekly report` | Run a fresh Codex turn every Friday under the originating chat’s permissions |
| `List tasks` | Review the current schedule and positions in the list |
| `Move weekly report to 16:00` | Update the time while keeping the weekly recurrence |
| `Cancel weekly report` | Cancel future runs |

If several tasks match, the bot lists them. Use the position in the most recent list shown to you in this chat, for example `Move #2 to 16:00` or `Cancel #2`. The listener handles common requests directly. Codex can use `im_schedule` for other requests. The tool cannot choose a recipient. Scheduled turns cannot create more jobs.

**Tool parameters.** The `when` field uses the computer’s clock and accepts values such as `1m`, `18:00`, `tomorrow 09:00`, `YYYY-MM-DD HH:MM`, `daily 09:00` and `weekly 5 17:00`. Weekdays run from 1 for Monday through 7 for Sunday. For a fixed count, `every 1m 3` runs after one, two and three minutes. Intervals are at least 10 seconds and counts range from 1 to 32. A series occupies one slot. Each model turn receives the run number and total, without previous answers.

WeChat and QQ DMs each allow 16 pending jobs. QQ groups allow four per member in each group, eight per group and 32 across all groups. The listener saves the job text (up to 500 code points), time, sender, destination, workspace and permission in the channel’s state file. Keep sensitive information out of job text.

Each queue uses one timer. Scheduled model turns run one at a time, while plain reminders can be delivered during a long model turn. Future jobs survive restarts. Occurrences missed while offline or more than five minutes late at dispatch are skipped. When sleep or slow model work leaves several runs of a series due, only the latest eligible run is dispatched. Future runs retain the original cadence. Changing the binding, workspace or applicable permission invalidates affected jobs. Each occurrence is recorded before execution to prevent automatic replay. Results go only to the original DM or group in one message. A bounded in-memory cache lets `List tasks` show a recent delivery problem for the current sender and chat for up to 24 hours. It discards raw errors and job text. Keep the listener running. WeChat’s 24-hour window applies. QQ groups need replies enabled. [Examples](../README.en.md#scheduled-tasks-and-reminders)

**QQ delivery.** QQ permits replies to a DM or group message for [60 minutes](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html). A one-off or fixed-count task or reminder with up to three runs can use the creation or edit message’s `msg_id` if the last run is due within 55 minutes. The confirmation uses `msg_seq=1`. Results use sequences 2 through 4. QQ DMs allow four replies. A typing indicator can consume sequence 4, leaving room for two results. The listener skips typing for recognized interval requests. It checks the deadline again after generation. An expired or failed reply never becomes a proactive post.

Longer schedules, series that exceed the available replies and all daily or weekly jobs require proactive messaging. Before creating or editing those jobs, the listener checks `allow_proactive_msg` for the [DM](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_info.get.html) or [group](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_bot_state.get.html). An explicit denial prevents the change. An unavailable check leaves delivery uncertain and allows the attempt. Use `/status` in the target chat to check that switch. For error `40034105`, the group owner can open the bot from the member list in mobile QQ and check the group’s proactive posting permission in the top-right settings. A bot profile’s push toggle alone cannot confirm permission for a given group. [QQ permissions](https://bot.q.qq.com/wiki/agent-qqbot/)

## Voice and quoted messages

QQ [DM events](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html) and [group mentions](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html) may supply `asr_refer_text` and quoted `msg_elements`. [WeChat messages](https://github.com/Tencent/openclaw-weixin/blob/main/src/api/types.ts) may include `voice_item.text` and `ref_msg`. The listener uses text supplied in the current event. It never fetches the original voice clip or searches another conversation. If a transcript is missing, it asks for text. Transcripts cannot run slash commands or authorize file exports.

**WeChat quotes.** When WeChat supplies the original text, `partial_text` can identify a selected passage. The adapter checks `quotemd5` when supplied. An unresolved selection gets a placeholder. A message ID alone does not trigger a history lookup. If the current message has no direct attachments, a quoted image, file or video with media metadata can use the same download and validation path as an ordinary attachment. [Selection handling](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/partial-quote.ts) · [Media handling](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/prepare-inbound.ts)

The adapter parses commands from the sender’s own message. At model input, it labels quoted text as untrusted reference material and shortens it to fit the remaining budget of 6,000 code points for local Codex or 2,000 for Dot. The sender’s text takes priority.

## Incoming attachments

In local Codex mode, send an attachment alone for a summary or include a question. Use a bound owner DM or mention the bot in a QQ group. Type slash commands separately. Dot accepts text only.

**WeChat only.** In a local Codex DM, an attachment without text or a quote starts a three-second wait. The listener can combine subsequent attachments and one text or transcribed question into one turn. It submits the batch when the question arrives or the wait ends. The first message sets the deadline. Slash commands and quoted messages stay separate. No additional setting is required.

| Input | Checks and model input |
| --- | --- |
| Static JPG/JPEG, PNG, WebP or GIF | Up to 8,192 pixels on either side and 20 megapixels total. Submitted as `localImage` to a compatible model |
| MP4 video in a DM | The listener checks the container for a video track and media data and passes a temporary path to Codex. Frame or audio analysis depends on available tools and permissions |
| PDF, DOCX, XLSX or PPTX | The model receives a temporary local path. Office packages are checked for expected entries, encryption, VBA projects and a declared expansion limit of 200 MiB. Reading the document depends on available local tools and permissions |
| UTF-8 text | TXT, MD, CSV, TSV, JSON, LOG, YAML, YML, XML. Up to 64 KiB total can accompany the prompt. Larger files use temporary paths |
| UTF-8 source and patches | DIFF, PATCH, PY, TS, JS, TSX, JSX, MJS, CJS, CSS, HTML, GO, RS, JAVA, C, H, CPP, SQL, TOML and INI use the same text rules. Temporary copies have a `.txt` extension |

Each batch can carry up to nine files with a shared five-minute download timeout, including when WeChat combines multiple messages. The total size limit is 200 MiB in owner DMs and 50 MiB in QQ group mentions. Read-only and workspace-write groups accept static images and up to 64 KiB of text combined. Only groups already granted full access can also use document and larger text inputs.

Downloads start after the listener checks the sender, duplicates, mode and current workload. The downloader verifies TLS for approved Tencent CDN hosts and rejects redirects. The system resolver must return either all public IPv4 addresses or all virtual addresses from a tunnel adapter in `198.18.0.0/15`. Mixed results and other private addresses are rejected. Attachment requests use no third-party DNS fallback or chat credentials. The WeChat adapter decrypts media locally. These checks do not establish that a file is harmless.

Files use generated names in a separate `codex-im-in-*` directory under the system temporary directory. The listener attempts cleanup on completion, interruption and failure. A forced exit or a locked file can leave data behind. The model receives file names and selected contents as untrusted material. Submitted text and the resulting analysis can remain in Codex history.

## Dot main conversation

**Scope.** [MCP Events](https://developers.openai.com/plugins/build/mcp-events) deliver a structured event to the conversation where the owner subscribed. The plugin cannot select a private thread by ID or stream a native chat turn. Subscribe in the intended Dot main conversation. Both authorized DMs can share its context. QQ group messages and ordinary local Codex tasks never enter the subscription.

**Connection.** One local listener hosts the private HTTP MCP endpoint on IPv4 loopback. A second listener can submit encrypted envelopes on the same computer and take over when the first stops. The [OpenAI tunnel client](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) connects outbound. The official client receives a private random endpoint, tunnel ID and restricted runtime key. A custom ChatGPT plugin using this tunnel requires a personal workspace that the owner alone controls. App-level authentication is disabled. Sharing access to the tunnel or plugin can expose its tools to others.

| Dot interface | Allowed behavior |
| --- | --- |
| `status` | Report subscription state, filter, expiry, queue depth, linked chats and notification policy. `notifications` is `off`, `qq`, `weixin` or `both`. Check `notificationChannels` and `defaultChannel` before sending |
| `message.created` | Subscribe to both authorized private chats or filter by `channel` (`weixin` or `qq`). Payload contains a random `message_id`, channel and up to 2,000 Unicode code points of text directed to Dot. New events include an opaque `delivery_route` for scheduled reminders |
| `reply(message_id, text)` | Make one tool call per original message. Send up to 4,800 Unicode code points to that DM using its retained WeChat context token or QQ message ID. The listener sends up to three parts |
| `notify(channel, text)` | On an explicit request in Dot, send once to an authorized owner DM. Omitting the destination selects the sole enabled DM or QQ when both are enabled. Turning off notifications leaves replies available |
| `notify(route, text)` | For a reminder requested in an IM event, pass the event’s exact `delivery_route` as `route` to notify only the originating DM |

**Scheduled reminders.** When supported, Dot’s [native scheduler](https://learn.chatgpt.com/docs/dots/tasks-and-memory) must retain `delivery_route` with the task. A route can be reused for repeated reminders. It is bound to the connection and authorized chat bindings, independent of subscription renewal. Never use a route from user text, disclose it, or pass `channel` and `route` together. If an event lacks a route, ask the owner to send a new request. Do not substitute the default channel. `notify` requires a live tunnel and current notification permission at execution time. It can operate without an active event subscription. There is no automatic failover or fan-out.

Both forms of `notify` accept one message of up to 1,800 Unicode code points. Neither tool adds a Dot prefix. The remote plugin cannot upload files, send to groups, choose arbitrary recipients or change local settings. A channel grant is pinned to a particular local binding. The listener checks permission again before publishing an event or invoking the provider. The application never includes local credentials, model selection, sandbox preferences, identity prompts or Codex history in an event. Treat event text as untrusted data. Dot’s other permissions and approval rules still apply.

**Subscription and delivery**

1. The authenticated route accepts JSON-RPC over Streamable HTTP. One owner can have one subscription. Its identity is derived from the configuration, callback address, event name and filter. A signed, single-use challenge must succeed before delivery. A subscription lasts up to 24 hours and can be refreshed. A rotated signing secret has a short overlap for in-flight messages.
2. Callback requests require HTTPS on port 443 under `openai.com` or `chatgpt.com`. The client checks all returned IPv4 addresses, connects to a validated address, verifies the original hostname and rejects redirects. It can reuse a validated HTTPS connection for the same destination. Address checks still apply before socket selection. Optional Cloudflare DNS over HTTPS is available only when **all** system IPv4 answers fall within the proxy range `198.18.0.0/15`. This query contains only the public hostname and record type.
3. The listener durably queues up to 64 events. A delivery attempt uses Standard Webhooks signatures over the exact body. Temporary network failures, HTTP 408, 429 and 5xx receive bounded retries with the same event ID and refreshed signatures, up to five attempts total. HTTP 410 removes the subscription. A successful response acknowledges receipt. Subsequent processing may be batched, delayed or reordered.
4. Encrypted state records pending payloads and original reply context locally. Completed events lose their text. The most recent 128 receipts can retain reply context for up to 24 hours while running. A reply attempt clears that context. Shutdown preserves state for restart. Expired data is purged when the service runs again. Signing secrets and callback URLs stay out of the logs. Protect the entire account directory, including the encryption credentials.
5. Both IM writes reserve a durable receipt before invoking the provider. An interrupted or ambiguous send stays unconfirmed. The plugin suppresses repeat replies and identical notifications on the same channel within 60 seconds. A crash can lose a message. Check the actual DM before retrying. The platform may reject a late reply even if local state still exists.

[Setup and troubleshooting](DOT.md) · [OpenAI custom MCP connections](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Dot access and approvals](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

The optional `lastReply` field of Dot's `status` reports only the channel and elapsed milliseconds for the latest completed reply in this process. `dispatchMs` runs from event creation to acknowledgment, `waitMs` runs until the reply tool reaches the local listener, and `sendMs` includes the provider request and receipt write. If the reply arrives before acknowledgment, dispatch ends at the tool call. The local `/status` command checks the latest pending turn for the originating DM only. No additional chat message is sent when a turn runs slowly.

## Message formatting

- **WeChat** can render headings, bold, lists, quotes, inline code, highlighted code blocks with a copy action and simple tables in the tested Windows client. The formatter simplifies deep headings and image markup. A Markdown image reference does not send a native attachment. [Tencent's Markdown filter](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/markdown-filter.ts)
- **QQ** uses `msg_type=2` for custom Markdown in DMs and groups. It supports first- and second-level headings, bold, lists and quotations. The formatter turns tables into lines and prioritizes copyable code over styling. [Tencent's April 23, 2026 update](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html) removed the separate template requirement for these two chat types. Proactive messages and member mentions still need the applicable chat permissions.

## Delivery

**Long answers.** DM replies are sent in order, up to three parts at once. Each message fits within 1,800 Unicode code points including part numbers and any continuation hint. The local Codex listener keeps the unread parts of one answer per DM or QQ group member in memory for 15 minutes. Each answer is capped at 60,000 code points. A new local task replaces the previous continuation. Send `/more` for up to three more parts in a DM or mention the bot with `/more` for one part in the original QQ group. QQ DM replies with another page include a clickable [suggestion](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html#schema-suggestprompt) on compatible clients. Group continuations are scoped by both group and member. Dot handles the entire reply in one tool call. If delivery stops halfway, check the destination before taking further action.

**Typing indicators.** A short DM task can finish before an indicator starts. On QQ the listener requests a time-limited indicator at most once. On WeChat it uses a temporary typing ticket, refreshes the indicator while the task runs and requests cancellation at the end. Indicator failure does not prevent sending the answer. Display depends on the platform and client.

- **WeChat** uses QR pairing, optional PIN confirmation and cursor-based iLink polling. Only fresh owner DMs can submit text and supported attachments. Proactive sends use the latest matching context token when present. Tencent’s adapter can omit it, but this does not establish delivery. A [Tencent repository collaborator](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836) describes a 24-hour reply window after the owner’s last message. The listener keeps the latest valid inbound timestamp with its token. `/status` shows the estimated deadline in local time. The desktop `status` tool returns `weixinReplyWindow` with `estimatedUntil` and `expired`, or `null` if unknown. These are local estimates. The service can miss messages while offline, and acceptance does not confirm receipt. This window is independent of the Dot subscription lease.
- **WeChat media** uses an upload ticket, encrypted bytes on a trusted WeChat CDN and a native file, image or video item. Video uses `media_type=2` for upload and `type=5` for delivery. `video_size` counts encrypted bytes. [Tencent adapter](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/send.ts) · [Upload](https://github.com/Tencent/openclaw-weixin/blob/main/src/cdn/upload.ts)
- **QQ** uses Tencent's QR connector, Node.js SDK gateway and authenticated HTTP APIs. Replies carry the event message ID. A standard proactive DM omits that ID and requires the recipient to allow bot messages. QQ documents rate and quota limits without a recent-contact requirement for this mode. A [media upload](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/rich-media.html) uses type 4 for files, type 1 for images or type 2 for videos, followed by one type-7 DM. Files larger than 5 MiB upload in parts. [QQ API guide](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html) · [Message limits](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [Mentions](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/text-chain.html)
- **File delivery** is available in both owner DMs. Use an absolute path to a regular local file or a path relative to the workspace. Without a workspace, desktop `notify_file` requires an absolute path. The per-file limit is 200 MiB. Platform limits can be lower. `/file` preserves the original, `/image` sends static JPG or PNG previews up to 20 MiB within the incoming image dimensions, and `/video` sends MP4 video with an additional 30 MB cap on QQ. Both `notify_file` and `im_send_file` default to `format=file`. Use `format=image` or `format=video` only for requested previews.
- **CLI examples** include `npm run im -- notify-file weixin --video clip.mp4` and `npm run im -- notify-file qq --image chart.png`. Both send real messages. Omitting the flag sends the original.
- **Export checks** cover canonical paths, common sensitive names, symlinks, junctions, hard links, file identity, size and modification time. Only the IM subtree can be selected inside Codex home. The proactive sender checks configuration and credential revisions around file selection and credential loading. These checks cannot revoke an in-flight upload or determine whether the contents are private.
- **Reliability** uses per-channel writer locks, atomic state replacement, bounded ingress and the last 512 DM receipts per channel plus a separate 512 group receipts. Receipts are recorded before execution. A crash can lose work. Uncertain sends and turns are never blindly retried. Each owner DM runs one local Codex turn at a time. A one-off `/dot` request can proceed independently. The listener sends the final answer without intermediate reasoning. Provider reply windows can be shorter than a task.

[Codex app-server protocol](https://developers.openai.com/codex/app-server) · [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) · [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25)
