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

**Codex IM** 把你电脑上已登录的 Codex 接到微信和 QQ。私聊默认交给本机 Codex，也可以通过邮件联系 ChatGPT 中的 Dot。插件在本机运行，无需公网端口。只用 Codex 时，无需配置邮箱。

| 想做什么 | 在哪里操作 | 示例 |
| --- | --- | --- |
| 让 Codex 看一个项目 | 微信或 QQ 私聊 | 「检查最近的改动，列出最值得补的三个测试。」 |
| 问 Dot 一个问题 | [连接 Dot](docs/DOT.md) 后在私聊中发送 | `/dot 帮我把下周的出差准备列成清单` |
| 开新对话、切换推理强度 | 微信或 QQ 私聊 | 依次发送 `/new`、`/effort high`、`/config` |
| 任务完成后通知自己 | 电脑上的 Codex | 「全部检查结束后，把结论和失败项发到我的微信。」 |
| 收到原生附件 | 电脑上的 Codex | 「把导出目录中的 report.pdf 作为文件发到我的 QQ。」 |
| 邀请群友提问 | 已授权的 QQ 群 | 「@机器人 用一句话解释什么是回归测试。」 |

## 快速开始

> **从 0.5.0 升级**　[更新插件](docs/DISTRIBUTION.md#后续更新)即可，沿用原插件 ID、绑定和工作区。0.4.0 或更早版本请先[迁移旧版](docs/DISTRIBUTION.md#迁移旧版)。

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
- **源码开发**　在仓库根目录运行 `npm ci --ignore-scripts` 和 `npm run im -- settings`。纯终端使用 `npm run im -- setup` 和 `npm run im -- listen weixin` 或 `npm run im -- listen qq`。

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

### Dot

在 ChatGPT 中启用 [Dot 专属邮箱](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email)。先绑定微信或 QQ，暂停两个通道的接收，在「Dot」使用本人 ChatGPT 登录邮箱的应用专用密码或授权码验证并保存，再启动所需通道。邮件组件仅在验证时按需安装。

私聊发送 `/dot 明天开会前我该准备些什么？`，回信会转回原私聊。要持续联系 Dot，发送 `/engine dot`。消息经过个人邮箱服务商和 Dotmail，可能有延迟。插件不会附上本机 Codex 的历史、身份提示词、模型或权限设置。

要接收 **Dot 主动通知**，在「Dot」选择一个已绑定的目标私聊，保持对应通道接收。明确请 Dot 单独给本人发一封新邮件，主题用 `[Codex IM] 任务完成`。主动转发要求邮箱提供可信的发件认证结果。若 Dot 的当前任务已获准使用本机 Codex IM 工具，也可直接请求调用 `notify`。[邮箱支持范围、隐私和验证步骤](docs/DOT.md)

## 私聊指令

| 指令 | 用法 |
| --- | --- |
| `/help` · `/status` · `/config` | 查看帮助、任务状态及当前生效的私聊设置 |
| `/dot 消息` | 单次通过邮件联系 Dot，保留原对话对象 |
| `/engine dot` · `/engine codex` | 切换后续私聊的对话对象。`/engine default` 恢复本机选择 |
| `/new` · `/stop` | 为 Codex 开新对话，或为 Dot 开新邮件主题。停止请求无法撤回邮件或撤销已执行的操作 |
| `/model` · `/model 模型ID` | 查看模型列表或切换模型。`/model default` 恢复本机设置 |
| `/effort` · `/effort high` | 查看当前模型支持的推理强度或切换档位。`/effort default` 恢复本机设置 |
| `/permission read` · `write` · `full` | 在本机上限内切换权限。从较低权限切回完全权限需要在 60 秒内再发 `/permission full confirm` |
| `/prompt 先说结论，再给步骤` | 设置 Codex 私聊身份提示词。`/prompt` 只显示设置状态，`/prompt clear` 清除，`/prompt default` 恢复本机值 |
| `/reset` | 恢复本机模型、推理强度和身份提示词，保留当前权限 |
| `/file 报告/周报.pdf` | 从本机允许的导出目录取回一个文件 |

模型、推理强度、权限和身份提示词只影响本机 Codex。每个私聊同时运行一个本机任务。私聊偏好可跨重启保留，更新本机配置时对应覆盖值会重置。Codex 新对话不删除旧记录，Dot 新主题也不会清除 ChatGPT 中的记忆。

## 任务通知与文件

在桌面 Codex 会话里明确说出发送条件、渠道和内容。

> 跑完测试后，用 Codex IM 微信通知我通过和失败的数量。若失败，只附第一个失败用例名。

> 把生成的周报放到授权导出目录。确认 PDF 能打开后，把 weekly.pdf 原文件发到我的 QQ 私聊。

通知由当前 Codex 任务调用插件工具发出。任务提前中断、账号失效、客户端未批准调用或平台限流都可能影响发送。微信优先沿用最近一次本人私聊上下文，若推送被拒，请启动接收并先发送 `/status`。QQ 需允许机器人主动发消息。

**文件发送默认关闭。** 在「工作区」启用后，建议指定专用导出目录。默认单文件上限 20 MiB，QQ 最高 20 MiB，微信本地可设至 100 MiB，平台还可能收紧。插件检查路径、链接与常见敏感文件名，无法判断文件正文是否保密。平台受理不代表手机已收到，结果不明时请先核对。Dot 邮件桥只转发文字。

## QQ 群聊

请群管理员邀请有群聊权限的机器人。成员通过 QQ 的 @ 菜单选中机器人并发送 `/id 8810`，在电脑上核对请求，添加允许的成员并保存。**群内回复全群可见。** 每个群、每个成员的对话独立，群内仅允许文本问答，不能执行本机工具、读取项目、改权限或导出文件。

还可以为群设置别名并单独开启主动通知。群主需在 QQ 端允许机器人主动发言，@ 一位指定成员还需 Markdown 权限和该群已授权成员的 OpenID。微信仅支持本人私聊。[查看群授权、主动通知和 @ 示例](docs/QQ.md)

## 进一步了解

[配置与排障](docs/CONFIG.md) · [接口与信任边界](docs/PROTOCOL.md) · [测试与性能](docs/QUALITY.md) · [分发与上架](docs/DISTRIBUTION.md) · [提交问题](https://github.com/dawn2766/codex-im/issues)

[0.6.0 更新说明](docs/release-v0.6.0.md) · [插件图标 PNG](plugins/codex-im/assets/codex-im-69ceac2d.png) · [矢量标志 SVG](plugins/codex-im/assets/codex-im.svg)

感谢 [dsh-im](https://github.com/xmanrui/dsh-im) 展示的多渠道配置体验，以及 [SwanLab](https://github.com/SwanHubX/SwanLab) 的开源文档设计。Codex IM 是独立社区项目，与 OpenAI、腾讯无隶属关系。代码采用 [MIT 许可证](LICENSE)，第三方组件遵循各自许可。
