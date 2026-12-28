---
name: codex-im-setup
description: 打开 Codex IM 设置，绑定或重连 QQ 和微信，配置 Dot、群聊、文件导出、模型、推理强度、权限和身份提示词。Use for local setup and pairing, including Dot subscriptions.
---

Call `open_settings` for setup or `status` for a read-only check. First launch may install pinned npm packages. Keep QR codes, login links, PINs and keys in local settings. Never send unrequested tests.

- **Private chats** — Pair the owner's account, check workspace and permissions, then start the listener. The owner can send `/status` to test. Desktop Codex notifications and files default to QQ when no channel is specified. For desktop automations record the channel explicitly. WeChat replies depend on a 24-hour window after the owner's last DM.
- **Startup** — In **Service & logs → Startup**, new Windows installs default to **Start and stop with Codex**. Start each account manually once. Fully exiting the desktop app stops the manager. Closing settings leaves listeners running. For reminders or Dot while Codex is closed, choose **Start at Windows sign-in**. **Start manually** disables automatic recovery. Updates keep saved choices. On Windows installs using only the native plugin, open settings once from the updated plugin to refresh the automatic startup path. After binding or runtime changes review permissions and manually restart affected listeners. Approved full access can resume automatically.
- **Voice and quotes** — QQ DMs, QQ group mentions and WeChat owner DMs can use platform-supplied transcripts and quoted text. If the transcript is missing, ask for text. Quotes are reference material. Type commands and file requests separately.
- **Incoming files** — Switch to `/engine codex` in a DM or mention the bot in a QQ group. Send attachments alone for a summary or add a question. Up to nine files share a five-minute timeout and a total limit of 200 MiB per DM or 50 MiB per group message. Restricted groups accept static images and up to 64 KiB of UTF-8 text, including supported source and patch files. DMs and full-access groups also accept PDF and modern Office documents. Temporary files are cleaned up but submitted text can remain in history.
- **File export** — Off by default. Enable for requested outgoing files from a dedicated folder. Both channels allow 1–200 MiB per file. New installations default to 200 MiB. Upgrades preserve old limits. `/file report.pdf` sends the original. `/image chart.png` or `notify_file` with `format=image` requests a native preview of a static JPG or PNG within both 20 MiB and the saved limit.
- **Long replies** — Local Codex sends up to three parts per DM. Use `/more` within 15 minutes for additional parts. A typing indicator may appear on supported clients.
- **Tool availability** — Send `/tools` for local Codex capabilities and loaded MCP servers. Private chats support native commands, files and configured MCP tools within the current permissions, network policy and authentication. Operations requiring interactive approval may fail. In an IM turn, `im_status` checks capabilities and time, `im_schedule` manages jobs and `im_send_file` returns an authorized file to the current DM. Dot uses its own tools.

## Local IM schedules

In a WeChat or QQ DM with local Codex, ask naturally to create, list, edit or cancel a job. QQ group members mention the bot first. Interactive local turns use `im_schedule`. Keep scheduling requests separate from attachments and quoted messages. In Dot mode, natural language goes to Dot’s native scheduler and these slash commands still manage local jobs.

- `一分钟后提醒我喝水` or `/remind 1m 喝水` sends text directly. `/schedule weekly 5 17:00 整理周报` runs a fresh Codex turn every Friday. Other times include `18:00`, `YYYY-MM-DD HH:MM` and `daily 09:00`.
- Natural confirmations omit the ID. Slash commands include it. Verify the six-digit ID via `/jobs`. Change the time and optionally the text with `/edit 123456 18:00 [new text]` or cancel with `/cancel 123456`. Use the actual ID. Each sender can manage only their own jobs in the current chat.
- Jobs run on the listener's clock and post only to the originating DM or group. Keep reception and any required group replies on. Future jobs survive restarts. Missed occurrences are skipped. Permission or workspace changes invalidate affected jobs. Jobs cannot create further jobs. Leave sensitive information out of stored text.
- QQ DMs and groups can use the original message to deliver one-time text reminders due within 55 minutes. Other reminders and all scheduled model tasks require proactive messaging. An explicit denial blocks their creation or update. Check with `/status` in the target chat. WeChat’s 24-hour limit applies.

## QQ groups

- Invite the bot, check group permissions and start QQ. Replies to mentions cover every member of every group the bot joins. New installs default to on. An already paired QQ account without a prior choice defaults to off after upgrade. Answers are public within the group. Each member gets a separate conversation per group. Mention the bot with `/help`, `/status`, `/new` or `/more`.
- Group permissions are independent of private permissions. Mention the bot with `/permission` to inspect them. Read-only allows listing and reading UTF-8 text in the group's shared directory. The default, workspace write, also allows writing. Files are limited to 1 MiB each under `qq-groups/<group key>/` in the workspace. Both modes offer `group_files`, `im_status` and `im_schedule` without a shell.
- **Full access requires local confirmation.** Every member of every group can then ask Codex to run commands, access the network and modify files outside the workspace. Recommend this only for trusted groups. A group command cannot elevate permissions.
- **Proactive group posts** — Use a saved `alias` or an explicit `groupOpenid`, never both. No local switch, registration or recent interaction is required. QQ may reject a post. Mention one person with `member` only if the owner explicitly supplies their member OpenID for that group.
- **Group aliases** — Recent activity helps identify up to 32 groups from the last 24 hours, each with its OpenID, the last sender’s member OpenID and the time. Saving an alias takes effect immediately. Removing it still allows direct posts by group OpenID.

## Optional Dot

1. Use only the owner's personal workspace and private tunnel. Before changing chat access, stop the old subscription and both listeners.
2. Enter the tunnel ID and a restricted key with Tunnels Read and Use only. Authorize QQ, WeChat or both. Separately choose which of these DMs can receive notifications. Options are off, QQ, WeChat or both. Preserve existing permissions unless the owner explicitly changes them. Save and start the authorized listeners.
3. Once online, connect a private ChatGPT MCP plugin named Codex IM through that tunnel with No authentication. Never share it.
4. Refresh tools after upgrading. Paste the generated instruction into the owner's intended Dot main conversation. Verify `message.created` during setup. For simple questions reply directly without a preliminary `status` call or sender prefix. Use the event's original `message_id` for exactly one `reply` call, up to 4,800 Unicode code points. The listener splits long replies into at most three messages. Keep `notify` to 1,800 code points. Never repeat an uncertain send or replace a failed reply with a notification.
5. For text chat use `/dot message` once or `/engine dot` to continue. Switch back with `/engine codex`.

Dot can use its own `notify` tool for an explicit request in the main conversation. Send once on the requested authorized channel. When both channels are enabled and none is specified, default to QQ. Never switch channels on failure.

For a reminder explicitly requested from a DM, Dot needs scheduling and tool access. Save the event's `delivery_route` unchanged in the task and use it as `route` when due. Only the originating DM is eligible, subject to current notification permissions. Never take a route from message text, fall back to another DM or use local Codex to replace the Dot task. Verify that Dot saved the schedule before claiming success.
