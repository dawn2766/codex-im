# Codex IM 0.17.3

本版安装器不再创建桌面或开始菜单快捷方式。升级成功后，会按目标、参数、工作目录和描述校验并删除旧 Codex IM/Ternpost 入口，同名自定义链接会保留。任务栏固定项仍需手动取消固定。

新增安全卸载辅助命令。智能体可先运行 `node plugins/codex-im/src/cli.mjs uninstall` 预览计划，再在明确确认后使用 `--confirm --remove-companion` 清理管理器、登录项和旧入口。只有确定删除账号数据时才加入 `--purge-data`。`codex plugin remove codex-im@codex-im-labs` 仍只删除插件缓存，市场源码和私有数据需要单独处理。

请按[更新说明](https://github.com/dawn2766/codex-im/blob/v0.17.3/docs/DISTRIBUTION.md#后续更新)升级插件。已安装 [Windows 桌面入口](https://github.com/dawn2766/codex-im/blob/v0.17.3/docs/windows-install.md)的用户请同步升级，并核对旧入口清理结果。
