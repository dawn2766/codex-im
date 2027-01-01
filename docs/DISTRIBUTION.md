# 安装与发布路径

## 从 Codex 安装

当前仓库提供 [Codex 插件市场清单](../.agents/plugins/marketplace.json)。客户端会把插件复制到本机缓存。安装后可以在其他目录运行，无需保留源码仓库或单独的 Windows 快捷方式。**已装 0.4.0 或更早版本请先[迁移旧版](#迁移旧版)。**

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
codex plugin list -m codex-im-labs --json
```

这些命令跟踪默认分支。如需固定版本，请在第一条命令末尾加上 [`--ref v0.17.3`](https://github.com/dawn2766/codex-im/releases/tag/v0.17.3)。新建本地 Codex 对话，输入「打开 Codex IM 设置」，按[配置指南](CONFIG.md)绑定账号并启动接收。

首次配置通过 Codex 的安装引导技能和 `open_settings` 工具完成。安装引导会在会话中调用技能。[OpenAI 插件打包说明](https://developers.openai.com/plugins/build/plugins#add-an-onboarding-skill)

从 0.15.0 起，设置页直接复用后台管理器的 HTTP 服务。默认地址为 `http://127.0.0.1:3913/`。端口占用或被系统保留时，后台让操作系统分配临时端口。插件返回实际地址，也可以在「后台与诊断」复制。无需额外常驻进程、系统托盘图标或桌面快捷方式。[Node.js 端口监听说明](https://nodejs.org/api/net.html#serverlisten)

## 迁移旧版

自 0.5.0 起，插件 ID 为 `codex-im@codex-im-labs`。旧市场无法直接升级到这个 ID。以下步骤适用于在原电脑、原系统账户下迁移 0.4.0。更早的版本也请先停用旧入口并备份，未确认凭据格式时请重新扫码。

1. **退出旧后台。** 等待当前任务完成，关闭已启用的 Windows 登录恢复，在「后台与诊断」退出后台。独立监听在原终端停止。若安装过 Windows 版，先从快捷方式属性记下旧安装路径，再取消任务栏和开始菜单的固定，仅删除指向旧安装的桌面与开始菜单快捷方式。
2. **确认来源。** 运行下方两条命令。按 Codex IM 的显示名、发行版本和仓库或本地市场路径核对，记下旧插件完整 ID 和旧市场名称。已安装的新 ID 应保留。只用独立控制台的用户可跳过插件卸载。

   ```sh
   codex plugin list --json
   codex plugin marketplace list --json
   ```

3. **备份并复制私有数据。** 默认旧目录名为旧插件 ID 中 `@` 前的部分，位于 Windows 的 `%LOCALAPPDATA%` 或其他系统的 `$XDG_CONFIG_HOME`（默认 `~/.config`）下。独立控制台用户可从旧安装路径的 `Programs` 与 `app` 之间找到原目录名。若自定义过私有目录，使用原实际位置。保留原件，在**空的**[新版私有目录](CONFIG.md#目录与数据)中仅复制下列现有文件，限制为当前用户读写。目标已有配置或绑定时请停止复制，避免覆盖或混合账户。

   | 内容 | 保留的文件 |
   | --- | --- |
   | 工作区、对话设置、群别名 | `config.json` |
   | 微信绑定及会话状态 | `weixin.auth.json`、`weixin.state.json` |
   | QQ 绑定及会话状态 | `qq.auth.json`、`qq.state.json` |

   不复制锁、日志、运行缓存、`desktop-control.json` 或 `desktop-login.json`。新目录可用 `CODEX_IM_HOME` 指定。仅通过环境变量提供 QQ 密钥时，改用 `CODEX_IM_QQ_SECRET`。凭据留在本机，Windows 的凭据由当前用户 DPAPI 保护。默认工作区仍为 `~/.codex/im`，无需搬动工作文件或 Codex 历史。

4. **移除旧注册。** 把下列占位文字替换为第 2 步核对的值。只有在旧市场为该插件专用时才移除它。Windows 若提示占用，先关闭使用旧插件的 Codex 会话再试。

   ```sh
   codex plugin remove "旧插件完整ID"
   codex plugin marketplace remove "旧市场名称"
   ```

5. **安装并核对。** 按[安装步骤](#从-codex-安装)添加新市场及插件，按需重装 [Windows 入口](windows-install.md)。重开 Codex 并新建对话，输入「打开 Codex IM 设置」。检查账号、工作区、私聊权限和群回复，再启动接收。私聊发送 `/status` 和 `/config` 验证，必要时重新扫码并选择启动方式。保留备份直至验证完成。

## 后续更新

0.4.0 或更早版本请先[迁移旧版](#迁移旧版)。其他版本可保留本人账号绑定和工作区。等待当前任务结束。如需更换安装路径，请先在「后台与诊断」选「手动启动」以移除旧启动项，然后停止后台服务。

**跟踪默认分支**　刷新市场后重新安装插件。

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

**切换固定版本**　刷新市场会保留原标签。要切换到 [0.17.3](release-v0.17.3.md)，执行以下命令。

```sh
codex plugin marketplace remove codex-im-labs
codex plugin marketplace add dawn2766/codex-im --ref v0.17.3
codex plugin add codex-im@codex-im-labs
```

从 0.14.0 或更早版本切换到本机固定地址时，先在旧版「后台与诊断」退出后台，避免新版插件继续连接只支持一次性链接的旧后台。

仅使用原生插件的 Windows 用户，**升级后请在新建的本地 Codex 对话里说一次「打开 Codex IM 设置」**。依赖准备好后，插件会将原有启动项和随 Codex 启停的助手指向新版缓存目录。此操作不会强制结束旧会话，重新打开 Codex 后使用新版。

如已安装 [Windows 桌面入口](windows-install.md)，请同步升级安装包。安装程序会自动更新启动路径。请先在设置中核对以下内容，再启动需要的账号。

- **Windows 启动方式**　已开启登录恢复的继续在登录时启动，已保存关闭选择的继续手动启动。没有保存过偏好时默认随 Codex 桌面应用启停。可在「后台与诊断」切换。[启动与停止](CONFIG.md#启动与停止)
- **本人私聊**　QQ 和微信默认使用「完全权限」，升级保留明确保存的权限。绑定后即可直接回答和审批。追问回复序号或文字，审批时核对最新请求，单独发 `同意` 或 `拒绝`。[回答与审批](CONFIG.md#私聊回答与审批)
- **本机定时任务**　在原聊天发 `查看任务` 核对已有安排，QQ 群里先 @ 机器人。按名字说 `把周报改到 16:00` 或 `取消周报` 即可管理。[时间与权限](CONFIG.md#本机定时任务)
- **群聊身份**　所有 QQ 群共用「群聊 → QQ」中的提示词。微信仅支持本人私聊。[提示词作用范围](CONFIG.md#身份提示词如何生效)
- **QQ 群聊**　已绑定且从未设置过群回复的账号默认关闭群回复。开启前请检查机器人所在的所有群。群权限独立于私聊，默认允许每位群友读写本群目录的文本文件。只有完全可信的群才适合开启完全权限。主动通知支持别名和群 OpenID，需要禁止主动发言时请群主在 QQ 中关闭权限。
- **文件**　本机文件可以直接发到本人私聊，支持绝对路径和相对工作区的路径，单文件最多 200 MiB。旧的开关、目录和自定义大小上限不再生效。[文件发送](CONFIG.md#文件导出与图片视频预览)
- **Dot**　从 0.7 或 0.8 升级时，在 ChatGPT 的个人插件中刷新工具，再把新的[订阅指令](DOT.md#连接步骤)交给原主会话。从 0.5 或 0.6 升级时，请先撤销不再使用的旧授权，再[连接 Dot](DOT.md)。

## 完整卸载

`codex plugin remove codex-im@codex-im-labs` 只删除插件缓存和注册信息，不会执行插件卸载回调。因此私有数据、可选 Windows 控制台、市场源码缓存和登录启动项需要分别处理。这样设计可以让升级和重装保留账号绑定与设置。

需要智能体协助时，先在插件目录执行预览，不会删除文件：

```sh
node plugins/codex-im/src/cli.mjs uninstall
```

确认预览无误后，执行 `node plugins/codex-im/src/cli.mjs uninstall --confirm --remove-companion`。它会停止后台，并只删除经过归属校验的登录启动项、桌面和开始菜单旧入口。需要删除账号和本地运行数据时，才额外加入 `--purge-data`，然后执行 `codex plugin remove codex-im@codex-im-labs`。只有没有其他插件使用该市场时，才另外执行 `codex plugin marketplace remove codex-im-labs`。

手动流程如下。等待或取消任务，在「后台与诊断 → 启动方式」选择「手动启动」，停止所有监听并退出后台。确定不再保留数据后，删除 Windows 的 `%LOCALAPPDATA%\codex-im`，或删除 `CODEX_IM_HOME` 指定的目录。这里包含设置、QQ 和微信凭据、Dot 状态、日志、定时任务和缓存的 npm 依赖。若曾使用自定义 `CODEX_IM_HOME`，还要在停止所有实例后检查固定的 `%LOCALAPPDATA%\codex-im\tunnel-client`。不会删除 Codex 历史或 `CODEX_HOME\im` 工作区。

如果安装过可选 Windows 控制台，仅当 `%LOCALAPPDATA%\Programs\Codex IM\.codex-im-owner` 内容为 `io.github.dawn2766.codex-im.desktop` 时删除该目录。清理器会校验目标、参数、工作目录和描述后删除旧 Codex IM/Ternpost 桌面与开始菜单入口，同名自定义链接会保留。任务栏固定项需手动取消固定。

如果已经先移除了插件，请检查当前用户的 Windows 启动文件夹。只有当 `Codex IM Listener.vbs` 的内容指向 Codex IM 安装目录时才删除它，避免误删其他安装留下的同名启动项。

## 可下载的安装包

[0.17.3 发行页](https://github.com/dawn2766/codex-im/releases/tag/v0.17.3) 提供两个 ZIP，各附 SHA-256。

| 文件 | 用途 |
| --- | --- |
| [`Codex-IM-Marketplace-0.17.3.zip`](https://github.com/dawn2766/codex-im/releases/download/v0.17.3/Codex-IM-Marketplace-0.17.3.zip) | 完整解压到固定位置，在 `codex plugin marketplace add` 后提供该目录的绝对路径，再运行 `codex plugin add codex-im@codex-im-labs`。不需要从 Git 克隆 |
| [`Codex-IM-Desktop-0.17.3-Windows.zip`](https://github.com/dawn2766/codex-im/releases/download/v0.17.3/Codex-IM-Desktop-0.17.3-Windows.zip) | [Windows 桌面安装](windows-install.md)。适用于希望独立管理接收、在没有 Codex 会话的情况下配对的用户。会话内工具仍需要原生插件 |

首次打开插件设置时，如本机没有正在运行的管理器和所需 SDK，会在私有目录中按锁文件安装组件。仅查询状态和主动通知无需这一步。安装使用 npm 官方源、完整性校验和 `--ignore-scripts`。源码与 Windows 发行包复用已安装的同版本依赖。腾讯扫码包在 npm 上标为 UNLICENSED，发布包不包含供应商源代码。

两个 ZIP 均不内置隧道客户端。Windows x64 首次启动 Dot 连接时从 [OpenAI 官方 Release](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) 获取固定版本并校验；macOS 与 Linux 需在可信 PATH 中预装兼容客户端。普通 Codex 通道无需此程序。

## 能否上架官方公共目录

GitHub 自托管市场已可分发。官方公共目录对本地 stdio MCP 插件有单独的准入条件。发布者需确认组织具备合作方资格、取得本地 MCP 提交许可、完成身份验证、上传包并通过审核。本仓库的 GitHub Release 不代表通过官方审核。[OpenAI 桌面插件提交条件](https://developers.openai.com/plugins/deploy/desktop-only) · [提交与审核流程](https://developers.openai.com/plugins/deploy/submission)

## 维护者

同步 `package.json`、`package-lock.json` 和插件清单版本，将锁文件复制为 `plugins/codex-im/runtime-lock.json`。执行[验证流程](QUALITY.md) 后用 `python scripts/package-desktop.py` 构建两个确定性 ZIP。新增运行时文件时同步更新打包白名单。发布前核对包内文件与校验值，禁止带入真实账号、日志、密钥、运行缓存或个人目录。
