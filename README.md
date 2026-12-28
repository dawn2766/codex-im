[English](README.en.md) · **简体中文**

![Codex IM · A quiet line to your coding desk](docs/hero.svg)

# Codex IM

**让 Codex 随身可用。** 在微信或 QQ 给自己的机器人发任务，等待 Codex 完成；从 Codex 反向推送进度、报告和原生附件。不需要把电脑上的端口开放到公网，也不依赖 DeepSeek Harness。

![插件标识](plugins/ternpost/assets/icon.png)

| 扫码就绪 | 按需授权 | 双向消息 · 原生文件 |
| --- | --- | --- |
| 微信 iLink / QQ 官方扫码连接器 | 选项目、只读或工作区写入、角色预设 | 手机发任务、Codex 回答、PDF/ZIP 等文件 |

独立开源社区项目，非 OpenAI、腾讯或微信官方产品。

## Windows：不用命令行的控制台

> **更名说明：** Codex IM 原名 Ternpost（燕邮），仓库已原地更名，现有账号绑定、设置和历史对话均保留。技术层面的插件 ID、配置目录仍沿用原值，以免出现重复安装或丢失绑定。

[下载 Codex IM Desktop 0.3.1（Windows ZIP）](https://github.com/dawn2766/codex-im/releases/download/v0.3.1/Codex-IM-Desktop-0.3.1-Windows.zip) · [SHA-256 校验](https://github.com/dawn2766/codex-im/releases/download/v0.3.1/Codex-IM-Desktop-0.3.1-Windows.zip.sha256)

1. 先安装 Node.js **22.16+**（含 npm），确保 Codex 已登录。完整解压 ZIP，双击 **Install Codex IM.vbs**。安装器会从 npm 原始发布源获取已锁定的依赖；不需要管理员权限。
2. 双击桌面或开始菜单的 **Codex IM**。在「设置」选择项目目录，可浏览或检测 Codex，按需选择角色、模型和权限，然后保存。文件导出默认关闭；若需要，建议单独选择一个导出目录。
3. 在渠道卡片选微信或 QQ，点击绑定，按手机提示扫码。已有账号无需重绑。打开该渠道的监听后就可以关掉浏览器和终端。只希望从 Codex 发通知、不收任务，不需要常驻监听（微信仍需有效回复上下文）。
4. 要暂停收件，重新打开控制台，只停止相应渠道；要一起退出，在诊断页选择退出后台。电脑关机、离线或休眠时不能收任务。Windows 登录时恢复监听可手动开启，安装不会替你开启。登录恢复不会启动未选择的渠道，更改关键权限/绑定后需要重新确认。

![控制台界面，演示数据而非真实账户](docs/control-room.png)

**从 v0.2 升级：** 本机配置和绑定不变。旧终端仍在监听时，新界面会标注由外部进程占用；等待当前任务完成，在旧终端按 Ctrl+C，然后在控制台启动同一渠道。不要删除正在使用的锁。控制台只监听本机回环地址，不要转发其地址、验证码或临时登录链接。

[Windows 安装、迁移与卸载说明](docs/windows-install.md)。

## 01 / 安装或更新原生 Codex 插件

要求 Node.js **22.16+** 和支持 `codex plugin` 的 Codex。Dawn / Windows 的 Codex 0.180 系列已验证；Linux/Windows CI 覆盖 Node 22 和 24。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.3.1
codex plugin add ternpost@ternpost-labs
codex plugin list -m ternpost-labs --json
```

这是项目自己的 GitHub 插件源，不是官方商店上架。使用旧版固定标签的用户，先运行 `codex plugin remove ternpost@ternpost-labs`，再运行 `codex plugin marketplace remove ternpost-labs` 移除仅此插件的旧版本来源，然后按上面命令重新添加固定的 v0.3.1。独立的绑定配置仍保留。详细方式见 [版本发布页](https://github.com/dawn2766/codex-im/releases/tag/v0.3.1)。安装不会自动向任何人发送消息。

## 02 / 可选：命令行扫码向导（跨平台）

从[版本页](https://github.com/dawn2766/codex-im/releases/tag/v0.3.1)解压源码包，或克隆：

```sh
git clone --branch v0.3.1 --depth 1 https://github.com/dawn2766/codex-im.git
cd codex-im
npm ci --ignore-scripts
npm run im -- setup
```

**已有本地源码的话，进入该目录、更新到 v0.3.1 后运行 setup 即可。** 安装好的原生 Codex 插件只暴露发送/状态工具；交互式向导和接收监听来自这个轻量 companion。使用 Windows Terminal / PowerShell 7 或任意交互式终端，不要在无人值守管道里运行向导。

向导会引导你：

1. 选择 **微信 / QQ**，已有绑定默认保留。
2. 选择项目目录（明确确认绝对路径）；自动查找 PATH 上或正在运行的 Windows Codex CLI。只需本地 Codex 已登录；不读取你的登录令牌。
3. 选择权限和角色（下文说明），以及是否启用文件发送、限定导出目录。首次默认只读、文件关闭。
4. 用本人微信/QQ **扫描终端二维码**，在手机的官方授权界面确认。若需微信手机验证数字，在本机安全输入。QQ 使用腾讯官方扫码连接器；若平台返回已验证的扫码者 OpenID，直接绑定确认，否则按提示从本人私聊发送一次性短语。账户限制、平台审批仍可能要求 [QQ 开放平台](https://q.qq.com/) 手工配置，向导可在你明确同意后切换隐藏输入 AppID/AppSecret 的方式。
5. 是否立即接收任务由你选择；选“是”即开始监听。关闭前台终端即停止，不会偷偷安排自启动。

未授权时不预先扫码/发测试消息，不用把密钥发给 Codex 或别人。重新配置先停止两个渠道的监听，运行 `npm run im -- setup`；无需每次重新扫码。

## 03 / 手机端

绑定后发消息给接入的机器人**本人私聊**：

```text
帮我分析这次构建报错的原因。
/status
/preset reviewer
请对当前项目的实现做一次代码审查。
/file reports/review.pdf
/new
```

| 命令 | 行为 |
| --- | --- |
| 普通文字 | 进入本地 Codex，第一次开启会话，之后续接。返回最终文本；长回答请在 Codex 查看全文。 |
| `/status` | 查询是否忙碌、当前角色与权限。 |
| `/preset [assistant\|reviewer\|developer]` | 在三个固定任务角色间切换；不改变沙箱、身份或账号权限。 |
| `/file <文件路径>` | 明确要求传回导出目录中的一个文件。必须在本机启用文件发送；通过原生附件回复。 |
| `/new` | 下一次普通任务开启新会话。固定的本地 threadId 不会被手机替换。 |
| `/help` | 命令提示。 |

权限始终在本机配置。**只读**适合问答、审查；**工作区写入**允许在所选项目内进行 Codex 支持的修改。两者都请求关闭沙箱网络；当原生 Codex 要求命令或文件审批时，桥接不代为批准。回到电脑处理需要额外审批的任务。沙箱参数不能替代对已启用其他 MCP 集成的审查，只启用你愿意在此工作环境使用的集成。

身份 = 每渠道本人经验证账号与该渠道的会话绑定；角色 = `assistant` 日常助手、`reviewer` 代码审查、`developer` 开发执行风格。角色只是给模型的任务提示，不能提升权限、切换账号或覆盖原设置。模型默认沿用 Codex 本机配置；也可在控制台为每个渠道指定已可用的模型 ID。

选定旧会话：在本机配置对应渠道的 `threadId` 为会话链接中的 UUID，`workspace` 须匹配。不同渠道不要固定到同一会话，也不要在桌面同时操作桥接中的会话。重新绑定账号将清除旧的固定会话指向。

## 04 / Codex 推送消息和附件

新开 Codex 会话；如果工具未出现，重新打开 Codex。明确要求：

- “调用 Codex IM 的 status 看连接状态。”
- “用燕邮给我的 QQ 发消息：构建完成。”
- “用燕邮把导出目录下的 `报告.pdf` 发送到我的微信。”

工具为 `status`、`notify`、`notify_file`。每次发文件请明确指定路径及渠道，按 Codex 的原生工具审批操作。不支持选其它联系人或群发。也可用终端发送：

```sh
npm run im -- notify qq "构建完成"
npm run im -- notify-file weixin "reports/review.pdf"
```

**这是实际文件，不是下载链接。** QQ 调用官方原生附件上传，再发送文件媒体消息；微信走 iLink 原生文件上传协议、加密 CDN 字节及文件项消息。文件仍通过第三方平台传输，不是本方案提供的端到端加密。默认每文件 20 MiB；QQ 本版固定最多 20 MiB，微信可在本地配置提高到 100 MiB（实际平台限额可能更低）。文件必须来自用户允许的目录，禁止敏感凭据目录/常见凭据文件、目录、链接及越界路径；这不能识别一切敏感内容，**请不要把含密钥或私密数据的报告放入可导出目录**。

QQ 机器人主动消息与被动回复权限不同；微信需要近期有效回复上下文，所以首次绑定后用手机私聊发送一条普通消息，并让监听接收。平台权限、回复窗、文件大小及频率限制可能影响收发。服务端受理不是手机已收到。

## 05 / 可选：前台命令与核查

```sh
npm run im -- listen weixin
# 或在另一终端中执行
npm run im -- listen qq
npm run im -- doctor
```

Ctrl+C 停止监听。只有发送通知、不接收任务时，不需要常驻监听，但微信已有有效回复上下文仍是前提。接收手机任务必须保持 Codex 主机在线、CLI 可认证且监听运行。

本机配置与凭据保存在 Windows `%LOCALAPPDATA%/ternpost` 或 Unix `~/.config/ternpost`（也可用 XDG_CONFIG_HOME / TERNPOST_HOME）。Windows 使用当前用户 DPAPI 保护凭据；Unix 使用私有目录/文件权限，不提供静态加密。勿分享这些文件，也勿把 Windows 凭据复制到云端。仅需按向导修改，无需手工改 JSON；高级设置/旧安装兼容见 [配置说明](docs/CONFIG.md)。

**电脑关机后**，如果只想发送通知，可在另一台可信常在线主机上授权同一目标，安装 companion 并调用发送命令。不需要启动 Codex 推理，但不能执行离线桌面上的会话。此项目未托管云桥，也不是现成 Dot 连接器。

**验收说明：** 已实现并通过离线协议测试与原生插件发现；当前没有代用户真实扫码、发送真人消息或文件。首次平台实际接入需本人授权和一条非敏感测试消息/文件。

[设计协议](docs/PROTOCOL.md) · [质量复核与基准](docs/QUALITY.md) · [安装包及校验](https://github.com/dawn2766/codex-im/releases) · [MIT](LICENSE)
