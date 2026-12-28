# Codex IM 0.8.0

微信和 QQ 私聊可以共用一个 Dot 主会话。**微信提问回微信，QQ 提问回 QQ。** 主动通知可以关闭、只允许 QQ、只允许微信，或同时允许两个本人私聊。更新保留原有授权范围。

## 通知与提醒

- **在 Dot 主会话**交代任务时写清发送条件和渠道，例如「整理完成后，用 Codex IM 把清单发到我的微信」。双渠道下未指定目标时默认发 QQ。每次只发一处，失败不换渠道。
- **在微信或 QQ** 发送 `/dot 明早 9 点提醒我带护照，发回这里。请确认是否已创建。` 若平台支持，Dot 会在自己的定时任务中保存原私聊路由，到点只通知发起提醒的私聊。请确认任务已保存，且该私聊已获主动通知授权。
- **在本机 Codex** 创建定时任务时，请在任务指令中明确渠道。通知与文件省略渠道时默认发 QQ。

定时提醒需要执行时能调用插件，并受审批和平台规则限制。微信按最近一次向机器人发消息后的 24 小时安排，长任务优先用已开启主动消息的 QQ。平台受理无法保证手机送达。[微信窗口说明](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836) · [QQ 消息规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)

## 双端实测

同一 Dot 主会话通过了微信与 QQ 双向上下文测试、三种主动通知测试和两条独立的一次性定时提醒。两端桌面客户端各收到对应消息，未观察到串发或重复。提醒异步执行，本次比预计时间晚约 24 至 54 秒。[实测记录](https://github.com/dawn2766/codex-im/blob/v0.8.0/docs/QUALITY.md#live-checks)

## 安装与更新

首次安装需已登录的本机 Codex、Git 和 Node.js 22.16+（含 npm）。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.8.0
codex plugin add codex-im@codex-im-labs
```

从 0.7.x 升级请按[更新步骤](https://github.com/dawn2766/codex-im/blob/v0.8.0/docs/DISTRIBUTION.md#后续更新)操作。若安装了 Windows 控制台，请同步更新。启动接收后，在 ChatGPT 个人插件中刷新工具，将本机「Dot」页的新指令发给原主会话。若希望两个渠道都能接收提醒，请显式开启双渠道通知。

[连接 Dot](https://github.com/dawn2766/codex-im/blob/v0.8.0/docs/DOT.md) · [Windows](https://github.com/dawn2766/codex-im/blob/v0.8.0/docs/windows-install.md) · [English](https://github.com/dawn2766/codex-im/blob/v0.8.0/README.en.md)
