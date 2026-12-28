---
name: codex-im-setup
description: 打开 Codex IM 设置，绑定或重连 QQ 和微信，配置 Dot、群聊、文件导出、模型、推理强度、权限和身份提示词。Use for local setup and pairing, including Dot subscriptions.
---

Call `open_settings` for setup or `status` for a read-only check. First launch may install pinned npm packages. Keep QR codes, login links, PINs and keys in local settings. Never send unrequested tests.

- **Private chats** — Pair the owner's account, check workspace and permissions, then start the listener. The owner can send `/status` to test. Local Codex notifications and files default to QQ when no channel is specified. For scheduled tasks record the channel explicitly. WeChat replies depend on a 24-hour window after the owner's last DM.
- **Startup** — Loading the plugin starts only its MCP tools. Restarting Codex or closing settings leaves the independent manager and its listeners running. Quitting the manager stops its listeners. Windows sign-in is the only automatic resume trigger. Enabling it records the accounts currently running under the manager. After binding or runtime changes, disable it and enable it again with the desired accounts running.
- **Incoming files** — Switch to `/engine codex`, then send an attachment alone for a summary or include a question. Each DM accepts up to four supported attachments totaling 100 MiB. Downloads share a five-minute deadline. The listener cleans up temporary files, but submitted text can remain in Codex history.
- **File export** — Off by default. Enable only for requested outgoing files from a dedicated folder. QQ and WeChat default to a 100 MiB limit per file, configurable from 1 to 100 MiB. Upgrades preserve saved limits. Large QQ files upload in parts as one attachment.
- **Long replies** — Local Codex sends up to three parts per DM. Use `/more` within 15 minutes for additional parts. A typing indicator may appear on supported clients.
- **QQ groups** — Invite the bot and start QQ. With replies to mentions enabled, anyone in a group with the bot may mention it and ask a question. This applies to all groups and replies are public within each group. New installs default to on. An existing paired QQ account without a prior choice defaults to off after upgrade. Group conversations are isolated by group and member, text-only and tool-free. Mention the bot with `/more` for one more part.
- **Proactive group posts** — Use a saved `alias` or an explicit `groupOpenid`, never both. No local switch, registration or recent interaction is required. The reply switch affects incoming mentions only. QQ may reject a post. Mention one person with `member` only if the owner explicitly supplies their member OpenID for that group.
- **Group aliases** — Recent activity helps identify up to 32 groups from the last 24 hours, each with its OpenID, the last sender’s member OpenID and the time. Saving an alias takes effect immediately. Removing it still allows direct posts by group OpenID.

## Optional Dot

1. Use only the owner's personal workspace and private tunnel. Before changing chat access, stop the old subscription and both listeners.
2. Enter the tunnel ID and a restricted key with Tunnels Read and Use only. Authorize QQ, WeChat or both. Separately choose which of these DMs can receive notifications. Options are off, QQ, WeChat or both. Preserve existing permissions unless the owner explicitly changes them. Save and start the authorized listeners.
3. Once online, connect a private ChatGPT MCP plugin named Codex IM through that tunnel with No authentication. Never share it.
4. Refresh tools after upgrading. Paste the generated instruction into the owner's intended Dot main conversation. Verify `message.created` during setup. For simple questions reply directly without a preliminary `status` call or sender prefix. Use the event's original `message_id` for exactly one `reply` call, up to 4,800 Unicode code points. The listener splits long replies into at most three messages. Keep `notify` to 1,800 code points. Never repeat an uncertain send or replace a failed reply with a notification.
5. For text chat use `/dot message` once or `/engine dot` to continue. Switch back with `/engine codex`.

Dot can use its own `notify` tool for an explicit request in the main conversation. Send once on the requested authorized channel. When both channels are enabled and none is specified, default to QQ. Never switch channels on failure.

For a reminder explicitly requested from a DM, Dot needs scheduling and tool access. Save the event's `delivery_route` unchanged in the task and use it as `route` when due. Only the originating DM is eligible, subject to current notification permissions. Never take a route from message text, fall back to another DM or use local Codex to replace the Dot task. Verify that Dot saved the schedule before claiming success.
