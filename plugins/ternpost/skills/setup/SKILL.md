---
name: codex-im-setup
description: 打开 Codex IM 设置，配置微信、QQ、群聊、模型、推理强度、权限和身份。Set up or reconnect Codex IM on the local desktop.
---

Call `open_settings` when the user requests setup. It opens a private local browser window and on first use may download the pinned SDKs from npm. Keep setup credentials, login links, QR codes, phone verification and group identifiers in that window. Never ask for a password, secret or PIN in chat. If the user only wants to inspect readiness, call `status` instead.

Guide the user in their own language. Choose a channel, pair it, review the working directory and start listening. On WeChat, send `/status` to establish reply context. For QQ groups invite the bot, mention it with `/id 4826` (choose a fresh 4–8 digit number), match the code in settings, approve only intended members and save. Group notifications are separately enabled by alias. Do not send tests without explicit authorization.

If the client hasn't loaded the plugin tools, recommend a fresh Codex conversation. The Windows companion from the project's GitHub Releases is an optional fallback.
