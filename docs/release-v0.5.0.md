# Codex IM 0.5.0

**已有安装请先[迁移配置与绑定](https://github.com/dawn2766/codex-im/blob/v0.5.0/docs/DISTRIBUTION.md#迁移旧版)。** 新版更换了插件 ID、市场名称、Windows 安装路径和私有配置目录。直接刷新旧市场无法完成迁移。

## 本版变化

- 插件 ID 统一为 `codex-im@codex-im-labs`，MCP 服务名为 `codex-im`，源码与市场包内路径为 `plugins/codex-im`。
- 插件详情、输入框和 Windows 快捷方式沿用 0.4.0 的新版图标，并更新图标文件路径。若任务栏仍显示旧图标，请取消固定旧入口，重新固定新版快捷方式。
- Windows 私有目录为 `%LOCALAPPDATA%\codex-im`，其他系统默认为 `~/.config/codex-im`，支持 `XDG_CONFIG_HOME`。自定义目录和 QQ 密钥分别使用 `CODEX_IM_HOME`、`CODEX_IM_QQ_SECRET`。默认工作区仍为 `~/.codex/im`。

## 首次安装

准备好支持插件市场的本机 Codex、Node.js 22.16+、npm 和 Git。

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.5.0
codex plugin add codex-im@codex-im-labs
```

新建本地 Codex 对话并输入「打开 Codex IM 设置」。确认绑定、权限和工作区后启动接收，私聊发送 `/status` 与 `/config` 检查。

- **Codex-IM-Marketplace-0.5.0.zip** 供无需 Git 的本地安装。完整解压到固定位置，保留隐藏目录，将第一条命令换成 `codex plugin marketplace add "解压目录的绝对路径"`。
- **Codex-IM-Desktop-0.5.0-Windows.zip** 提供可选的桌面与开始菜单入口。完整解压后运行 `Install Codex IM.vbs`。程序安装至 `%LOCALAPPDATA%\Programs\Codex IM\app`。会话内工具仍需安装原生插件。

[中文指南](https://github.com/dawn2766/codex-im/blob/v0.5.0/README.md) · [English and migration guide](https://github.com/dawn2766/codex-im/blob/v0.5.0/README.en.md#migration) · [Windows 安装](https://github.com/dawn2766/codex-im/blob/v0.5.0/docs/windows-install.md) · [历史版本](https://github.com/dawn2766/codex-im/releases)
