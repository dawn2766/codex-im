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
  <a href="#快速开始">快速开始</a> · <a href="#私聊指令">私聊指令</a> · <a href="#定时任务与提醒">定时任务</a> · <a href="docs/DOT.md">连接 Dot</a> · <a href="#任务通知与文件">通知与文件</a> · <a href="docs/QQ.md">QQ 群聊</a> · <a href="docs/CONFIG.md">配置与排障</a>
</p>

**Codex IM** 让你从微信或 QQ 私聊使用电脑上已登录的 Codex。发 `/dot 消息` 也可以联系同一个 Dot 主会话，让 Dot 把回复送回原私聊。电脑发起出站连接，无需开放公网端口。只用本机 Codex 可以跳过 Dot 设置。

| 想做什么 | 在哪里操作 | 示例 |
| --- | --- | --- |
| 让 Codex 看一个项目 | 微信或 QQ 私聊 | 「检查最近的改动，列出最值得补的三个测试。」 |
| 检查截图或文档 | 本机 Codex 私聊，QQ 群可 @ 发截图 | 发送报错截图，附上「帮我找到第一处错误。」也可以只发附件 |
| 问 Dot 一个问题 | [连接 Dot](docs/DOT.md) 后在私聊中发送 | `/dot 帮我把下周的出差准备列成清单` |
| 让 Dot 主动通知 | Dot 主会话，已开启 QQ 通知 | 「行程整理完后，用 Codex IM 把出发时间发到我的 QQ。」 |
| 安排本机提醒 | 微信或 QQ 的 Codex 私聊 | 「一分钟后提醒我喝水」 |
| 调整定时任务 | 创建任务的私聊或 QQ 群 | 「把周报改到每周五下午五点。」 |
| 开新对话、切换推理强度 | 微信或 QQ 私聊 | 依次发送 `/new`、`/effort high`、`/config` |
| 任务完成后通知自己 | 电脑上的 Codex | 「全部检查结束后，把结论和失败项发到我的 QQ 私聊。」 |
| 收到原生附件 | 电脑上的 Codex | 「把导出目录中的 report.pdf 作为文件发到我的 QQ。」 |
| 让群友协作 | 机器人所在的 QQ 群 | 「@机器人 把本周待办写入 待办.md。」 |
| 在群里安排定时任务 | QQ 群 | `@机器人 /schedule daily 09:00 整理待办.md，列出今天的三件要事` |

## 快速开始

准备好已登录的本机 Codex、[Node.js 22.16 或更高版本](https://nodejs.org/)（含 npm）和 Git。确认 `codex plugin --help` 支持插件市场。

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

上面的命令跟踪默认分支。要固定在 **0.13.0**，请在第一条命令末尾加上 `--ref v0.13.0`。已安装的用户请看[更新与迁移](docs/DISTRIBUTION.md#后续更新)。

1. **打开设置**　新建一个本地 Codex 会话，输入 **「打开 Codex IM 设置」**。支持安装引导的客户端也可以从插件详情开始设置。首次打开会按锁文件从 npm 安装缺少的组件。
2. **绑定本人账号**　在「消息连接」选择微信或 QQ，扫码并在手机确认。也可手动绑定已有的 QQ 机器人。登录凭据、验证码只在本机填写。
3. **启动接收**　在「私聊设置」检查权限，在「工作区与文件」核对项目目录。使用 QQ 时也请检查「QQ 群聊」的回复开关和群权限。回到「消息连接」启动接收，私聊发送 `/status` 确认连接。

**接收消息需要电脑保持开机、联网且不休眠。** 关闭设置页不影响接收。首次使用请手动启动要接收的账号。

**Windows 新安装默认随 Codex 启停。** 再次打开 Codex 桌面应用时恢复接收，完全退出时停止后台。需要在 Codex 退出后继续收消息、执行提醒或连接 Dot，可到「后台与诊断」的「启动方式」选择「登录 Windows 时启动」。也可选「手动启动」。升级保留原有选择。[启动与停止](docs/CONFIG.md#启动与停止)

<img src="plugins/codex-im/assets/control-room.png" alt="消息连接首页，微信和 QQ 正在接收消息，下方有 Dot 状态、工作区和常用指令" width="100%">

<details>
<summary><b>其他安装方式与后续更新</b></summary>

- **更新插件**　跟踪默认分支的用户，先等待任务结束，在「后台与诊断」停止后台服务，再运行下方命令。**仅安装原生插件的 Windows 用户，升级后请在新会话里说一次「打开 Codex IM 设置」**，让启动项指向新版插件，再启动所需账号。已指定标签的用户请按[切换固定版本](docs/DISTRIBUTION.md#后续更新)操作。
- **本地市场 ZIP**　下载 [最新 Release](https://github.com/dawn2766/codex-im/releases/latest) 中的 `Codex-IM-Marketplace-*.zip`，完整解压到固定位置。将上面的第一条命令换成 `codex plugin marketplace add "解压目录的绝对路径"`，再安装插件。保留隐藏目录 `.agents`。
- **Windows 桌面入口**　[可选安装包与升级说明](docs/windows-install.md) 提供开始菜单、桌面快捷方式和后台管理。安装过独立控制台的用户请同步升级。插件本身已包含设置页。
- **源码开发**　在仓库根目录运行 `npm ci --ignore-scripts` 和 `npm run im -- settings`。纯终端使用 `npm run im -- setup` 和 `npm run im -- listen qq`。微信将 `qq` 换成 `weixin`。

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

</details>

## 选择对话对象

在「私聊设置」分别为微信和 QQ 选择默认对话对象。需要改项目时选 Codex，想延续 Dot 的个人偏好时选 Dot。切换账号后可继续编辑，最后在底部点「保存更改」。QQ 群聊始终使用本机 Codex，权限单独设置。

<img src="plugins/codex-im/assets/settings.png" alt="私聊设置页，可切换微信和 QQ，选择默认对话对象、本机模型、推理强度、权限上限和身份提示词" width="100%">

### 本机 Codex

- **工作区**　新安装默认使用 `~/.codex/im`，也会尊重 `CODEX_HOME`。无需克隆插件仓库或创建 Git 项目。要处理特定项目，选择它的绝对路径。留空进入仅通知模式。原生对话历史继续由 Codex 管理。
- **权限**　初始只读。允许「工作区写入」后可以修改工作区。**完全权限会解除 Codex 沙箱和逐次命令审批，允许联网及修改工作区外的文件。** 只向可信的本人私聊开放。其他已配置工具可能拥有独立权限。
- **模型和身份**　选择本机可用的模型与推理强度，也可以手填模型 ID。身份只需写一段提示词，例如「先用中文给结论，最多列三条」。每轮以用户级文本单独传入，不能改变权限。清除后不再附加，旧记录仍在。提示词会进入对话历史，请勿填写密钥。

### Dot 主会话

**微信和 QQ 可以同时连接同一个 Dot 主会话，两边共享该会话的上下文，回复只回提问的私聊。** [连接 Dot](docs/DOT.md) 后，发送 `/dot 明天开会前我该准备些什么？` 试用一次。用 `/engine dot` 持续对话，`/engine codex` 返回本机任务。

1. **隧道与授权**　绑定本人微信或 QQ，停止两个通道的接收。在「Dot 主会话」展开「隧道与授权」，填写 [OpenAI 隧道 ID](https://platform.openai.com/settings/organization/tunnels) 和同一组织的[受限密钥](https://platform.openai.com/settings/organization/api-keys)，只授予 Tunnels Read / Use。勾选本人私聊，按需选择主动通知渠道。保存后在「消息连接」启动相应通道。
2. **ChatGPT 插件与订阅**　显示「隧道在线 · 待订阅」后，该区域会自动展开。在 [ChatGPT 插件](https://chatgpt.com/plugins) 中添加自定义 MCP 插件，命名为 Codex IM，选择同一隧道和「无需身份验证」。**只限自己的个人工作区，请勿共享**。密钥只填在本机设置页。
3. **确认订阅**　回到本机点「复制指令」，粘贴到你要延续的 **Dot 主会话**。显示「已订阅」后，核对授权私聊、主动通知和定时提醒的去向，再试发 `/dot 你好`。

<img src="docs/dot.png" alt="Dot 主会话已订阅，摘要列出已授权私聊、主动通知渠道和定时提醒去向，下方可复制私聊指令" width="100%">

**任务通知和定时提醒**

- 在 Dot 主会话说「检查完后，用 Codex IM 发一次结果到我的微信」。双渠道都允许时，未指定目标的主动通知默认发 QQ。一次只发一个私聊，失败不换渠道。
- 从微信或 QQ 发 `/dot 明早 9 点提醒我带护照，发回这里`。若 Dot 能创建定时任务并调用插件，到点只通知发起提醒的私聊。请确认任务已保存，并检查该私聊是否允许主动通知。[提醒规则与排障](docs/DOT.md#主动通知与定时提醒)

Dot 异步处理文字事件，可能需要等待审批。一次提问最多 2,000 字符，回复最多 4,800 字符，主动通知最多 1,800 字符。收到的正文不再带「Dot · 」前缀。[历次实测记录](docs/QUALITY.md#live-checks) · [账号要求与隐私](docs/DOT.md)

## 私聊指令

在「指令速查」输入指令或用途，点击结果复制，补齐参数后发给微信或 QQ 机器人。也可以直接在私聊里发送 `/help`。

**语音与引用**　微信、QQ 私聊和 QQ 群 @ 消息都能使用平台随消息提供的语音转写和引用文字。没有转写时请改发文字，引用只作参考。斜杠指令请单独打字发送。微信目前只接入本人私聊。

| 指令 | 用法 |
| --- | --- |
| `/help` · `/status` · `/config` | 查看指令、运行状态和私聊设置。`/status` 在 QQ 查询主动通知权限，在微信提示 24 小时回复窗口 |
| `/tools` | 查看本机 Codex 能力和已加载的 MCP 服务 |
| `/more` | 继续阅读本机 Codex 上一次长回复，每次最多再取 3 段 |
| `/dot 消息` | 单次联系 Dot 主会话，保留原对话对象 |
| `/engine` · `/engine dot` · `/engine codex` | 查看当前和默认对话对象，或切换后续私聊。`/engine default` 恢复本机选择 |
| `/new` · `/stop` | 新建未固定的本机 Codex 对话，或尝试中断当前任务。Dot 的上下文和任务请在主会话内管理 |
| `/model` · `/model 模型ID` | 查看模型列表或切换模型。`/model default` 恢复本机设置 |
| `/effort` · `/effort high` | 查看当前模型支持的推理强度或切换档位。`/effort default` 恢复本机设置 |
| `/permission read` · `write` · `full` | 在本机上限内切换权限。从较低权限切回完全权限需要在 60 秒内再发 `/permission full confirm` |
| `/prompt 先说结论，再给步骤` | 设置 Codex 私聊身份提示词。`/prompt` 只显示设置状态，`/prompt clear` 清除，`/prompt default` 恢复本机值 |
| `/reset` | 恢复本机模型、推理强度和身份提示词，保留当前权限 |
| `/file 报告/周报.pdf` | 在 Codex 模式下，将本机导出目录中的一个文件发送到当前私聊 |
| `/image 图表.png` | 在 Codex 模式下，把导出目录里的 JPG、PNG 发成可直接查看的图片 |

模型、推理强度、权限和身份提示词只影响本机 Codex。每个私聊同时处理一个前台任务。私聊偏好可跨重启保留，更新本机配置时对应覆盖值会重置。`/new` 不会删除 Codex 的旧记录。使用 Dot 时，先发送 `/engine codex` 再修改本机偏好。

**能用哪些工具？** 本机 Codex 私聊可使用原生命令、文件工具和已配置的 MCP 服务。实际能力受本机权限、网络和登录状态限制，需要临时审批的操作可能无法执行。可以问「现在几点，我能用哪些工具？」或「把导出目录里的周报.pdf 发给我」。文件需要先授权导出。Dot 使用自己的工具。[各聊天可用的工具](docs/CONFIG.md#聊天工具)

**长回复怎么读？** 私聊中的 Codex 和 Dot 会自动分段，一次最多发 3 段，每段不超过 1,800 个 Unicode 码点。本机 Codex 的回答超过 3 段时，发送 `/more` 继续读，QQ 私聊还会在支持的客户端显示可点的 `/more` 建议。每条回答最多保留 6 万个码点，续读内容只在内存中保存 15 分钟，重启后失效。如果 Dot 迟迟没有回复，可发 `/status` 查看投递进度。

**正在输入**　Windows 微信实测显示输入提示，QQ 显示三点气泡。其他客户端可能不同。[查看双端实测与延迟记录](docs/QUALITY.md#live-checks)

**代码和表格怎么显示？** Windows 微信实测可以显示标题、粗体、列表、引用、行内代码、带高亮和复制按钮的代码块，以及简单表格。QQ 支持一、二级标题、粗体、列表和引用，表格改成逐行文字，代码尽量保留原文方便复制。不同客户端显示可能有差异。[格式处理说明](docs/PROTOCOL.md#message-formatting)

## 定时任务与提醒

在微信、QQ 的本机 Codex 私聊中直接说「每周五下午五点根据进度.md 写周报」「我有哪些定时任务」「把周报改到四点」或「取消周报任务」。在 QQ 群里先 @ 机器人。Codex 通过 `im_schedule` 管理任务。自然语言创建后会直接确认时间和内容，斜杠指令还会附上编号。发 `/jobs` 可核对时间、内容和六位编号。

| 发给机器人 | 效果 |
| --- | --- |
| `一分钟后提醒我喝水` · `/remind 1m 喝水` | 一分钟后直接发文字，无需等待定时模型任务完成 |
| `/schedule 18:00 总结进度.md` | 下一个 18:00 让 Codex 执行一次 |
| `/remind 2030-05-01 08:30 带护照` | 在指定日期和时间提醒 |
| `/schedule daily 09:00 整理待办.md` | 每天上午九点执行 |
| `/schedule weekly 5 17:00 整理周报` | 每周五下午五点执行 |
| `/jobs` · `/edit 123456 18:00 [新正文]` · `/cancel 123456` | 查看、修改或取消。换成实际编号，省略新正文会保留原文 |

**只回原聊天。** 微信和 QQ 私聊各自独立，群内只能管理自己在本群创建的任务，结果全群可见。切到 Dot 后，自然语言交给 Dot 原生定时任务，以上斜杠指令仍管理本机任务。

本机接收后台按电脑时间执行。请保持接收开启。重启保留未来任务，错过不补发。更换工作区或权限会使相关任务失效。任务不能再安排任务。请勿在正文中放敏感信息。

**QQ 私聊和群聊**中，从原消息发出起 55 分钟内到期的一次性文字提醒可直接回复原消息。更晚的提醒、重复提醒和模型任务需要主动通知权限。发送 `/status` 可查询开关。微信受 24 小时回复窗口限制。[计时、权限与投递](docs/CONFIG.md#本机定时任务)

## 任务通知与文件

在桌面 Codex 会话里明确说出发送条件、渠道和内容。

> 跑完测试后，用 Codex IM 把通过和失败的数量发到我的 QQ 私聊。如有失败，只附第一个失败用例名。

> 把生成的周报放到授权导出目录。确认 PDF 能打开后，把 weekly.pdf 原文件发到我的 QQ 私聊。

**长任务建议用 QQ 私聊接收通知。** 在 QQ 机器人资料卡中开启「允许主动发消息」。普通单聊主动消息无需近期互动，仍受权限、频控和配额限制。[腾讯 QQ 消息规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)

**微信有 24 小时回复窗口。** 按腾讯 ClawBot 仓库协作者的说明，从你最后一次私聊机器人算起。超过 24 小时，Codex 和 Dot 的通知都可能收不到。先启动微信接收，再给机器人发 `/status` 即可重新互动。保持电脑在线不会延长窗口。[腾讯仓库答复](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836)

在 Codex 桌面端另建自动化时，请在任务里写清渠道，例如「每周五 17 点生成周报，用 Codex IM 把摘要发到我的 QQ 私聊」。执行时需能调用本机插件。桌面主动通知和文件省略渠道时默认发 QQ，失败不自动改发微信。任务中断或审批未通过时可能无法发送。

### 手机发给 Codex

微信、QQ 私聊先切到 `/engine codex`。在 QQ 群里通过 @ 菜单选中机器人，再加附件和问题。只发附件会尝试概述内容。Dot 只接收文字。

| 本机 Codex 接收范围 | 每条消息上限 | 支持的附件 |
| --- | --- | --- |
| 微信、QQ 私聊 | 9 件，合计 200 MiB | 静态图片、UTF-8 文本及源代码、PDF、DOCX、XLSX、PPTX |
| QQ 群 @ 消息 | 9 件，合计 50 MiB | 默认支持静态图片和合计 64 KiB 以内的文本。已获完全权限的群可用私聊格式 |

接收附件无需开启文件导出。一条消息的附件共用 5 分钟下载时间。临时文件在本轮结束后清理，提交的文字和分析结果可能留在 Codex 历史中。[格式、分辨率和权限](docs/CONFIG.md#私聊接收附件)

### 电脑发回手机

**文件导出默认关闭。** 在「工作区与文件」启用并指定专用导出目录。微信、QQ 私聊新安装默认单文件 **200 MiB**，可设为 1–200 MiB。升级保留原上限。QQ 大文件分片上传，手机收到一个附件。平台可能另有限制。

**直接看图**　私聊发 `/image 图表.png`，或在电脑上说「用 Codex IM 把图表.png 作为可预览的图片发到我的微信」。支持静态 JPG、PNG，最大 20 MiB，同时受导出上限和图片分辨率限制。要保留原文件，请用 `/file`。

插件检查路径、链接与常见敏感文件名，无法判断文件正文是否保密。平台受理不代表手机已收到，结果不明时请先核对。

## QQ 群聊

请群管理员邀请有群聊权限的机器人。启动 QQ 接收后，在「QQ 群聊」确认已开启 **「回复群里的 @ 消息」**，群友就能通过 QQ 的 @ 菜单选中机器人直接提问。新安装默认开启。升级时，已绑定 QQ 且从未设置过此开关的用户需要手动开启。

**回复开关和群权限适用于机器人所在的所有群、所有成员。** 回答全群可见，每人在每个群有独立对话，同群成员可以协作处理共享目录中的文件。群聊和私聊权限分开，群内发 `@机器人 /permission` 只能查看权限。

- **工作区读写（默认）**　群友可以在工作区的 `qq-groups/本群编号/` 下读写 UTF-8 文本，每份最多 1 MiB。选只读后只能列出和读取。这两档都不能执行本机命令。
- **完全权限**　必须在本机确认。开启后，**所有群成员都能让 Codex 执行本机命令、联网、读写工作区外的文件**。仅在机器人加入的所有群及其成员均可信时使用。

**群内定时任务**　发送「@机器人 每天九点整理待办.md」或「@机器人 /jobs」。请保持 QQ 接收和群回复开启。用「@机器人 /status」查询本群的主动通知权限。[群权限与定时任务](docs/QQ.md)

**主动通知**　在本机 Codex 中指定已保存的群别名，或直接提供群 OpenID。无需在本机开启群回复、登记群或先在群里互动。要 @ 一人，请明确指定该成员在本群的 OpenID。QQ 仍可能拒绝发送。微信仅支持本人私聊。[群通知和 @ 示例](docs/QQ.md#主动通知和--成员)

## 进一步了解

[配置与排障](docs/CONFIG.md) · [接口与信任边界](docs/PROTOCOL.md) · [测试与性能](docs/QUALITY.md) · [分发与上架](docs/DISTRIBUTION.md) · [提交问题](https://github.com/dawn2766/codex-im/issues)

[0.13.0 更新说明](https://github.com/dawn2766/codex-im/releases/tag/v0.13.0) · [插件图标 PNG](plugins/codex-im/assets/codex-im-69ceac2d.png) · [矢量标志 SVG](plugins/codex-im/assets/codex-im.svg)

感谢 [dsh-im](https://github.com/xmanrui/dsh-im) 为多渠道配置提供设计参考。Codex IM 是独立社区项目，与 OpenAI、腾讯无隶属关系。代码采用 [MIT 许可证](LICENSE)，第三方组件遵循各自许可。
