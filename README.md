[English](README.en.md) · **简体中文**

![燕邮 Ternpost · A quiet line to your coding desk](docs/hero.svg)

# Ternpost · 燕邮

从自己的微信或 QQ 私聊，给电脑上的 Codex 留一句话。燕邮把问题送进你选定的工作区，再把最终回答捎回来。它也可以反过来工作：在 Codex 里说“把这段摘要发给我”，只发给你绑定的账号。

**一位主人 · 每个渠道一个私聊 · 不需要公网端口。** 独立社区项目，非 OpenAI、腾讯或微信官方产品。

```text
你在手机上  →  “上次评估还剩哪两项？”
燕邮       →  同一工作区的 Codex 会话（只读）
你         →  /status
燕邮       ←  工作状态；结束后，把最终答复送回私聊
```

## 你需要哪一部分？

| 目的 | 运行什么 | 条件 |
| --- | --- | --- |
| Codex 给自己发通知 | 原生插件的 `notify` 工具 | 先绑定账号。QQ 主动消息需平台授权；微信需要有效回复上下文。 |
| 手机提问、继续对话 | 上述绑定 + 对应渠道的 `listen` | 电脑保持开机，Codex 已登录。不需要把本地端口暴露到公网。 |
| 关机后收通知 | 在另一台常在线的可信主机上配置并调用 `notify` | 不需要运行 Codex 推理；**不能续跑关机电脑上的任务**。此仓库不提供云托管，也不是已接入 Dot 的连接器。 |

## 01 / 安装插件

要求 Node.js **22.16+**，以及支持 `codex plugin` 的 Codex。已在 Windows 的 Codex 0.180 系列验证；Windows 上 Node 需可从 PATH 启动。如果只有桌面应用，在它运行时用 PowerShell 查找同目录中的 `resources\codex.exe`，或安装官方 Codex CLI。

```sh
codex plugin marketplace add dawn2766/ternpost --ref v0.1.0
codex plugin add ternpost@ternpost-labs
codex plugin list -m ternpost-labs --json
```

这是**项目自己的 GitHub 插件源**，并非官方市场上架。安装不申请权限、不登录机器人、不自动监听或发消息。新开一个 Codex 会话，调用燕邮的 `status` 可离线检查配置。若新工具暂未出现，请重新打开 Codex。

## 02 / 只绑定自己的私聊

从[版本页](https://github.com/dawn2766/ternpost/releases/tag/v0.1.0)解压源码包，或：

```sh
git clone --branch v0.1.0 --depth 1 https://github.com/dawn2766/ternpost.git
cd ternpost
npm ci --ignore-scripts
npm run im -- init
```

`init` 打印配置文件位置，不覆盖已有设置。将 `workspace` 改为**存在的绝对项目目录**；若 `codex` 不在 PATH 中，将 `codexPath` 设为真实的 `codex.exe` 路径（不是桌面 UI 的可执行文件）。Windows 可用正斜杠，例如 `D:/work/my-project`。只发通知、不接收任务时，可留空工作区。

**微信（iLink）**：运行 `npm run im -- pair weixin`，在本人设备上扫描终端显示的临时码并确认。然后运行 `npm run im -- listen weixin`，用微信给接入的机器人发一条文字。这不是用个人微信号给任意好友群发；绑定只接受扫码确认的本人私聊。若平台显示手机确认数字，只在运行绑定的本机终端输入；不支持的验证状态会中止；勿将二维码、令牌或聊天上下文发给他人。

**QQ（机器人 C2C）**：在 [QQ 开放平台](https://q.qq.com/) 自行创建机器人，启用可用的单聊事件及发送权限；若后台要求，请配置出口 IP 白名单和沙箱测试成员。在配置的 `qq.appId` 填入 AppID。**不要在聊天、命令历史或 Git 中粘贴 AppSecret**。在 PowerShell 7 本机运行：

```powershell
$env:TERNPOST_QQ_SECRET = Read-Host 'QQ AppSecret' -MaskInput
try { npm run im -- pair qq } finally { Remove-Item Env:TERNPOST_QQ_SECRET }
npm run im -- listen qq
```

QQ 绑定会打印一次性短语。三分钟内，从你自己的 QQ 与**该机器人**的私聊发送此短语。验证成功后保存平台返回的专属 OpenID，**不是 QQ 号码**。已有绑定不会被主动替换。Windows 凭据用当前用户 DPAPI 保护；Linux/macOS 用私有目录及 0600 文件（不提供静态加密）。去哪台主机运行，就在哪台主机授权；不要复制 Windows 的 DPAPI 密文到服务器。

## 03 / 使用

- **在手机提问**：监听运行后，发一条新文字。首次会在工作区新建会话，同渠道此后继续该会话。想指定现有会话，在本机把 UUID 写入对应渠道的 `threadId`；目录须相同。优先使用专用会话；继续已有会话时，后续仍可能沿用只读权限。不要同时在桌面或两个监听器操作同一会话。
- **查进度**：私聊发送 `/status` 查询忙闲。结束后只返回最终文本，长回答节选并提示回 Codex 看全文。不会同步思维过程、工具日志、历史消息、附件，也不假装提供逐字直播。
- **主动通知**：在 Codex 明确要求“用燕邮把‘构建完成’发到我绑定的 QQ”，或在已配置的主机上运行 `npm run im -- notify qq "构建完成"`。程序只能给绑定目标发，不能指定其他号码。微信需最近的有效上下文；QQ 主动发送受平台权限、窗口、频率等限制。上游受理不等于手机已收到。
- **停止/核查**：Ctrl+C 停掉监听，不安排自启；`npm run im -- doctor` 仅检查本地配置，不发请求。配置默认在 Windows `%LOCALAPPDATA%/ternpost`、其他系统的 `$XDG_CONFIG_HOME/ternpost` 或 `~/.config/ternpost`，可用 `TERNPOST_HOME` 指定绝对目录。调试请勿公开目录内容。
- **安全边界**：远程会话请求只读、禁止沙箱网络访问；发给桥接的命令/文件审批直接拒绝。需要写代码、运行需批准的命令或处理交互授权时，请回到桌面。沙箱不等于屏蔽你已配置的所有 MCP 集成；请使用仅含所需连接器的 Codex 环境。只有持有你绑定账号的人应能够提问；不要让机器人接触不应通过 IM 返回的工作区信息。

## 失败时怎么判断

| 现象 | 优先检查 |
| --- | --- |
| 能看到工具，收不到任何私聊 | 安装插件不会开启监听；确认对应 `listen` 仍在运行。只支持绑定账号发来的新鲜单聊文本。 |
| QQ 能回，但不能主动推送 | 被动回复与主动私信权限不同。核对平台权限、测试成员、出口 IP；不要重复重发可能已受理的消息。 |
| 微信提示无上下文或登录失效 | 先从绑定账号发新文字；令牌被撤销时运行 `npm run im -- pair weixin --replace` 重新扫码。等待窗口很久的模型答案可能无法送达。 |
| 意外退出后提示已有监听 | 核实原 PID 对应的进程确已退出后，仅删除当前渠道的 `.lock` 文件再启动。不要盲删并启动两个实例。 |
| 看不到刚才的长回答 | 在对应本机 Codex 会话查看。若客户端报告超时/断连，先查任务是否已执行，再决定是否重试。 |

[协议与设计](docs/PROTOCOL.md) · [质量复核与基准](docs/QUALITY.md) · [安装包与校验值](https://github.com/dawn2766/ternpost/releases) · [MIT 许可证](LICENSE)
