# Codex IM 0.4.0

在新的本地 Codex 对话中说 **「打开 Codex IM 设置」**，即可管理微信、QQ、权限和后台接收。插件内置安装引导、示例提示和界面预览。设置页在本机浏览器中打开。

## 升级

使用 Git 市场的用户请先退出上一版后台，再运行以下命令。

```sh
codex plugin marketplace upgrade ternpost-labs
codex plugin add ternpost@ternpost-labs
```

首次安装将第一条换成 `codex plugin marketplace add dawn2766/codex-im`。需要支持插件市场的本机 Codex 和带 npm 的 Node.js 22.16+。

若原市场固定在旧版标签，请按[切换固定版本](https://github.com/dawn2766/codex-im/blob/main/docs/DISTRIBUTION.md)操作，普通刷新会保留原标签。

- **Codex-IM-Marketplace-0.4.0.zip** 可解压到固定目录作为本地市场。保留隐藏文件夹，执行 `codex plugin marketplace add "解压目录的绝对路径"` 后安装同一插件 ID。
- **Codex-IM-Desktop-0.4.0-Windows.zip** 提供可选的 Windows 桌面和开始菜单入口。已用过独立控制台的用户请同步升级。完整解压并运行 `Install Codex IM.vbs`。两种 ZIP 均附校验文件。

## 本版更新

- 新安装的工作区默认为 `~/.codex/im`，可指定项目。已有配置沿用原目录，点「恢复默认」可迁移。切换工作区保留原生历史。文件导出跟随工作区时，请重新核对范围。
- 分通道配置模型、推理强度、身份提示词与权限。支持 `/new`、`/stop`、`/model`、`/effort`、`/permission`、`/prompt`、`/config` 等。初始只读。完全权限会放开沙箱和命令审批，请谨慎开启。
- 桌面任务可按指令发送微信或 QQ 通知与指定原生附件。文件发送需本机明确授权。微信会优先使用最近的私聊上下文。
- QQ 群采用群和成员双重授权、无工具临时会话。群通知需本机启用别名和群主开启主动发言。@ 单个授权成员需 Markdown 权限。微信仅支持本人私聊。
- 新图标、双语设置、后台管理、工作区和文件授权、状态诊断及保存后按需重启。

本机已通过 113 项自动化测试、真实 Codex 配合本地模拟模型、Edge 界面验证和两个 ZIP 的隔离安装测试。未向真实手机或群组发送测试消息。平台权限、限流、模型可用性及送达状态请以实际账号为准。

[使用说明](https://github.com/dawn2766/codex-im#快速开始) · [QQ 群配置](https://github.com/dawn2766/codex-im/blob/main/docs/QQ.md) · [验证范围](https://github.com/dawn2766/codex-im/blob/main/docs/QUALITY.md)
