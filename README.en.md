<p align="center"><img src="docs/hero.svg" width="100%" alt="Codex IM · WeChat + QQ"></p>
<h3 align="center">Start a Codex task from your phone. Get the result in WeChat or QQ.</h3>
<p align="center">
  <a href="https://github.com/dawn2766/codex-im/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/dawn2766/codex-im?color=087b76"></a>
  <a href="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-087b76"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b>　│　<a href="#quick-start">Quick start</a> · <a href="#dot-main-conversation">Dot</a> · <a href="#commands">Commands</a> · <a href="#scheduled-tasks-and-reminders">Schedules</a> · <a href="#notifications-and-attachments">Notifications</a> · <a href="#qq-groups">QQ groups</a></p>

**Codex IM** lets you work with local Codex in a WeChat or QQ DM. While it drafts a report, send “Add a budget column.” Reply to questions with a number or text. To schedule a task, try “Every Friday at 17:00 prepare the weekly report.” You can also use `/dot` to reach the same Dot main conversation. Your computer makes outbound connections. No public port is needed.

**New in 0.17.3** Review the latest local Codex request in your paired WeChat or QQ DM, then send `Approve` or `Deny` on its own. [Release notes in Chinese](docs/release-v0.17.3.md)

## Quick start

Use a working local Codex installation with `codex plugin` support, Git, and [Node.js 22.16+](https://nodejs.org/) with npm.

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

These commands track the default branch. To pin a version, append [`--ref v0.17.3`](https://github.com/dawn2766/codex-im/releases/tag/v0.17.3) to the first command. Already installed? See [updates and migration](#migration).

1. In a fresh local Codex conversation, say **“Open Codex IM settings.”** First launch installs missing pinned SDKs from npm. The private settings page opens in your default browser. Select **English** in the sidebar. On narrow screens, open the menu first.
2. Open **Connections** and scan a QR code to pair your WeChat or QQ. You can also bind an existing QQ bot. Enter credentials and PINs only in the local settings page.
3. Check **Private chats** before you start. **Your own DMs default to full access.** Confirm the directory under **Workspace**. For QQ, also check the separate reply and permission settings under **Groups → QQ**. In **Connections**, start the listener and DM the bot `/status`.

**Keep your computer online and awake.** Closing settings leaves active listeners running. Start each account manually the first time.

**Reopen [local settings](http://127.0.0.1:3913/)** while the manager is running. If the port is taken, open settings from Codex and copy the temporary address under **Service & logs**. The page requires no login. Other users and programs on this computer can access it. The default local task timeout is 60 minutes. Change it under **Workspace**.

**New Windows installations follow Codex by default.** Reopening the Codex desktop app restores enrolled listeners. Quitting the app stops the background manager. For reminders, Dot or reception while Codex is closed, select **Service & logs → Startup → Start at Windows sign-in**. You can also select **Start manually**. Updates keep your existing choice. [Startup modes](docs/windows-install.md#resuming-at-windows-sign-in)

<img src="plugins/codex-im/assets/control-room.png" width="100%" alt="Connections with both WeChat and QQ listening, Dot status, workspace and quick commands">

The default workspace is `$CODEX_HOME/im` or `~/.codex/im`. No checkout is required. To work on a project, select its directory. A blank workspace enables send-only mode. Changing workspace releases the old thread binding and leaves history in Codex.

### Migration

<details>
<summary><b>Migrate from 0.4.0</b></summary>

1. Let pending tasks finish. Disable Windows login startup, quit the old background manager and stop any separate CLI listeners. On Windows, check shortcut properties for the old app path. Unpin old shortcuts and remove only the desktop and Start menu links that point to that installation.
2. Run `codex plugin list --json` and `codex plugin marketplace list --json`. Identify the old installation by version and source. Record the full plugin ID and the marketplace name. The part before `@` is the old default private directory name under `%LOCALAPPDATA%`, `$XDG_CONFIG_HOME` or `~/.config`. If you only installed the Windows companion, use the directory name between `Programs` and `app`. Check your custom location if you chose one.
3. Keep a backup. On the same computer and OS account, copy only the existing `config.json`, `qq.auth.json`, `qq.state.json`, `weixin.auth.json` and `weixin.state.json` to an **empty** private directory. Use `%LOCALAPPDATA%\codex-im` on Windows or `$XDG_CONFIG_HOME/codex-im` (default `~/.config/codex-im`) elsewhere. Restrict access to your user. Never overwrite or merge bindings. For a custom location set `CODEX_IM_HOME`. For a QQ secret supplied through the environment, use `CODEX_IM_QQ_SECRET`.
4. If the old native plugin is installed, substitute the recorded values in `codex plugin remove "OLD_PLUGIN@OLD_MARKETPLACE"` and `codex plugin marketplace remove "OLD_MARKETPLACE"`. Only remove a marketplace dedicated to the old plugin.
5. Follow [Quick start](#quick-start) and reinstall the optional [Windows companion](docs/windows-install.md) if needed. Verify the account, workspace, DM permissions and group settings before starting the listener. Check `/status` and `/config` by DM. Choose your preferred startup mode. For earlier versions, pair again if the data format is uncertain.

</details>

<details>
<summary><b>Future updates and other installation options</b></summary>

Wait for active tasks to finish. If you move the installation, select **Start manually** first to remove the old startup entry. Stop the background service under **Service & logs**. If your marketplace tracks the default branch, run these commands.

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

A pinned marketplace keeps its original tag during upgrades. To switch to **0.17.3**, run the following commands.

```sh
codex plugin marketplace remove codex-im-labs
codex plugin marketplace add dawn2766/codex-im --ref v0.17.3
codex plugin add codex-im@codex-im-labs
```

**On Windows, if you use only the native plugin, open settings once from a fresh Codex conversation after upgrading.** This points automatic startup to the new plugin location. Start the desired listeners. Review your startup mode. If Dot still shows the old reply limit, refresh the tools in your personal ChatGPT plugin and paste the new subscription instruction into the original conversation.

- Download the [standalone local marketplace](https://github.com/dawn2766/codex-im/releases/download/v0.17.3/Codex-IM-Marketplace-0.17.3.zip). Extract it to a stable folder, add that absolute path as the marketplace and install the same plugin ID.
- The [Windows companion](docs/windows-install.md) provides standalone access without creating desktop or Start menu shortcuts. Upgrade it too if previously installed.
- `codex plugin remove` clears the Codex plugin cache only. Follow the [complete removal steps](docs/windows-install.md#complete-removal) to remove private data, the Windows companion and sign-in entries.
- For development, run `npm ci --ignore-scripts` followed by `npm run im -- settings`. Terminal-only setup uses `npm run im -- setup`, then `npm run im -- listen qq` (use `weixin` for WeChat).

</details>

## Dot main conversation

**Both of your DMs can reach the same Dot conversation. Replies go back to the DM that asked.** Send `/dot What should I prepare for tomorrow’s meeting?` to try it once. Use `/engine dot` for ongoing conversation and `/engine codex` to return to local work.

### Connect once

1. **Tunnel and private chats.** Pair WeChat or QQ and stop both listeners. Open **Dot main conversation** and expand **Tunnel and private chats**. Enter your [OpenAI tunnel ID](https://platform.openai.com/settings/organization/tunnels) and a [restricted API key](https://platform.openai.com/settings/organization/api-keys) from the same organization. Grant only **Tunnels Read / Use**. Select the DMs that may contact Dot and the channels allowed to receive notifications. Save and start their listeners under **Connections**.
2. **ChatGPT plugin and subscription.** This section opens when the status reads **Tunnel online · Awaiting subscription**. In [ChatGPT Plugins](https://chatgpt.com/plugins), add a custom MCP plugin named **Codex IM**, choose the same tunnel and select **No authentication**. Use your personal workspace only. Never share the plugin or put the key in a prompt. Access to the tunnel can grant access to its tools.
3. **Confirm the subscription.** Select **Copy instruction** in local settings and paste it into the Dot conversation you want to continue. Once **Subscribed**, check the authorized chats, notifications and reminder destinations, then try `/dot Hello` in a DM.

<img src="docs/dot.png" width="100%" alt="Subscribed Dot conversation showing authorized chats, notification destinations, DM reminders and commands to copy">

### Notifications and reminders

**In the Dot main conversation**, specify where to send the result. With both destinations enabled, an unspecified notification goes to QQ. Each send targets one DM. A failure never triggers a switch.

> When you finish, use Codex IM to send the summary once to my WeChat DM.

> Schedule a one-time task for 9 AM Beijing time tomorrow. Use Codex IM to send “Pack your passport” once to my WeChat DM and once to my QQ DM. Confirm the time and both destinations.

**To test a scheduled reminder in each app**, enable notifications for both DMs and keep the listeners and tunnel online. Send one request in each chat. A reminder requested in WeChat returns only to WeChat, even when QQ is the default.

| Where to send it | Message to the bot |
| --- | --- |
| WeChat DM | `/dot In two minutes, use Codex IM to send “WeChat test” once to this chat only. First confirm whether you saved the task, the time and the time zone.` |
| QQ DM | `/dot In two minutes, use Codex IM to send “QQ test” once to this chat only. First confirm whether you saved the task, the time and the time zone.` |

Check the confirmation first, then look for a separate test message in each DM. Dot needs access to the plugin when the task runs. Delivery can take a little longer. Review or cancel [Dot tasks](https://learn.chatgpt.com/docs/dots/tasks-and-memory) in the main conversation. To see local tasks, send `/engine codex` and then `List tasks`.

Dot processes text events asynchronously and may request approval. A question can contain up to 2,000 Unicode code points, a reply 4,800 and a notification 1,800. Replies and notifications no longer carry a “Dot · ” prefix. Events include a random message ID, channel and delivery reference for the DM. Local Codex history, permissions and identity prompts stay separate. [WeChat and QQ live checks by version](docs/QUALITY.md#live-checks)

### Availability and troubleshooting

- Your personal workspace must have Dot, custom MCP plugins and events. Link the tunnel to that workspace. If the account lacks these controls, keep using local Codex. The GitHub marketplace install alone cannot create a ChatGPT subscription.
- On Windows x64 the first connection downloads and verifies the [official tunnel client](https://github.com/openai/tunnel-client/releases/tag/v0.0.23). On macOS or Linux, install a compatible official client in a trusted directory on PATH. Keep the computer awake and the relevant listeners running.
- **Awaiting subscription** means the tunnel is online. Check that ChatGPT lists `message.created` and that Dot subscribed in the intended conversation. Reauthorize after changing a paired account. **Connection issue** calls for checking the organization, key permissions and proxy settings. Optional Cloudflare DNS fallback only applies to proxy-generated 198.18.0.0/15 addresses.
- If a reply is missing, check Dot’s activity, pending approvals and the original chat. Do not automatically retry uncertain sends. To disconnect, cancel any unwanted schedules, stop monitoring in Dot, restore Codex as the default, stop both listeners, disconnect locally and revoke the API key on the platform.

[Transport and privacy](docs/PROTOCOL.md#dot-main-conversation) · [Detailed guide in Chinese](docs/DOT.md)

## Commands

Under **Private chats**, choose Codex or Dot separately for WeChat and QQ. For Codex, load the available models or enter an ID. Changing the model, reasoning level, permission ceiling or identity prompt resets command overrides for that DM.

**Model providers.** Leave model and reasoning blank to follow local Codex settings. You can enter a third-party model ID even if the picker omits it. Changing the provider ID starts a fresh automatic conversation and keeps the previous history in Codex. [Provider changes and sign-in](docs/PROTOCOL.md#model-providers)

<img src="plugins/codex-im/assets/settings.png" width="100%" alt="Private chats with WeChat and QQ tabs, default chat, local model, reasoning effort, permission limit and identity prompt">

Open **Commands**, search by command or description, then click a result to copy it. Add any arguments before sending it in WeChat or QQ. You can also DM the bot `/help`.

| Command | Effect |
| --- | --- |
| `/help`, `/status`, `/config` | Inspect commands, current work and effective settings. `/status` checks proactive messaging permission on QQ and estimates when WeChat’s 24-hour reply window ends |
| `/tools` | Check local Codex capabilities and loaded MCP servers |
| `/more` | Read up to three more parts of the latest local Codex reply |
| `/dot message` | Send one question to Dot without switching the default destination |
| `/engine`, `/engine dot`, `/engine codex` | Check the current and default chat or switch subsequent messages. Use `/engine default` to restore the local default |
| `/new`, `/stop` | Start a new local thread unless pinned, or interrupt a task or upload. Already sent messages stay delivered. Manage Dot tasks in the main conversation |
| `/model`, `/model ID` | List available models or switch to an ID |
| `/effort`, `/effort high` | List reasoning levels for the model or select a level |
| `/permission read`, `/permission write`, `/permission full` | Change access within the local ceiling. Elevating to full requires `/permission full confirm` within 60 seconds |
| `/prompt Answer in three lines` | Set a Codex identity prompt. Use `/prompt` to check whether one is set, `/prompt clear` to remove it or `/prompt default` to restore the local value |
| `/reset` | Restore local model, reasoning and identity defaults while retaining current access |
| `/file weekly.pdf` | Send one local file to your DM in Codex mode. Use an absolute path or a path relative to the workspace |
| `/image chart.png` | Send a static JPG or PNG as a native image |
| `/video clip.mp4` | Send a native MP4 video. QQ limits this to 30 MB |

Switch to `/engine codex` before changing the model, reasoning, permissions or identity prompt. The prompt travels as a separate user input block on each local DM turn. Clearing it stops future injection. Earlier messages remain in Codex. Changing local preferences does not change Dot’s settings.

**Your WeChat and QQ DMs default to full access.** Codex can run commands, use the network and change files outside the workspace without per-command approval. Only pair an account you control. To restrict access, select **Read only** or **Workspace write** under **Private chats**. Updates keep explicitly saved permissions. Other configured tools may have separate privileges.

**While local Codex is working**, type “Add a budget column” or “Where did the data come from?” in the same DM from the same account. Updates apply only to this turn, with no automatic retries. A pending question takes your message as an answer. During approval, ordinary text cannot approve or update the task. Use standalone typed messages throughout. Quotes, forwards, voice, attachments, scheduled tasks and groups are excluded.

### Answer and approve from your phone

Local Codex sends follow-up questions directly to the WeChat or QQ DM you’re using. **Reply in the same chat with the option number or your answer.** Send `2` to choose the second format or `Engineering` when asked who will read the report. Use a standalone text message. No extra command is needed.

| To | Send |
| --- | --- |
| Review the current request | `Show request` |
| Skip the question set | `Skip` |
| Approve an action | Review the latest request and its scope, then send `Approve` on its own |
| Decline an action | `Deny` |
| Interrupt the current local task | `/stop` |

Questions and approvals have no separate countdown. The wait ends if the task finishes or is cancelled, the request is withdrawn or the connection closes. The overall task time limit still applies.

**Your reply applies to the currently pending request.** `Approve` and `Deny` are case-insensitive. The listener filters duplicate deliveries. Sending `Approve` again creates a new message that could approve a different action. If unsure, send `Show request` first. A command or patch approval applies once. Extra permissions can last until the turn ends. Ordinary commands run directly under full access. [Approval details](docs/PROTOCOL.md#questions-and-approvals-in-private-chat)

**From desktop Codex**, keep the target DM idle. Try “Use Codex IM to ask me on WeChat who will read this report. Wait for my answer before drafting.” For a yes-or-no decision, send `Approve` or `Deny` on its own. Host permissions, app approvals and Dot approvals stay in their own interfaces.

**Available tools.** Send `/tools` in a local Codex DM to check native command and file tools and configured MCP services. Dot uses its own tools. [Tool availability](docs/PROTOCOL.md#interactive-im-tools)

**Voice and quotes.** QQ and WeChat DMs and QQ group mentions can include the transcript or quoted text supplied by the platform. If the platform omits the transcript, send text instead. Quotes serve as reference material. Type slash commands separately. Only owner DMs are supported on WeChat.

**Reading long replies.** Codex and Dot automatically send up to three parts per DM reply, each at most 1,800 Unicode code points. For longer local Codex answers, send `/more` or tap the suggestion in supported QQ DM clients. The listener keeps up to 60,000 code points per answer in memory for 15 minutes. Restarting clears unread parts. A typing indicator may appear on supported clients.

**Reading code and tables.** In a Windows WeChat check, headings, bold, lists, quotes, inline code, highlighted code blocks with a copy button and simple tables rendered natively. QQ supports two heading levels, bold, lists and quotes. The plugin turns tables into readable lines and favors copyable source code in QQ. Other clients may display these differently. [Formatting details](docs/PROTOCOL.md#message-formatting)

## Scheduled tasks and reminders

Tell local Codex when and what to do in a WeChat or QQ DM. In a QQ group, mention the bot first. If you use Dot, send `/engine codex` to manage local tasks. Manage Dot reminders in the Dot main conversation.

| To | Send |
| --- | --- |
| Get a text reminder | `Remind me to drink water in one minute` |
| Run a recurring Codex task | `Every Friday at 17:00 prepare the weekly report` |
| Check your schedule | `List tasks` |
| Change the time and keep the weekly schedule | `Move weekly report to 16:00` |
| Cancel the task | `Cancel weekly report` |

If several tasks match, the bot lists them. Use the position shown in the latest list in this chat, for example `Cancel #2` or `Move #2 to 16:00`.

**Tasks use your computer’s clock and return to the original chat.** Keep the listener running. Each group member manages only their own tasks. Everyone in the group sees the results. Daily and weekly QQ schedules need proactive messaging permission. WeChat has a 24-hour reply window. [Repeat counts, permissions and delivery](docs/PROTOCOL.md#local-im-schedules)

## Notifications and attachments

Tell desktop Codex when to send the result and where it should go. Try **“When the tests finish, use Codex IM to send the pass count and first failure to my QQ DM.”**

**Prefer QQ for long-running tasks.** Enable proactive messaging on the bot’s profile. [QQ’s standard DM rules](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) do not require recent interaction. Permissions, rate limits and quotas still apply.

**WeChat has a 24-hour reply window** after your last DM to the bot, according to a [Tencent repository collaborator](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836). Codex and Dot alerts may go undelivered after that. Start the WeChat listener and DM the bot `/status` to renew contact. Leaving the computer online does not extend the window.

For an automation created in the Codex desktop app, include the destination in the task itself, such as “Every Friday at 5 PM, use Codex IM to send this week’s test summary to my QQ DM.” The automation needs access to the local plugin at run time. Desktop notifications and attachments default to QQ if the channel is omitted. An interrupted task or a pending approval can prevent delivery. The plugin never switches channels automatically.

### From your phone to Codex

In a paired QQ or WeChat DM, switch to `/engine codex`. In a QQ group, select the bot from the @ menu. Send attachments alone for a summary or add a question such as “Which error in this screenshot should I fix first?” Dot accepts only text.

**In WeChat, send two screenshots, then ask “What changed?”** Within three seconds of the first attachment, local Codex can combine more attachments and one typed or transcribed question into a single turn. This works automatically. Slash commands stay separate.

You can also quote a passage or an attachment if WeChat includes the source text or media. Attachments in the new message take priority over quoted media.

| Local Codex chat | Per batch | Accepted attachments |
| --- | --- | --- |
| WeChat and QQ DMs | 9 files totaling 200 MiB | Static images, MP4 video, UTF-8 text and source code, PDF, DOCX, XLSX and PPTX |
| QQ group mentions | 9 files totaling 50 MiB | Static images and up to 64 KiB of text combined. Full access also permits documents and larger text files. Video is limited to DMs |

Each batch shares a five-minute download timeout. Codex receives a temporary path for videos. Frame analysis depends on available local tools and permissions. The listener cleans up temporary files after the turn. Text and analysis may remain in Codex history. [Formats, dimensions and permissions](docs/PROTOCOL.md#incoming-attachments)

### From the computer to your phone

In a local Codex DM, send `/file D:\reports\weekly.pdf` to get the original. **You can request a regular file from any local folder.** Relative paths such as `/file reports/weekly.pdf` start in the workspace. If you have no workspace, use an absolute path from desktop Codex.

You can also ask desktop Codex directly. Try “After the tests finish, write the results to `test-results.txt` and use Codex IM to send that file to my QQ DM.” The Dot connection handles text only.

- **Original files** can be up to 200 MiB each. Platforms may impose lower limits. QQ uploads large files in parts and delivers one attachment.
- **Image previews** use `/image chart.png` for static JPG or PNG files up to 20 MiB.
- **Video messages** use `/video clip.mp4`. QQ also has a 30 MB limit.

The plugin checks for credential files, private state and special files. Review the contents for sensitive information before sending. Verify receipt in the destination chat. [Transfer details](docs/PROTOCOL.md#delivery)

## QQ groups

Invite a group-capable bot and start the QQ listener. Under **Groups → QQ**, check **Reply to group mentions**. New installations enable replies by default. If QQ was already paired before this switch was introduced, turn it on explicitly after upgrading. Anyone in a group with the bot can then select it from QQ’s @ menu and ask a question.

**All QQ groups share one group identity prompt.** Under **Groups → QQ**, try “You are our technical lead. Recommend a solution and list open questions.” It takes effect on the next group reply or scheduled Codex task. Clear and save to remove it. WeChat supports owner DMs only.

**The reply switch and group permissions apply to all members of every group the bot joins.** Replies are public within the group. Each person has a separate conversation per group. Members share the group’s text directory. Incoming attachments are temporary. Group permissions are independent of DM permissions. Mention the bot with `/permission` to inspect them. Only the local owner can change them in settings.

- **Workspace read & write** is the default. Members can list, read and write UTF-8 text files up to 1 MiB each under `qq-groups/<group key>/` in the workspace. Read-only mode permits listing and reading. Neither mode offers a shell.
- **Full access** requires local confirmation. **Every group member can ask Codex to run commands, use the network and modify files outside the workspace.** Enable this only if you trust every member of every group the bot joins.

Mention the bot with `/status` to check the group’s proactive messaging switch, `/tools` to inspect available capabilities, `/more` to continue or `/new` to start fresh. For [scheduled tasks](#scheduled-tasks-and-reminders), keep QQ reception and group replies enabled.

**For a proactive post**, give local Codex a saved group alias or the group OpenID. No local switch, registration or recent activity is required. To mention one person, explicitly specify their member OpenID for that group. The group owner must allow proactive posts in QQ. If `/status` still shows them as disabled, have the owner open the group’s member list in mobile QQ, select the bot and check the group-specific permission in the top-right settings. Platform limits can still block delivery. WeChat supports DMs only. [Detailed QQ setup in Chinese](docs/QQ.md)

Under **Recent activity**, copy a group OpenID or expand **Last sender** to check the member OpenID. This list shows up to 32 groups from the last 24 hours. For frequent destinations, select **Set alias** and save. Alias changes take effect immediately. To block proactive posts, the group owner can revoke permission in QQ.

[Configuration](docs/CONFIG.md) · [Protocol](docs/PROTOCOL.md) · [Testing](docs/QUALITY.md) · [Distribution](docs/DISTRIBUTION.md) · [Issues](https://github.com/dawn2766/codex-im/issues)

[Plugin icon (PNG)](plugins/codex-im/assets/codex-im-69ceac2d.png) · [Logo (SVG)](plugins/codex-im/assets/codex-im.svg)

Thanks to [dsh-im](https://github.com/xmanrui/dsh-im) for inspiring the multi-channel setup. Codex IM is an independent community project, unaffiliated with OpenAI or Tencent. [MIT license](LICENSE). Third-party packages retain their respective licenses.
