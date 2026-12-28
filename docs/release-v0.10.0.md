# Codex IM 0.10.0

**QQ 群友可以直接 @ 机器人提问。微信和 QQ 私聊支持最高 100 MiB 的文件，设置页新增可搜索和复制的指令。**

## QQ 群聊

**群回复**　邀请机器人进群，启动 QQ 接收，在「QQ 群聊」开启「回复群里的 @ 消息」。群友从 QQ 的 @ 菜单选中机器人即可提问，无需登记。对话按群和成员隔离，回答全群可见。群聊只处理文字，不能访问本机文件、工具或私聊记录。

> 群回复开关只控制机器人被 @ 后的回复，对机器人所在的所有群生效。新安装默认开启。已绑定 QQ 且之前没有这个开关的用户，升级后默认关闭，请先核对群再开启。

**主动通知**　在本机 Codex 中明确指定目标群和正文。`notify_group` 使用已保存的群别名 `alias` 或显式提供的群 OpenID `groupOpenid`，二选一。指定该群一位成员的 OpenID 可 @ 对方。

无需登记群或成员，也不用另开本机推送权限或等待群内互动。只改群别名时立即生效，接收和对话不中断。群主仍需在 QQ 允许机器人主动发言，平台权限、频控和配额照常生效。

## 私聊文件

| 方向 | 限额与设置 |
| --- | --- |
| 手机发给本机 Codex | 每条最多 4 件，合计 100 MiB，下载总时限 5 分钟。无需开启文件导出 |
| 电脑发到 QQ 或微信 | 文件导出默认关闭。在「工作区与文件」选择导出目录，单文件上限可设为 1–100 MiB。新配置默认 100 MiB，升级保留已保存的数值 |

QQ 对超过 5 MiB 的文件分片上传，微信在上传时分段加密。平台仍可能限制文件大小或投递。Dot 和 QQ 群聊只支持文字。

## 设置与后台

在「指令速查」按指令或用途搜索，点击复制后发到私聊。「Dot 主会话」将隧道授权和 ChatGPT 订阅分开展示。订阅后可直接核对授权账号、主动通知和定时提醒的去向。

**关闭再打开 Codex 不影响已经运行的独立后台。** 加载插件只启动 MCP 工具。若已停止接收，请在「消息连接」重新启动。电脑需要保持开机、联网且不休眠。在「后台与诊断」开启自动接收后，下次登录 Windows 会恢复开启时正在运行的通道，无需打开 Codex 窗口。

## 更新与验证

等任务完成，停止后台服务。跟踪默认分支的用户可运行以下命令。

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

若另装了 Windows 控制台，请同步更新。新建本地 Codex 会话，输入「打开 Codex IM 设置」，核对群回复和文件上限，再启动需要的账号。

开发期间在 Windows 版 QQ 实测一次群内 @ 提问，原群收到一次回复。主动群通知、指定成员 @ 和 100 MiB 文件传输只做了离线验证。

[安装与固定版本](https://github.com/dawn2766/codex-im/blob/v0.10.0/docs/DISTRIBUTION.md) · [QQ 群聊](https://github.com/dawn2766/codex-im/blob/v0.10.0/docs/QQ.md) · [附件格式与排障](https://github.com/dawn2766/codex-im/blob/v0.10.0/docs/CONFIG.md) · [验证记录](https://github.com/dawn2766/codex-im/blob/v0.10.0/docs/QUALITY.md) · [English](https://github.com/dawn2766/codex-im/blob/v0.10.0/README.en.md)
