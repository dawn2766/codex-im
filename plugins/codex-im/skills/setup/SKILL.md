---
name: codex-im-setup
description: 打开 Codex IM 设置，配置微信、QQ、Dot 主会话与主动通知、群聊、模型、推理强度、权限和身份提示词。Set up or reconnect private chats, Dot and QQ groups on this computer.
---

Call `open_settings` for setup. The local browser opens and first launch may install pinned SDKs from npm. For a readiness check alone, call `status`. Keep login links, QR codes, phone verification, group identifiers and API keys in the private settings flow. Never ask for credentials in chat. If tools are missing, use a fresh local Codex conversation with the plugin enabled.

Guide the owner in their own language. Pair the intended private channel, review the workspace and permission ceiling, and start listening. On WeChat, a private `/status` establishes reply context. For QQ groups, invite the bot, mention it with `/id 4826` using a fresh 4–8 digit number, compare the request locally, approve the intended members and save. Group notifications require a separately enabled alias. Only send test messages with explicit authorization.

## Optional Dot main conversation

1. Use the owner’s personal ChatGPT workspace only. They need access to Dot, custom MCP plugins, event subscriptions and an OpenAI tunnel linked to that workspace. Never share the connection.
2. After pairing, stop both listeners. Under Dot, enter the tunnel ID and a restricted key from the same organization with only Tunnels Read and Use. Select the authorized DMs, optionally enable a single notification destination and save. Windows x64 can download the verified official tunnel client on first use. macOS and Linux require a trusted compatible installation.
3. Start the selected listeners. Once the tunnel is online, add a private ChatGPT MCP plugin named Codex IM using that tunnel and No authentication. Confirm the plugin lists `message.created`, `status`, `reply` and `notify`.
4. Copy the instruction from settings into the owner’s intended Dot main conversation. Wait for Subscribed. Use `/dot message` in a paired DM for one question, `/engine dot` to continue and `/engine codex` to return to local work. Replies and notifications are asynchronous text only. Local identity and permission settings stay separate.
5. To disconnect, stop monitoring in Dot, restore local Codex defaults, stop both listeners and disconnect the local setup. Remove the private ChatGPT plugin and revoke the runtime key separately if no longer used.
