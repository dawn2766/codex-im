# Codex IM 0.7.0

从微信或 QQ 私聊发 `/dot 明天有什么需要提前准备？`，让 **Dot 主会话** 处理这条文字并回复原私聊。也可以提前约定条件，让 Dot 在完成工作后用 Codex IM 主动通知你。

[连接 Dot](https://github.com/dawn2766/codex-im/blob/v0.7.0/docs/DOT.md) · [中文指南](https://github.com/dawn2766/codex-im/blob/v0.7.0/README.md) · [English setup](https://github.com/dawn2766/codex-im/blob/v0.7.0/README.en.md#dot-main-conversation)

## 新功能

- **连接本人主会话。** 在本机「Dot」页配置 OpenAI 隧道并授权本人私聊。在个人 ChatGPT 工作区添加隧道插件，把设置页的订阅指令发到目标 Dot 会话。看到「已订阅」后再发送第一条消息。
- **两种用法。** `/dot 消息` 只发送一次。`/engine dot` 把这个私聊后续的普通文字交给 Dot，`/engine codex` 切回本机。QQ 群聊仍使用隔离的 Codex。
- **回复和主动通知分开授权。** `reply` 回到原私聊，`notify` 只向选定的一个本人私聊发送通知。Dot 通道只传文字，文件仍由本机 Codex 发送到本人私聊。
- **保护本机凭据。** 事件只携带随机消息 ID、频道名和发给 Dot 的文字。插件在本机加密保存待发事件和有限的回复记录。回执不确定时不会自动重发。

Dot 为可选功能。需要支持自定义 MCP 和事件的个人工作区。只限本人使用，请勿共享插件、隧道或运行密钥。Windows x64 按需下载并校验 OpenAI 官方客户端，macOS 与 Linux 需预先安装兼容客户端。

在一个个人工作区中，QQ 私聊发出的 `/dot` 经 Dot 主会话回复，从本机登记入站到记录回复约 **24.7 秒**。QQ 桌面客户端收到了原路回复和单独的主动通知。未核实手机收件，微信未参与线上实测。实际延迟、审批与配额取决于账号和平台。[验证范围](https://github.com/dawn2766/codex-im/blob/v0.7.0/docs/QUALITY.md#live-checks)

## 安装与升级

准备已登录且支持插件市场的 Codex、Git 和 Node.js 22.16+（含 npm）。首次安装可固定到本版。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.7.0
codex plugin add codex-im@codex-im-labs
```

新建本地 Codex 对话，输入「打开 Codex IM 设置」。

**从 0.5 或 0.6 升级**　先退出旧后台，[更新市场与插件](https://github.com/dawn2766/codex-im/blob/v0.7.0/docs/DISTRIBUTION.md#后续更新)。微信和 QQ 的绑定可继续使用，Dot 需要重新连接。请撤销不再使用的旧授权。已装 Windows 桌面入口的用户请同步更新。0.4.0 或更早版本请先[迁移旧版](https://github.com/dawn2766/codex-im/blob/v0.7.0/docs/DISTRIBUTION.md#迁移旧版)。

| 下载 | 用途 |
| --- | --- |
| `Codex-IM-Marketplace-0.7.0.zip` | 无需 Git 的本地插件市场。完整解压并保留隐藏目录，按绝对路径添加市场 |
| `Codex-IM-Desktop-0.7.0-Windows.zip` | 可选的开始菜单和桌面入口。完整解压后运行 `Install Codex IM.vbs` |

两个压缩包各附 SHA-256 校验文件。[Windows 安装](https://github.com/dawn2766/codex-im/blob/v0.7.0/docs/windows-install.md) · [反馈问题](https://github.com/dawn2766/codex-im/issues)
