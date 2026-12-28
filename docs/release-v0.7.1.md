# Codex IM 0.7.1

QQ 和微信都可以联系同一个 Dot 主会话。你可以让两个私聊各自收回复，单独的任务通知只发往 QQ。

> 测试结束后，用 Codex IM 把通过数、失败数和第一个失败用例发到我的 QQ 私聊。

## 如何选择通知渠道

- **QQ 适合长任务。** 在机器人资料卡中开启「允许主动发消息」。普通单聊主动消息无需近期互动，仍受权限、频控和配额限制。[腾讯 QQ 消息规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)
- **微信按 24 小时窗口安排。** 从本人最后一次私聊机器人起算。若超过窗口，请启动微信接收，再向机器人发送 `/status`。这是微信侧的限制，与 Dot 订阅续期无关。[腾讯仓库答复](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836)

## 本次改进

- 精简本机与 Dot 的 MCP 工具说明，区分原路回复、主动通知、文件和群聊。状态查询可查看已授权的 Dot 私聊与通知目标。
- Dot 订阅指令只使用已保存的授权。配置尚未保存或隧道未就绪时，复制按钮会提示下一步。
- 修复 Dot 长消息加前缀后正文被截断的问题。对微信回复窗口、QQ 授权、限频和时段限制给出具体提示。

## 安装与升级

首次安装可使用已登录的本机 Codex、Git 和 Node.js 22.16+（含 npm）。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.7.1
codex plugin add codex-im@codex-im-labs
```

新建本地 Codex 对话，输入「打开 Codex IM 设置」。使用 0.7.0 的用户可保留原绑定、隧道和订阅。若已安装 Windows 控制台，请同步更新。两个 ZIP 各附 SHA-256 文件。

[更新插件](https://github.com/dawn2766/codex-im/blob/v0.7.1/docs/DISTRIBUTION.md#后续更新) · [连接 Dot](https://github.com/dawn2766/codex-im/blob/v0.7.1/docs/DOT.md) · [Windows](https://github.com/dawn2766/codex-im/blob/v0.7.1/docs/windows-install.md) · [English](https://github.com/dawn2766/codex-im/blob/v0.7.1/README.en.md)
