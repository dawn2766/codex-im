# 安装与发布路径

## 从 Codex 安装

当前仓库提供 [Codex 插件市场清单](../.agents/plugins/marketplace.json)。客户端会把插件复制到本机缓存。安装后可以在其他目录运行，无需保留源码仓库或单独的 Windows 快捷方式。插件技术 ID `ternpost@ternpost-labs` 与旧版兼容。

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add ternpost@ternpost-labs
codex plugin list -m ternpost-labs --json
```

如需固定版本，首次添加时使用 `codex plugin marketplace add dawn2766/codex-im --ref v0.4.0`。默认跟踪分支的用户可通过 `codex plugin marketplace upgrade ternpost-labs` 刷新后重新执行安装命令。

**已固定旧标签的用户**　普通刷新仍会保留原版本。先退出旧后台，移除旧市场来源，再添加目标标签。以下操作保留独立存放的账号配置。若 Windows 提示缓存正在使用，关闭占用旧版本的 Codex 会话后再安装。

```sh
codex plugin marketplace remove ternpost-labs
codex plugin marketplace add dawn2766/codex-im --ref v0.4.0
codex plugin add ternpost@ternpost-labs
```

Codex 提供安装引导技能、示例提示、技能和 MCP 工具。当前公开清单里未找到像 DSH 那样可由插件嵌入任意原生设置表单的扩展点。这里用 `onboardingSkill` 和 `open_settings` 打开仅监听本机的设置页。浏览器、Windows 入口和命令行使用同一配置及后台实例。[OpenAI 插件打包说明](https://developers.openai.com/plugins/build/plugins) · [参考项目 dsh-im](https://github.com/xmanrui/dsh-im)

## 可下载的安装包

[GitHub Releases](https://github.com/dawn2766/codex-im/releases/latest) 提供两个 ZIP，各附 SHA-256。

| 文件 | 用途 |
| --- | --- |
| `Codex-IM-Marketplace-0.4.0.zip` | 完整解压到固定位置，在 `codex plugin marketplace add` 后提供该目录的绝对路径，再运行 `codex plugin add ternpost@ternpost-labs`。不需要从 Git 克隆 |
| `Codex-IM-Desktop-0.4.0-Windows.zip` | [Windows 桌面安装](windows-install.md)。适用于希望从开始菜单管理接收、在没有 Codex 会话的情况下配对的用户。会话内工具仍需要原生插件 |

首次打开插件设置时，如本机没有正在运行的管理器和所需 SDK，会在私有目录中按锁文件安装组件。仅查询状态和主动通知无需这一步。安装使用 npm 官方源、完整性校验和 `--ignore-scripts`。源码与 Windows 发行包复用已安装的同版本依赖。腾讯扫码包在 npm 上标为 UNLICENSED，发布包不包含供应商源代码。

## 能否上架官方公共目录

GitHub 自托管市场已可分发。官方公共目录对本地 stdio MCP 插件有单独的准入条件。发布者需确认组织具备合作方资格、取得本地 MCP 提交许可、完成身份验证、上传包并通过审核。本仓库的 GitHub Release 不代表通过官方审核。[OpenAI 桌面插件提交条件](https://developers.openai.com/plugins/deploy/desktop-only) · [提交与审核流程](https://developers.openai.com/plugins/deploy/submission)

## 维护者

同步 `package.json`、`package-lock.json` 和插件清单版本，将锁文件复制为 `plugins/ternpost/runtime-lock.json`。执行[验证流程](QUALITY.md) 后用 `python scripts/package-desktop.py` 构建两个确定性 ZIP。新增运行时文件时同步更新打包白名单。发布前核对包内文件与校验值，禁止带入真实账号、日志、密钥、运行缓存或个人目录。
