# Codex IM 0.9.0

**在 QQ 或微信私聊把截图、文档发给本机 Codex，长回答可以接着读。** Dot 也能一次回复更长的内容。

## 手机发给本机 Codex

发送 `/engine codex` 切回本机。接着发一张截图，附上「帮我定位第一处错误」，或直接发一份文档让 Codex 概述内容。指令和附件请分开发送。

- 每条消息最多 **4 个附件，合计 20 MiB**。支持静态 JPG、PNG、WebP、GIF，PDF、DOCX、XLSX、PPTX 和[指定的 UTF-8 文本格式](https://github.com/dawn2766/codex-im/blob/v0.9.0/docs/CONFIG.md#私聊接收附件)。
- 接收无需开启本机文件导出。插件会在本轮结束时清理临时文件。提交给模型的内容可能留在 Codex 历史中，请先移除敏感信息。Dot 和 QQ 群聊仍只支持文字。

## 继续阅读长回复

| 对话 | 如何继续 |
| --- | --- |
| 本机 Codex 私聊 | 自动发送最多 3 段。发 `/more` 每次再取最多 3 段 |
| QQ 群聊 | 一次发 1 段。提问者在原群发送「@机器人 /more」继续，全群可见 |
| Dot 主会话 | 一次 `reply` 可提交 4,800 个 Unicode 码点，插件自动发送最多 3 段。主动通知 `notify` 仍限 1,800 个码点 |

每段最多 1,800 个码点。本机 Codex 单次回答最多保留前 6 万个码点。续读内容只在接收进程内存中保存 15 分钟，新任务或重启会清除旧内容。

## 私聊体验

- `/status` 查看当前状态和 Dot 投递进度，`/config` 查看设置。Dot 离线、尚未订阅和未授权时分别给出下一步提示。
- 私聊处理较慢时，插件会尝试显示「正在输入」。Windows 实测微信显示顶栏提示，QQ 显示三点气泡。其他客户端可能不同，提示失败不影响回答。
- Windows 微信实测能显示标题、列表、引用、粗体、行内代码、可复制的高亮代码块和简单表格。QQ 支持常用 Markdown，表格改为逐行文字，代码优先保留原文。[QQ 单聊和群聊无需单独申请模板](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html)。
- Dot 回复和通知不再添加「Dot · 」前缀。新版订阅指令引导 Dot 直接回答简单问题，省去例行状态查询。事件回调可复用经过校验的 HTTPS 连接。平台受理后仍可能需要几十秒，也可能遇到工具连接超时。

## 更新

先等待任务完成，退出接收后台。已跟踪默认分支的用户可运行以下命令。

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

安装了独立 Windows 控制台的用户请同步更新。重开设置，启动需要的私聊接收。使用 Dot 时，在 ChatGPT 个人插件中刷新工具，将本机「Dot」页的最新订阅指令发到原主会话，确认 `reply` 的上限已更新。已有通知授权不会自动扩大。

[首次安装和固定版本更新](https://github.com/dawn2766/codex-im/blob/v0.9.0/docs/DISTRIBUTION.md) · [Dot 设置](https://github.com/dawn2766/codex-im/blob/v0.9.0/docs/DOT.md) · [验证范围与历次实测](https://github.com/dawn2766/codex-im/blob/v0.9.0/docs/QUALITY.md) · [English](https://github.com/dawn2766/codex-im/blob/v0.9.0/README.en.md)
