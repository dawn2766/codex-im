# Codex IM 0.6.0

在微信或 QQ 私聊中继续本机 Codex 任务，也可以用 `/dot 消息` 通过邮件联系 ChatGPT 中的 Dot。

## 更新内容

- **设置页重构。** 「连接」管理扫码和接收，「私聊」按通道选择对话对象、模型与权限。Dot、群聊、工作区及后台各有独立入口。
- **Dot 邮件对话。** 在「Dot」连接邮箱后，用 `/engine dot` 持续对话，或用 `/engine codex` 返回本机任务。两条通道分别关联回信。Dot 的模型、身份和记忆由 ChatGPT 管理。
- **Dot 主动通知。** 选择一个已绑定的私聊作为目标。请 Dot 给本人单独发一封主题为 `[Codex IM] 任务完成` 的新邮件。转发要求接收进程运行且邮箱提供可信发件认证。邮件和 IM 平台均可能延迟或限制投递。
- **简化身份设置。** 移除角色预设。私聊身份提示词与任务正文分开提交，保持用户级权限。QQ 群聊和 Dot 不接收本机私聊身份提示词。

Dot 通过 [官方 Dotmail](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) 交换文字，不读取 Dot 主聊天窗口。请先核对 [支持的邮箱、授权范围和隐私说明](https://github.com/dawn2766/codex-im/blob/v0.6.0/docs/DOT.md)。只有在本机显式验证邮箱时才安装可选邮件组件。验证仅检查邮箱连接，不发送测试邮件。发布测试使用隔离环境，未验证真实账号间的端到端送达。

## 安装与升级

准备支持插件市场的本机 Codex、Git 和 Node.js 22.16+（含 npm）。首次安装可固定到本版。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.6.0
codex plugin add codex-im@codex-im-labs
```

新建本地 Codex 对话，输入「打开 Codex IM 设置」。

**0.5.0 用户无需迁移插件 ID 或账号绑定。** 请先退出旧后台，[更新市场与插件](https://github.com/dawn2766/codex-im/blob/v0.6.0/docs/DISTRIBUTION.md#后续更新)。已装 Windows 桌面入口的用户请同步更新。0.4.0 或更早版本请先[迁移旧版](https://github.com/dawn2766/codex-im/blob/v0.6.0/docs/DISTRIBUTION.md#迁移旧版)。

| 下载 | 用途 |
| --- | --- |
| `Codex-IM-Marketplace-0.6.0.zip` | 无需 Git 的本地插件市场。完整解压并保留隐藏目录，按绝对路径添加市场 |
| `Codex-IM-Desktop-0.6.0-Windows.zip` | 可选的桌面和开始菜单入口。完整解压后运行 `Install Codex IM.vbs` |

两个压缩包各附 SHA-256 校验文件。[中文指南](https://github.com/dawn2766/codex-im/blob/v0.6.0/README.md) · [English](https://github.com/dawn2766/codex-im/blob/v0.6.0/README.en.md) · [验证范围](https://github.com/dawn2766/codex-im/blob/v0.6.0/docs/QUALITY.md)
