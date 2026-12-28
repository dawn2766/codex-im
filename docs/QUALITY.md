# Verification · Codex IM 0.6.0

The test suite uses disposable profiles, synthetic credentials and mocked provider traffic. CI runs on Windows and Ubuntu with Node.js 22 and 24.

| Check | What it establishes |
| --- | --- |
| Unit and integration tests | Binding and PIN flows, prompt and model choices, mobile permission migration, duplicate and busy behavior, interruption, stale settings, file restrictions, rebind during selection, provider errors, group isolation, aliases, optional mentions, upgrade and rollback |
| Native Codex | A clean marketplace installation discovers all five tools through the actual app-server. The isolated engine smoke uses a local mock Responses endpoint. Two group turns have no tools or private identity. Four private turns check the model and reasoning level while setting, changing, clearing and restoring a separate user-level identity prompt |
| Dotmail | Synthetic SMTP, IMAP and IM fixtures cover provider restrictions, verification without sending mail, reply correlation, proactive sender checks, channel separation, prompt isolation, duplicate suppression and uncertain delivery |
| Browser | Edge at desktop and compact widths. Configuration, risk confirmation, saved preferences, listener restart, one-time sign-in, background receipt of a simulated WeChat `/status` while the browser is closed and clean shutdown |
| Windows installer | ZIP extraction, pinned npm packages, generated shortcuts, Unicode and short paths, upgrading a running disposable manager and preserving unrelated files |
| Dependency check | `npm audit --omit=dev` checks production dependencies against the registry's current advisories |

## Performance sample

A local Windows run on Node 24.16 processed 150 fresh receipts with a median of 2.2 ms and a 95th percentile of 3.1 ms. Rejecting 10,000 duplicates took 4.7 ms in total. Run `npm run bench` to measure your machine. These figures cover local processing and atomic state writes. Network traffic, the browser, Codex inference and optional mail components are excluded. File upload memory grows with file size. Interactive load and delivery latency depend on your machine and account.

## Repeat locally

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run bench
node scripts/smoke-mcp.mjs
node scripts/smoke-desktop.mjs
node scripts/smoke-codex-engine.mjs
node scripts/smoke-codex-plugin.mjs codex 0.6.0
python scripts/package-desktop.py
node scripts/smoke-marketplace.mjs
```

The plugin discovery check requires the installed native plugin. The engine check requires a compatible local Codex executable. Pass its absolute path as the first argument if needed. The browser and installer checks on Windows use disposable locations.

```powershell
node scripts/smoke-desktop.mjs "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.6.0-Windows.zip
```

Real phone pairing, model quality, end-to-end delivery, QQ group permissions and notifications on a specific account require separate live verification. The Dotmail tests do not send email or measure real provider authentication headers, response times or delivery rates. A successful mock, a process lock or a provider acceptance cannot establish that a message reached a phone.
