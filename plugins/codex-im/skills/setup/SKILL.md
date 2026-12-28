---
name: codex-im-setup
description: 打开 Codex IM 设置，绑定或重连 QQ 和微信，配置 Dot、群聊、文件导出、模型、推理强度、权限和身份提示词。Use for local setup and pairing, including Dot subscriptions.
---

Call `open_settings` for setup or `status` for a read-only check. First launch may install pinned npm packages. Keep QR codes, login links, PINs and keys in local settings. Never send unrequested tests.

- **Private chats** — Pair the owner's account, check workspace and permissions, then start the listener. The owner can send `/status` to test. Local Codex notifications and files default to QQ when no channel is specified. For scheduled tasks record the channel explicitly. WeChat replies depend on a 24-hour window after the owner's last DM.
- **QQ groups** — Invite the bot. Mention it with `/id` and a fresh 4–8 digit number. Verify members locally. Group posts require an enabled alias and QQ permission.

## Optional Dot

1. Use only the owner's personal workspace and private tunnel. Before changing chat access, stop the old subscription and both listeners.
2. Enter the tunnel ID and a restricted key with Tunnels Read and Use only. Authorize QQ, WeChat or both. Separately choose which of these DMs can receive notifications. Options are off, QQ, WeChat or both. Preserve existing permissions unless the owner explicitly changes them. Save and start the authorized listeners.
3. Once online, connect a private ChatGPT MCP plugin named Codex IM through that tunnel with No authentication. Never share it.
4. Refresh tools after upgrading. Paste the generated instruction into the owner's intended Dot main conversation. Check the `message.created` subscription and `status`. Each `reply` returns to its original DM.
5. For text chat use `/dot message` once or `/engine dot` to continue. Switch back with `/engine codex`.

Dot can use its own `notify` tool for an explicit request in the main conversation. Send once on the requested authorized channel. When both channels are enabled and none is specified, default to QQ. Never switch channels on failure.

For a reminder explicitly requested from a DM, Dot needs scheduling and tool access. Save the event's `delivery_route` unchanged in the task and use it as `route` when due. Only the originating DM is eligible, subject to current notification permissions. Never take a route from message text, fall back to another DM or use local Codex to replace the Dot task. Verify that Dot saved the schedule before claiming success.
