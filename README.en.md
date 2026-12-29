<p align="center"><img src="docs/hero.svg" width="100%" alt="Codex IM · WeChat + QQ"></p>
<h3 align="center">Start a Codex task from your phone. Get the result in WeChat or QQ.</h3>
<p align="center">
  <a href="https://github.com/dawn2766/codex-im/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/dawn2766/codex-im?color=087b76"></a>
  <a href="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-087b76"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b>　│　<a href="#quick-start">Quick start</a> · <a href="#dot-main-conversation">Dot</a> · <a href="#commands">Commands</a> · <a href="#scheduled-tasks-and-reminders">Schedules</a> · <a href="#notifications-and-attachments">Notifications</a> · <a href="#qq-groups">QQ groups</a></p>

**Codex IM** connects your local Codex installation to WeChat and QQ. Ask Codex to review a project, send `/dot` with a question to your Dot main conversation, or collaborate on files and schedule tasks in a QQ group. Your computer makes outbound connections. No public port is needed.

## Quick start

Use a working local Codex installation with `codex plugin` support, Git, and [Node.js 22.16+](https://nodejs.org/) with npm.

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

These commands track the default branch. To pin a version, append `--ref` and the [release tag](https://github.com/dawn2766/codex-im/releases) to the first command. Already installed? See [updates and migration](#migration).

1. In a fresh local Codex conversation, say **“Open Codex IM settings.”** First launch installs missing pinned SDKs from npm. The private settings page opens in your default browser. Select **English** in the sidebar. On narrow screens, open the menu first.
2. Open **Connections** and scan a QR code to pair your WeChat or QQ. You can also bind an existing QQ bot. Enter credentials and PINs only in the local settings page.
3. Check permissions under **Private chats** and confirm the directory under **Workspace & files**. For QQ, also review replies and permissions under **Groups → QQ**. In **Connections**, start the listener and DM the bot `/status`.

**Keep your computer online and awake.** Closing settings leaves active listeners running. Start each account manually the first time.

**Reopen [local settings](http://127.0.0.1:3913/)** while the manager is running. If the port is taken, open settings from Codex and copy the temporary address under **Service & logs**. The page requires no login. Other users and programs on this computer can access it. The default local task timeout is 60 minutes. Change it under **Workspace & files**.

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
5. Follow [Quick start](#quick-start) and reinstall the optional [Windows companion](docs/windows-install.md) if needed. Verify the account, workspace, permissions and export directory before starting the listener. Check `/status` and `/config` by DM. Choose your preferred startup mode and pin the new shortcut if desired. For earlier versions, pair again if the data format is uncertain.

</details>

<details>
<summary><b>Future updates and other installation options</b></summary>

Wait for active tasks to finish. If you move the installation, select **Start manually** first to remove the old startup entry. Stop the background service under **Service & logs**. If your marketplace tracks the default branch, run these commands.

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

A pinned marketplace keeps its original tag during upgrades. To switch to **0.16.0**, run the following commands.

```sh
codex plugin marketplace remove codex-im-labs
codex plugin marketplace add dawn2766/codex-im --ref v0.16.0
codex plugin add codex-im@codex-im-labs
```

**On Windows, if you use only the native plugin, open settings once from a fresh Codex conversation after upgrading.** This points automatic startup to the new plugin location. Start the desired listeners. Review your startup mode. If Dot still shows the old reply limit, refresh the tools in your personal ChatGPT plugin and paste the new subscription instruction into the original conversation.

- [Release ZIPs](https://github.com/dawn2766/codex-im/releases/latest) include a standalone local marketplace. Extract it to a stable folder, add that absolute path as the marketplace and install the same plugin ID.
- The [Windows companion](docs/windows-install.md) provides optional shortcuts. Upgrade it too if previously installed.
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

Check the confirmation first, then look for a separate test message in each DM. Dot needs access to the plugin when the task runs. Delivery can take a little longer. Review or cancel [Dot tasks](https://learn.chatgpt.com/docs/dots/tasks-and-memory) in the main conversation. `/jobs` lists local tasks only.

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
| `/pending`, `/answer ID 2` | Review a pending request or reply with a choice number or text |
| `/approve ID`, `/deny ID` | Approve the displayed action, decline it or skip a question |
| `/more` | Read up to three more parts of the latest local Codex reply |
| `/dot message` | Send one question to Dot without switching the default destination |
| `/engine`, `/engine dot`, `/engine codex` | Check the current and default chat or switch subsequent messages. Use `/engine default` to restore the local default |
| `/new`, `/stop` | Start a new local thread unless pinned, or interrupt a task or upload. Already sent messages stay delivered. Manage Dot tasks in the main conversation |
| `/model`, `/model ID` | List available models or switch to an ID |
| `/effort`, `/effort high` | List reasoning levels for the model or select a level |
| `/permission read`, `/permission write`, `/permission full` | Change access within the local ceiling. Elevating to full requires `/permission full confirm` within 60 seconds |
| `/prompt Answer in three lines` | Set a Codex identity prompt. Use `/prompt` to check whether one is set, `/prompt clear` to remove it or `/prompt default` to restore the local value |
| `/reset` | Restore local model, reasoning and identity defaults while retaining current access |
| `/file weekly.pdf` | Send one file from the approved local export directory to your DM in Codex mode |
| `/image chart.png` | Send a JPG or PNG from the same folder as a native image in Codex mode |
| `/video clip.mp4` | Send a native MP4 video from the same folder in Codex mode. QQ limits this to 30 MB |

Switch to `/engine codex` before changing the model, reasoning, permissions or identity prompt. The prompt travels as a separate user input block on each local DM turn. Clearing it stops future injection. Earlier messages remain in Codex. Changing local preferences does not change Dot’s settings.

New installations start read-only. **Full access disables Codex sandboxing and command approval. It permits network access and changes outside the workspace.** Use only with your trusted personal account. Other configured tools may have separate privileges.

### Answer and approve from your phone

Local plugin **0.16.0** supports interactive questions in paired WeChat and QQ DMs. Start the listener and send `/engine codex`. Replace each sample ID with the six digits in the current message.

| Scenario | What to send |
| --- | --- |
| Codex asks for a report format | If PDF is option 2, send `/answer 637241 2`. When custom text is allowed, try `/answer 637241 Plain text` |
| Codex requests a file change | Review the paths and full patch. Send `/approve 283156` to allow it once or `/deny 283156` to decline |
| You lost the ID or want to stop | Review with `/pending`, skip with `/deny ID` or interrupt the local task with `/stop` |

**Questions work by default.** Approvals start off. Under **Private chats**, select WeChat or QQ, choose Codex as the default, enable **Allow approvals for local actions in this chat**, save and confirm. Pairing a replacement account clears its grant. A command or patch approval applies once. An explicit turn-scoped network or file grant may exceed the sandbox until the turn ends. Ordinary commands already run without approval under full access.

**From desktop Codex**, keep the target DM idle. Try “Use Codex IM to ask me on WeChat who will read this report. Wait for my answer before drafting.” Or “Ask me on QQ to confirm the second headline. Keep the original unless I approve.” The `ask_owner` tool returns the answer or decision. Only its confirmation mode requires the channel’s approval switch. Host permissions, app approvals and Dot approvals stay in their own interfaces.

Type a standalone reply in the original DM within five minutes. A plain “yes”, voice message, quote, attachment, group reply or expired ID cannot approve anything. Keep credentials out of chat. [Supported requests](docs/PROTOCOL.md#questions-and-approvals-in-private-chat)

**Available tools.** Local Codex DMs retain native command and file tools plus configured MCP servers. Access depends on permissions, network policy and sign-in. Try “What time is it, and which tools can you use?” or “Send report.pdf from my export folder.” File export requires local authorization. Dot uses its own tools. [Tool availability](docs/PROTOCOL.md#interactive-im-tools)

**Voice and quotes.** QQ and WeChat DMs and QQ group mentions can include the transcript or quoted text supplied by the platform. If the platform omits the transcript, send text instead. Quotes serve as reference material. Type slash commands separately. Only owner DMs are supported on WeChat.

**Reading long replies.** Codex and Dot automatically send up to three parts per DM reply, each at most 1,800 Unicode code points. For longer local Codex answers, send `/more` or tap the suggestion in supported QQ DM clients. The listener keeps up to 60,000 code points per answer in memory for 15 minutes. Restarting clears unread parts. A typing indicator may appear on supported clients.

**Reading code and tables.** In a Windows WeChat check, headings, bold, lists, quotes, inline code, highlighted code blocks with a copy button and simple tables rendered natively. QQ supports two heading levels, bold, lists and quotes. The plugin turns tables into readable lines and favors copyable source code in QQ. Other clients may display these differently. [Formatting details](docs/PROTOCOL.md#message-formatting)

## Scheduled tasks and reminders

In a WeChat or QQ DM with local Codex, try “Schedule a summary of progress.md every Friday at 5 PM.” Ask “What’s scheduled?”, “Reschedule the report for 4 PM” or “Cancel the report.” In QQ groups, mention the bot first. Codex uses `im_schedule` to manage your jobs. Natural-language requests get a short confirmation. Slash commands also return an ID. Check the six-digit ID, time and text with `/jobs` in the same chat.

| Send | What happens |
| --- | --- |
| `/remind 1m Drink water` | Send text in a minute without a model call |
| `/schedule every 1m 3 Tell a joke` | Ask Codex to tell one joke at minutes 1, 2 and 3 |
| `/remind every 1m 3 Drink water` | Send “Drink water” once a minute, three times |
| `/schedule 18:00 Review the plan` | Ask Codex to work once at the next 18:00 |
| `/remind 2030-05-01 08:30 Pack passport` | Send on a specific date |
| `/schedule daily 09:00 List today's tasks` | Run every morning at 09:00 |
| `/schedule weekly 5 17:00 Write a report` | Run every Friday at 17:00 |
| `/jobs`, `/edit 123456 18:00 [new text]`, `/cancel 123456` | List, update or cancel. Use the actual ID. Omit the new text to keep the original |

**For a fixed number of runs**, use `every INTERVAL COUNT` with `/schedule`, `/remind` or `/edit`. Choose 1–32 runs at least 10 seconds apart. The first run follows one full interval. The whole series shares one ID. Use `/jobs` to see how many runs remain or `/cancel` to cancel the rest.

**Results return only to the originating chat.** WeChat and QQ DMs have separate lists. Group members manage only their own jobs in that group, and everyone sees the results. In Dot mode, natural language goes to Dot’s scheduler. These slash commands still manage local jobs.

Keep the listener running. It uses your computer’s clock. Text reminders can go out while a scheduled model task is running. Future jobs survive restarts. Missed occurrences are skipped. Changing permissions or workspace invalidates affected jobs. Scheduled tasks cannot create more jobs. Keep sensitive information out of job text. WeChat’s 24-hour window applies.

In QQ DMs and groups, tasks and reminders can reply to the creation or edit message for 1–3 runs if the last is due within 55 minutes of that message. Leave time for Codex to finish. Longer schedules, more runs and all daily or weekly schedules need permission for proactive posts. Check with `/status`. A QQ DM typing indicator may leave room for just two results. For three runs, use a direct command such as `/schedule every 1m 3 Tell a joke`. [Scheduling details](docs/PROTOCOL.md#local-im-schedules)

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

Each batch shares a five-minute download timeout. Codex receives a temporary path for videos. Frame analysis depends on available local tools and permissions. File export can stay off. The listener cleans up temporary files after the turn. Text and analysis may remain in Codex history. [Formats, dimensions and permissions](docs/PROTOCOL.md#incoming-attachments)

### From the computer to your phone

File export is off by default. Enable it under **Workspace & files** and choose a dedicated export folder. New installations default to **200 MiB per file** for QQ and WeChat, adjustable from 1 to 200 MiB. Updates keep the old limit. Large QQ files upload in parts as one attachment. Platform limits may be lower. Check the destination before retrying.

**Send an original file from desktop Codex.** You can start the transfer on your computer without sending `/file` from your phone. The Dot connection handles text only. Try either request in desktop Codex.

> Use Codex IM to send the original `reports/weekly.pdf` from my export folder to my WeChat DM once.

> When the tests finish, write the pass count and failed test names to `test-results.txt` in my export folder. Use Codex IM to send that file to my QQ DM.

For a quick check, put a harmless `test.txt` in the export folder and substitute its name and your chosen channel in the first request. Check the filename in the DM, download the attachment and verify its contents. [WeChat and QQ live checks](docs/QUALITY.md#live-checks)

**Image previews.** Send `/image chart.png` in a DM or ask desktop Codex to send the chart as a native image. Static JPG and PNG previews must fit within 20 MiB, the export limit and the [image dimensions](docs/PROTOCOL.md#incoming-attachments). Use `/file` for the original file.

**Video messages.** Send `/video clip.mp4` in a DM. WeChat uses the configured export limit. QQ also has a 30 MB cap. Desktop `notify_file` and private `im_send_file` send the original by default. For an explicit preview request, use `format=image` or `format=video`.

## QQ groups

Invite a group-capable bot and start the QQ listener. Under **Groups → QQ**, check **Reply to group mentions**. New installations enable replies by default. If QQ was already paired before this switch was introduced, turn it on explicitly after upgrading. Anyone in a group with the bot can then select it from QQ’s @ menu and ask a question.

**Each channel has its own group identity prompt.** Under **Groups → QQ**, try “You are our technical lead. Recommend a solution and list open questions.” All QQ groups use it from the next reply or scheduled Codex task. Clear and save to remove it. DMs and Dot keep their own settings. WeChat currently supports DMs only, so its group prompt is a saved preset.

**The reply switch and group permissions apply to all members of every group the bot joins.** Replies are public within the group. Each person has a separate conversation per group. Members share the group’s text directory. Incoming attachments are temporary. Group permissions are independent of DM permissions. Mention the bot with `/permission` to inspect them. Only the local owner can change them in settings.

- **Workspace read & write** is the default. Members can list, read and write UTF-8 text files up to 1 MiB each under `qq-groups/<group key>/` in the workspace. Read-only mode permits listing and reading. Neither mode offers a shell.
- **Full access** requires local confirmation. **Every group member can ask Codex to run commands, use the network and modify files outside the workspace.** Enable this only if you trust every member of every group the bot joins.

Mention the bot with `/status` to check the group’s proactive messaging switch, `/tools` to inspect available capabilities, `/more` to continue or `/new` to start fresh. For [scheduled tasks](#scheduled-tasks-and-reminders), keep QQ reception and group replies enabled.

**For a proactive post**, give local Codex a saved group alias or the group OpenID. No local switch, registration or recent activity is required. To mention one person, explicitly specify their member OpenID for that group. The group owner must allow proactive posts in QQ. If `/status` still shows them as disabled, have the owner open the group’s member list in mobile QQ, select the bot and check the group-specific permission in the top-right settings. Platform limits can still block delivery. WeChat supports DMs only. [Detailed QQ setup in Chinese](docs/QQ.md)

Under **Recent activity**, copy a group OpenID or expand **Last sender** to check the member OpenID. This list shows up to 32 groups from the last 24 hours. For frequent destinations, select **Set alias** and save. Alias changes take effect immediately. To block proactive posts, the group owner can revoke permission in QQ.

[Configuration](docs/CONFIG.md) · [Protocol](docs/PROTOCOL.md) · [Testing](docs/QUALITY.md) · [Distribution](docs/DISTRIBUTION.md) · [Issues](https://github.com/dawn2766/codex-im/issues)

[0.16.0 release notes (Chinese)](docs/release-v0.16.0.md) · [Plugin icon (PNG)](plugins/codex-im/assets/codex-im-69ceac2d.png) · [Logo (SVG)](plugins/codex-im/assets/codex-im.svg)

Thanks to [dsh-im](https://github.com/xmanrui/dsh-im) for inspiring the multi-channel setup. Codex IM is an independent community project, unaffiliated with OpenAI or Tencent. [MIT license](LICENSE). Third-party packages retain their respective licenses.
