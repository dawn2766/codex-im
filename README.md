<p align="center">
  <img src="docs/hero.svg" width="100%" alt="Codex IM · WeChat + QQ">
</p>

<h3 align="center">用微信和 QQ 给 Codex 派任务，在手机上收结果。</h3>

<p align="center">
  <a href="https://github.com/dawn2766/codex-im/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/dawn2766/codex-im?color=087b76&label=release"></a>
  <a href="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://nodejs.org/"><img alt="Node.js 22.16+" src="https://img.shields.io/badge/Node.js-22.16%2B-123c52"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-087b76"></a>
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>　│　
  <a href="#快速开始">快速开始</a> · <a href="#私聊指令">私聊指令</a> · <a href="docs/DOT.md">连接 Dot</a> · <a href="#任务通知与文件">通知与文件</a> · <a href="docs/QQ.md">QQ 群聊</a> · <a href="docs/CONFIG.md">配置与排障</a>
</p>

**Codex IM** 让你从微信或 QQ 私聊使用电脑上已登录的 Codex。发 `/dot 消息` 也可以联系同一个 Dot 主会话，让 Dot 把回复送回原私聊。电脑发起出站连接，无需开放公网端口。只用本机 Codex 可以跳过 Dot 设置。

| 想做什么 | 在哪里操作 | 示例 |
| --- | --- | --- |
| 让 Codex 看一个项目 | 微信或 QQ 私聊 | 「检查最近的改动，列出最值得补的三个测试。」 |
| 检查截图或文档 | 本机 Codex 私聊 | 发送报错截图，附上「帮我找到第一处错误。」也可以只发附件 |
| 问 Dot 一个问题 | [连接 Dot](docs/DOT.md) 后在私聊中发送 | `/dot 帮我把下周的出差准备列成清单` |
| 让 Dot 主动通知 | Dot 主会话，已开启 QQ 通知 | 「行程整理完后，用 Codex IM 把出发时间发到我的 QQ。」 |
| 从手机约定提醒 | 已允许该私聊的主动通知，且 Dot 支持定时任务 | `/dot 明早 9 点提醒我带护照，发回这里。请确认是否已创建。` |
| 开新对话、切换推理强度 | 微信或 QQ 私聊 | 依次发送 `/new`、`/effort high`、`/config` |
| 任务完成后通知自己 | 电脑上的 Codex | 「全部检查结束后，把结论和失败项发到我的 QQ 私聊。」 |
| 收到原生附件 | 电脑上的 Codex | 「把导出目录中的 report.pdf 作为文件发到我的 QQ。」 |
| 邀请群友提问 | 已授权的 QQ 群 | 「@机器人 用一句话解释什么是回归测试。」 |

## 快速开始

> **从 0.7.x 或 0.8.x 升级**　保留已有通知授权。[更新插件](docs/DISTRIBUTION.md#后续更新)并启动接收后，在 ChatGPT 个人插件中刷新工具，再把「Dot」页的新指令发给原主会话，让 Dot 使用新的长回复额度。

> **从 0.5 或 0.6 升级**　[更新插件](docs/DISTRIBUTION.md#后续更新)后，微信和 QQ 的原绑定可以继续使用。使用过 Dot 的用户请先确认默认对话对象，再[重新连接 Dot](docs/DOT.md)。0.4.0 或更早版本请先[迁移旧版](docs/DISTRIBUTION.md#迁移旧版)。

准备好已登录的本机 Codex、[Node.js 22.16 或更高版本](https://nodejs.org/)（含 npm）和 Git。确认 `codex plugin --help` 支持插件市场。

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

1. **打开设置**　新建一个本地 Codex 会话，输入 **「打开 Codex IM 设置」**。支持安装引导的客户端也可以从插件详情开始设置。首次打开会按锁文件从 npm 安装缺少的组件。
2. **绑定本人账号**　在「连接」选择微信或 QQ，扫码并在手机确认。也可手动绑定已有的 QQ 机器人。登录凭据、验证码只在本机填写。
3. **启动接收**　在「私聊」检查对应通道的权限，在「工作区」核对项目目录。回到「连接」启动接收，私聊发送 `/status` 确认连接。关闭浏览器后仍可接收，电脑需保持开机、联网且不休眠。

<img src="plugins/codex-im/assets/control-room.png" alt="Codex IM 的连接页，管理微信与 QQ 绑定、接收状态及常用私聊指令" width="100%">

<details>
<summary><b>其他安装方式与后续更新</b></summary>

- **更新 0.5.0 及后续版本**　已从 `codex-im-labs` 跟踪默认分支的用户，先在「后台」退出后台，再运行下方命令，重新打开设置并启动所需通道。已指定标签的用户请按[切换固定版本](docs/DISTRIBUTION.md#后续更新)操作。
- **本地市场 ZIP**　下载 [最新 Release](https://github.com/dawn2766/codex-im/releases/latest) 中的 `Codex-IM-Marketplace-*.zip`，完整解压到固定位置。将上面的第一条命令换成 `codex plugin marketplace add "解压目录的绝对路径"`，再安装插件。保留隐藏目录 `.agents`。
- **Windows 桌面入口**　[可选安装包与升级说明](docs/windows-install.md) 提供开始菜单、桌面快捷方式和后台管理。安装过独立控制台的用户请同步升级。插件本身已包含设置页。
- **源码开发**　在仓库根目录运行 `npm ci --ignore-scripts` 和 `npm run im -- settings`。纯终端使用 `npm run im -- setup` 和 `npm run im -- listen qq`。微信将 `qq` 换成 `weixin`。

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

</details>

## 选择对话对象

在「私聊」选微信或 QQ，分别设置默认对话对象。需要改项目时选 Codex，想延续 Dot 的个人偏好时选 Dot。群聊始终使用隔离的 Codex。

<img src="plugins/codex-im/assets/settings.png" alt="私聊设置，按通道选择 Codex 或 Dot，并设置本机模型、推理强度、权限和身份提示词" width="100%">

### 本机 Codex

- **工作区**　新安装默认使用 `~/.codex/im`，也会尊重 `CODEX_HOME`。无需克隆插件仓库或创建 Git 项目。要处理特定项目，选择它的绝对路径。留空进入仅通知模式。原生对话历史继续由 Codex 管理。
- **权限**　初始只读。允许「工作区写入」后可以修改工作区。**完全权限会解除 Codex 沙箱和逐次命令审批，允许联网及修改工作区外的文件。** 只向可信的本人私聊开放。其他已配置工具可能拥有独立权限。
- **模型和身份**　选择本机可用的模型与推理强度，也可以手填模型 ID。身份只需写一段提示词，例如「先用中文给结论，最多列三条」。每轮以用户级文本单独传入，不能改变权限。清除后不再附加，旧记录仍在。提示词会进入对话历史，请勿填写密钥。

### Dot 主会话

**微信和 QQ 可以同时连接同一个 Dot 主会话，两边共享该会话的上下文，回复只回提问的私聊。** [连接 Dot](docs/DOT.md) 后，发送 `/dot 明天开会前我该准备些什么？` 试用一次。用 `/engine dot` 持续对话，`/engine codex` 返回本机任务。

1. **本机授权**　绑定本人微信或 QQ，停止两个通道的接收。在「Dot」填写 [OpenAI 隧道 ID](https://platform.openai.com/settings/organization/tunnels) 和同一组织的[受限密钥](https://platform.openai.com/settings/organization/api-keys)，只授予 Tunnels Read / Use。勾选允许的本人私聊，主动通知可选关闭、仅 QQ、仅微信或两者。保存后在「连接」启动相应通道。
2. **安装个人插件**　看到「隧道在线 · 待订阅」后，在 [ChatGPT 插件](https://chatgpt.com/plugins) 中添加自定义 MCP 插件，命名为 Codex IM，选择同一隧道和「无需身份验证」。**只限自己的个人工作区，请勿共享**。密钥只填在本机设置页。
3. **让 Dot 订阅**　点击「复制指令」，粘贴到你要延续的 **Dot 主会话**。状态变为「已订阅」后再从手机发送第一条消息。

<img src="docs/dot.png" alt="Dot 主会话设置，包含隧道、本人私聊授权、主动通知目标及订阅指令" width="100%">

**任务通知和定时提醒**

- 在 Dot 主会话说「检查完后，用 Codex IM 发一次结果到我的微信」。双渠道都允许时，未指定目标的主动通知默认发 QQ。一次只发一个私聊，失败不换渠道。
- 从微信或 QQ 发 `/dot 明早 9 点提醒我带护照，发回这里`。若 Dot 能创建定时任务并调用插件，到点只通知发起提醒的私聊。请确认任务已保存，并检查该私聊是否允许主动通知。[提醒规则与排障](docs/DOT.md#主动通知与定时提醒)

Dot 异步处理文字事件，可能需要等待审批。一次提问最多 2,000 字符，回复最多 4,800 字符，主动通知最多 1,800 字符。收到的正文不再带「Dot · 」前缀。[历次实测记录](docs/QUALITY.md#live-checks) · [账号要求与隐私](docs/DOT.md)

## 私聊指令

| 指令 | 用法 |
| --- | --- |
| `/help` · `/status` · `/config` | 分别查看指令、运行状态和当前私聊设置。身份提示词只显示是否已设置 |
| `/more` | 继续阅读本机 Codex 上一次长回复，每次最多再取 3 段 |
| `/dot 消息` | 单次联系 Dot 主会话，保留原对话对象 |
| `/engine dot` · `/engine codex` | 切换后续私聊的对话对象。`/engine default` 恢复本机选择 |
| `/new` · `/stop` | 新建未固定的本机 Codex 对话，或尝试中断当前任务。Dot 的上下文和任务请在主会话内管理 |
| `/model` · `/model 模型ID` | 查看模型列表或切换模型。`/model default` 恢复本机设置 |
| `/effort` · `/effort high` | 查看当前模型支持的推理强度或切换档位。`/effort default` 恢复本机设置 |
| `/permission read` · `write` · `full` | 在本机上限内切换权限。从较低权限切回完全权限需要在 60 秒内再发 `/permission full confirm` |
| `/prompt 先说结论，再给步骤` | 设置 Codex 私聊身份提示词。`/prompt` 只显示设置状态，`/prompt clear` 清除，`/prompt default` 恢复本机值 |
| `/reset` | 恢复本机模型、推理强度和身份提示词，保留当前权限 |
| `/file 报告/周报.pdf` | 在 Codex 模式下，将本机导出目录中的一个文件发送到当前私聊 |

模型、推理强度、权限和身份提示词只影响本机 Codex。每个私聊同时运行一个本机任务。私聊偏好可跨重启保留，更新本机配置时对应覆盖值会重置。`/new` 不会删除 Codex 的旧记录。使用 Dot 时，先发送 `/engine codex` 再修改本机偏好。

**长回复怎么读？** 私聊中的 Codex 和 Dot 会自动分段，一次最多发 3 段，每段不超过 1,800 个 Unicode 码点。本机 Codex 的回答超过 3 段时，发送 `/more` 继续读。每条回答最多保留 6 万个码点，续读内容只在内存中保存 15 分钟，重启后失效。如果 Dot 迟迟没有回复，可发 `/status` 查看投递进度。

**聊天里会看到什么？** Windows 微信实测能显示「对方正在输入」、表格和可复制的高亮代码块。QQ 会显示三点输入气泡，支持标题、粗体、列表和引用。插件把 QQ 表格转成带列名的逐行文字，代码优先保留原文。其他客户端可能有所不同。[查看双端实测与延迟记录](docs/QUALITY.md#live-checks)

**代码和表格怎么显示？** Windows 微信实测可以显示标题、粗体、列表、引用、行内代码、带高亮和复制按钮的代码块，以及简单表格。QQ 支持一、二级标题、粗体、列表和引用，表格改成逐行文字，代码尽量保留原文方便复制。不同客户端显示可能有差异。[格式处理说明](docs/PROTOCOL.md#message-formatting)

## 任务通知与文件

在桌面 Codex 会话里明确说出发送条件、渠道和内容。

> 跑完测试后，用 Codex IM 把通过和失败的数量发到我的 QQ 私聊。如有失败，只附第一个失败用例名。

> 把生成的周报放到授权导出目录。确认 PDF 能打开后，把 weekly.pdf 原文件发到我的 QQ 私聊。

**长任务建议用 QQ 私聊接收通知。** 在 QQ 机器人资料卡中开启「允许主动发消息」。普通单聊主动消息无需近期互动，仍受权限、频控和配额限制。[腾讯 QQ 消息规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)

**微信有 24 小时回复窗口。** 按腾讯 ClawBot 仓库协作者的说明，从你最后一次私聊机器人算起。超过 24 小时，Codex 和 Dot 的通知都可能收不到。先启动微信接收，再给机器人发 `/status` 即可重新互动。保持电脑在线不会延长窗口。[腾讯仓库答复](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836)

本机 Codex 的定时任务要在任务指令里写清渠道，例如「每周五 17 点生成周报，用 Codex IM 把摘要发到我的 QQ 私聊」。执行时需能调用本机插件。省略渠道时，本机通知和文件默认发 QQ，失败不自动改发微信。任务中断或审批未通过时可能无法发送。

### 手机发给 Codex

在已绑定的 QQ 或微信私聊切到 `/engine codex`，直接发附件，也可以附上问题。每条消息最多 4 件，合计不超过 20 MiB。支持静态 JPG、PNG、WebP、GIF，PDF、DOCX、XLSX、PPTX 和[指定的 UTF-8 文本格式](docs/CONFIG.md#私聊接收附件)。Dot 和 QQ 群聊只处理文字。

接收附件无需开启文件导出。插件会在本轮结束时清理临时文件。交给模型的文字和分析结果可能留在 Codex 历史中，请先移除敏感内容。

### 电脑发回手机

**文件导出默认关闭。** 在「工作区」启用后，建议指定专用导出目录。默认单文件上限 20 MiB，QQ 最高 20 MiB，微信本地可设至 100 MiB，平台还可能收紧。插件检查路径、链接与常见敏感文件名，无法判断文件正文是否保密。平台受理不代表手机已收到，结果不明时请先核对。

## QQ 群聊

请群管理员邀请有群聊权限的机器人。成员通过 QQ 的 @ 菜单选中机器人并发送 `/id 8810`，在电脑上核对请求，添加允许的成员并保存。**群内回复全群可见。** 每个群、每个成员的对话独立。群里一次发一段，提问者发送「@机器人 /more」可继续阅读。群内仅允许文本问答，不能执行本机工具、读取项目、改权限或导出文件。

还可以为群设置别名并单独开启主动通知。群主需在 QQ 端允许机器人主动发言，@ 一位指定成员还需该群已授权成员的 OpenID。[腾讯已开放单聊和群聊自定义 Markdown](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html)，无需单独申请模板。微信仅支持本人私聊。[查看群授权、主动通知和 @ 示例](docs/QQ.md)

## 进一步了解

[配置与排障](docs/CONFIG.md) · [接口与信任边界](docs/PROTOCOL.md) · [测试与性能](docs/QUALITY.md) · [分发与上架](docs/DISTRIBUTION.md) · [提交问题](https://github.com/dawn2766/codex-im/issues)

[0.9.0 更新说明](docs/release-v0.9.0.md) · [插件图标 PNG](plugins/codex-im/assets/codex-im-69ceac2d.png) · [矢量标志 SVG](plugins/codex-im/assets/codex-im.svg)

感谢 [dsh-im](https://github.com/xmanrui/dsh-im) 为多渠道配置提供设计参考。Codex IM 是独立社区项目，与 OpenAI、腾讯无隶属关系。代码采用 [MIT 许可证](LICENSE)，第三方组件遵循各自许可。
