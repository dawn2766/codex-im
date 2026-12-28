# Ternpost 0.3.0 · Control Room

**双击即开，不必再守着终端。** Download **Ternpost-Desktop-0.3.0-Windows.zip**, extract the whole folder, then double-click **Install Ternpost.vbs**. Requires Windows, Node.js 22.16+ with npm, and locally authorized Codex. The installer fetches the pinned dependencies directly from npm. Open **Ternpost Control Room** from the desktop or Start menu.

- 本地图形化配置：微信和 QQ 扫码、验证码与私聊绑定，项目/模型/身份/权限、文件导出、渠道状态及诊断。可在中英文间切换。
- Independent hidden listener workers: close the browser and keep receiving. Stop one channel or quit the manager explicitly. Windows sign-in restore is optional, limited to explicitly selected channels and **off by default**. A sleeping or powered-off host cannot receive.
- Existing v0.2 account bindings and native tools remain compatible. Finish any existing CLI task and stop the old listener yourself before starting the same channel in the control room. The installer never takes over another listener or turns on sending permissions.
- Local-only browser management with single-use launcher links, HTTP-only cookies and an origin-scoped proof. No public port, external QR renderer, blanket permissions or new cloud relay.
- Tested on Windows using a real browser, isolated desktop installation and mock providers. No real-account QR authorization or test message was performed for this release.

[中文指南](https://github.com/dawn2766/ternpost/blob/v0.3.0/README.md) · [English](https://github.com/dawn2766/ternpost/blob/v0.3.0/README.en.md) · [Verification](https://github.com/dawn2766/ternpost/blob/v0.3.0/docs/QUALITY.md)
