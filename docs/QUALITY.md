# Verification · Codex IM 0.4

The test suite uses disposable profiles, synthetic credentials and mocked provider traffic. Local verification used Windows, Node.js 24.16 and Codex CLI 0.180.0-alpha.5.1. CI runs on Windows and Ubuntu with Node.js 22 and 24.

| Check | What it establishes |
| --- | --- |
| Unit and integration tests | Binding and PIN flows, role and model choices, permission ceilings, duplicate and busy behavior, interruption, stale settings, file restrictions, rebind during selection, provider errors, group isolation, aliases, optional single-member mentions, upgrade and rollback |
| Native Codex | A clean marketplace installation discovers all five tools through the actual app-server. The isolated engine smoke uses a local mock Responses endpoint. Two group turns have no tools or private identity. Two private turns use the intended identity, model and reasoning level |
| Browser | Edge at desktop and compact widths. Configuration, risk confirmation, saved preferences, listener restart, one-time sign-in, background receipt of a simulated WeChat `/status` while the browser is closed and clean shutdown |
| Windows installer | ZIP extraction, pinned npm packages, generated shortcuts, Unicode and short paths, upgrading a running disposable manager and preserving unrelated files |
| Dependency check | `npm audit --omit=dev` reported no known vulnerabilities during release preparation. The result can change as advisories are published |

## Performance sample

One Windows run of `npm run bench` processed 150 new status messages with real atomic local state writes. Median 1.74 ms, p95 2.38 ms. Checking 10,000 duplicate receipts took 4.09 ms total. The benchmark process reported 80.1 MiB RSS. This excludes network, the browser, Codex inference and SDK processes. File upload memory grows with file size. Interactive load and platform delivery latency depend on the local machine and account.

## Repeat locally

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run bench
node scripts/smoke-mcp.mjs
node scripts/smoke-desktop.mjs
node scripts/smoke-codex-engine.mjs
node scripts/smoke-codex-plugin.mjs codex 0.4.0
python scripts/package-desktop.py
node scripts/smoke-marketplace.mjs
```

The plugin discovery check requires the installed native plugin. The engine check requires a compatible local Codex executable. Pass its absolute path as the first argument if needed. The browser and installer checks on Windows use disposable locations.

```powershell
node scripts/smoke-desktop.mjs "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.4.0-Windows.zip
```

Real phone pairing, model quality, end-to-end delivery, QQ group permissions and notifications on a specific account require separate live verification. A successful mock, a process lock or a provider acceptance cannot establish that a message reached a phone.
