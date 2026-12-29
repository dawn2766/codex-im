# Codex IM 0.15.0

后台运行时，在本机浏览器打开 [http://127.0.0.1:3913/](http://127.0.0.1:3913/) 即可调整配置。这个地址可以收藏，无需登录、定期授权、托盘图标或桌面快捷方式。设置页只监听本机，同机用户和程序也能修改配置。

首次使用、后台已退出或端口被占用时，在本地 Codex 对话中说「打开 Codex IM 设置」。插件会返回实际地址，默认浏览器启动失败时也可手动打开。在「后台与诊断」顶部可以复制实际地址。备用端口会标为临时地址。

## 设置修复

- Codex 升级移走旧版可执行文件后，保存群身份提示词不再因旧路径失效而失败。手动修改路径时仍会校验新文件。
- 工作区、导出目录和 Codex 文件选择窗口会置顶。等待时仍可编辑或切换页面，点「取消选择」即可重试。关闭页面会一并关闭选择窗口。
- 私聊和 QQ 群的本机任务默认限时 60 分钟。升级保留已保存的值，可在「工作区与文件」调整。平台消息回复窗口不变。

## 升级与验证

升级前请等待当前任务结束，在旧版「后台与诊断」退出后台。按[更新说明](https://github.com/dawn2766/codex-im/blob/v0.15.0/docs/DISTRIBUTION.md#后续更新)升级原生插件，再在新建的 Codex 对话里打开设置。

已安装独立 Windows 后台的用户请同步升级 Desktop 包。完整解压后运行 `node .\setup\install.mjs --no-shortcuts` 可保留已有快捷方式，不创建新快捷方式。

Windows 本地通过 381 项测试，并验证了 Edge 设置页、Windows 选择窗口、安装升级和原生插件工具。测试未向实际联系人或群发送消息。

[设置与排障](https://github.com/dawn2766/codex-im/blob/v0.15.0/docs/CONFIG.md) · [Windows 安装](https://github.com/dawn2766/codex-im/blob/v0.15.0/docs/windows-install.md) · [验收记录](https://github.com/dawn2766/codex-im/blob/v0.15.0/docs/QUALITY.md)
