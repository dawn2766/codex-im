# 配置与排障

在新的本地 Codex 对话中说「打开 Codex IM 设置」。日常配置不需要手动改文件。保存时，界面会列出需重启的受管通道。任务中断不会撤销已有改动。独立运行的命令行监听需要在原终端停止。

## 目录与数据

| 内容 | 位置与用途 |
| --- | --- |
| IM 工作区 | `CODEX_HOME/im`，未指定则为 `~/.codex/im`。启动接收或保存设置时创建。可换成已存在的绝对路径。微信和 QQ 私聊共享工作区，各有独立会话 |
| Codex 历史 | 由本机 Codex 管理。`/new` 解除自动会话关联，旧对话仍在。群聊使用临时上下文 |
| 插件设置与凭据 | Windows 为 `%LOCALAPPDATA%\codex-im`，其他系统为 `$XDG_CONFIG_HOME/codex-im` 或 `~/.config/codex-im`。`CODEX_IM_HOME` 可指定独立的私有目录。升级前请看[旧版迁移](DISTRIBUTION.md#迁移旧版) |
| 通道状态 | 私有目录下的 `qq.state.json` 与 `weixin.state.json`。含会话引用、去重记录、私聊覆盖值、接收游标或群授权候选项。不要分享这些文件 |
| 启动与诊断 | Windows 登录恢复默认关闭。启用时只记录已在本机启动的受管通道。更换绑定、目录、权限或模型后需重新开启。日志记录通道状态变更，达到 32 KiB 时轮转 |

Windows 使用当前用户的 DPAPI 保护凭据。其他平台使用本地私有文件。设置和指令状态不是加密保险箱，请勿在身份提示词中存放密码。使用独立导出目录，切勿共享整个用户目录、插件状态或 Codex 私有文件。

## 高级配置

若要自行管理 `config.json`，先停止接收并关闭设置页，保留已绑定的 `owner`、`appId` 和其他已有字段。以下只展示可选项，**不要用示例覆盖已有文件**。

```json
{
  "codexPath": "",
  "filesEnabled": false,
  "fileRoot": "",
  "fileMaxMiB": 20,
  "turnTimeoutMinutes": 30,
  "qq": {
    "groups": [],
    "permission": "read-only",
    "model": "",
    "effort": "",
    "preset": "assistant",
    "prompt": ""
  },
  "weixin": {
    "permission": "read-only",
    "model": "",
    "effort": "",
    "preset": "reviewer",
    "prompt": "先给结论，说明验证过什么。"
  }
}
```

- 省略 `workspace` 使用默认值，显式空串表示仅通知。自选目录需已存在。`codexPath` 留空自动检测，Windows 请指定实际的 `codex.exe`。安装目录因桌面更新变化时可重新检测。
- `permission` 同时是本机初始权限和手机可切换的上限。`read-only`、`workspace-write` 默认禁止沙箱联网，桥接进程拒绝额外审批。`danger-full-access` 关闭沙箱和逐次审批，启用后私聊立即拥有完全权限。调低后再从手机恢复需要限时确认。系统权限与组织策略仍然生效。
- `model` 和 `effort` 留空沿用默认值。用 `/model`、`/effort` 查看当前支持的选项。`preset` 支持 `assistant`、`reviewer`、`developer`。`prompt` 最长 2,000 个字符，会随私聊任务以用户级指令发给模型。
- 可手动设置 `threadId` 为同一工作区的空闲 Codex 会话 UUID。两个通道不可共用同一固定会话。固定后 `/new` 不可用，先清空 `threadId`。优先使用自动创建的专用会话。
- `fileRoot` 可指定已有导出目录，留空跟随工作区。`filesEnabled` 默认关闭。`fileMaxMiB` 为 1–100 的整数，QQ 最多 20 MiB。`turnTimeoutMinutes` 为 1–180 的整数，超时会尝试中断任务。平台回复窗口可能更短。
- `qq.groups` 中每项含 `id`、`members`、`alias`、`notify`。详见 [QQ 群聊](QQ.md)。群别名仅用于已授权推送。更换 QQ 绑定会清空群授权。

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| 找不到设置工具 | 确认插件已启用并新建本地对话。检查 Node.js、npm 与 registry.npmjs.org。旧控制台仍在运行时，先退出后台再重开 |
| 微信无法通知 | 绑定本人微信、启动接收后私聊机器人 `/status`。登录过期需重新绑定。避免重复发送结果不明的文件 |
| QQ 无法扫码或收信 | 可手工输入已有机器人 AppID 与 AppSecret。检查测试成员、IP 白名单、网关及消息权限。群内需通过 QQ 菜单 @ 机器人 |
| 提示无法隔离群聊 | 更新本机 Codex。缺少工具隔离能力时群任务会被拒绝 |
| 接收中却无法执行任务 | 检查电脑是否在线、Codex 是否已登录、模型是否可用、工作区是否存在。查看本机对话确认状态后再决定是否重试 |
| 有外部监听 | 在原终端停止对应进程。管理器只回收已确认退出的受管锁。不要删除活跃锁或账号文件 |
| 想断开绑定 | 在连接管理中停止接收并解绑。如需撤销平台授权，还需在微信或 QQ 端操作。退出后台后再移除插件 |

源码模式下，`npm run im -- doctor` 仅读取本机状态。`setup` 是交互向导。`init` 只创建新配置。命令行手动绑定 QQ 使用本机环境变量 `CODEX_IM_QQ_SECRET` 和私聊一次性短语。不要粘贴凭据到聊天、日志或问题报告。
