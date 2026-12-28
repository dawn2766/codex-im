# Verification notes · v0.2

## Brand update · v0.3.1

Codex IM preserves the former Ternpost native plugin identifier, private-state directory and desktop installation root. The original GitHub repository was renamed in place. Automated and installed-entry verification checks the new UI/display name, message status label, plugin tool discovery and shortcut migration without live account sends.

## Desktop control room · v0.3

- Windows: exercised the windowed WScript entry, separate Node manager, same-instance re-open, opt-in workers, crash backoff, external listener coexistence, graceful shutdown and installation rollback. Closing the whole isolated Edge browser did not stop the manager. The same shortcut authenticated again and recovered the saved configuration. No real bot credentials were used for these scenarios.
- An additional hosted Windows run exposed short-name (8.3) paths that differ from their canonical spelling. The installer now validates each path component, and regression tests cover both an actual short name and refusal of linked paths. The opt-in Windows sign-in entry is encoded as UTF-16, avoiding locale-dependent path conversions. A native WScript fixture confirmed a Unicode launcher path received the fixed sign-in flag, exclusively in a temporary folder. The double-click installer and shortcuts were exercised against isolated temporary Windows locations; no service or automatic login entry is created by installation. Startup selection and changes of binding or access scope have separate regression tests.
- Local tests cover session expiry, single-use launcher tickets, same-origin checks, tab-bound proof in addition to cookies, hidden PIN and QQ proof prompts, manual QQ fallback, QR cancellation, preserving prior config, explicit unbinding and scoped export permissions. The screenshot is a real browser rendering using demonstration data.
- One Dawn / Node 24.16 measurement: the WScript entry started an unbound manager in **1.52 s** (includes local authentication). It had no visible window, ~**85 MiB** working set / 60 MiB private, and 0.00 s additional CPU measured over a brief three-second idle interval. This is a local sample, not a sustained uptime or throughput claim. An offline incoming message processed by the real listener while the entire browser was closed produced the expected mock reply.
- Single-machine receipt benchmark (Windows, Node 24.16): 150 samples, p50 **1.692 ms**, p95 **2.121 ms**; 10,000 replay checks **4.09 ms**. This is neither end-to-end provider latency nor a browser/GPU benchmark.
- Repeat with `node scripts/smoke-desktop.mjs` (optionally pass a Chromium executable for the additional real-browser pass). The Windows-only installer smoke and native Codex read-only discovery scripts are under `scripts/`. Real QQ/WeChat production delivery still requires the owner to pair and authorize it.

## Earlier adapter verification (v0.2)

- Native marketplace package, stdio MCP discovery of **status / notify / notify_file**, and local read-only status. On Windows, the installed Codex CLI was exercised without starting a model turn.
- **57 offline tests**: original v0.1 behavior plus official QQ QR callbacks, owner confirmation/fallback, WeChat QR status/PIN, local setup transaction/cancel/rebind, protected storage (real synthetic Windows DPAPI fixture), mocked native file transfer and original byte recovery, fixed destination, provider errors/failed upload/no retry, cancellation after upload, traversal/credential roots/links/hard links, file sizes, migration without file permission, explicit roles and owner-only operations, native app-server pipe fixture with workspace-write policy, stale scope rejection and duplicate/busy handling.
- Reviewed adapter code against Tencent's current protocol reference and installed SDK exports, plus independent review of integration/permissions. Corrected actual restricted-root bypass, setup global-scope locking, cancellation before final QQ file message, app-server initialization cancellation, and pinned conversation on binding replacement. The initial remote Windows CI exposed a legitimate configured-root spelling/realpath alias incompatibility; the fix maps only the approved root and adds a regression test. No provider test uses a real account.
- Syntax, manifest consistency and documentation links checked. Lockfile pins two upstream Tencent packages, qrcode-terminal and transitive WebSocket dependency. The MCP sender uses Node built-ins; optional companion needs local npm dependencies. A clean npm install and registry audit are part of release preparation; the audit is not a security guarantee.

## Local performance sample

Using `npm run bench` on Windows / Node 24.16: 150 fresh status receipts with actual atomic local checkpoints, **p50 1.575 ms**, **p95 2.126 ms**; 10,000 replayed receipts **4.81 ms** total, process RSS **80.4 MiB**. This is a small offline local receipt sample, not a full gateway/model or file upload benchmark. File size is bounded before loading original bytes; QQ encodes base64 (20 MiB cap) and WeChat uploads a protocol-encrypted copy (20 MiB default, locally configurable), so attachment memory grows with size. No unbounded message queue or automatically retried uncertain file sends.

## Limits

Real QQ/WeChat authorization, platform limits, timely reply contexts, actual model inference, and delivery to a real phone have **not** been certified. The user must pair their own accounts and try a benign message/file. No real account QR, code upload or phone message was triggered in development. Workspace sandbox settings do not disable separately configured MCP integrations. Restricted filenames are not a content scanner. A file already accepted by the provider cannot be recalled by local cancellation. Stop both listeners before reconfiguring; do not concurrently operate the same Codex thread in other clients. Neither exactly-once execution nor exactly-once delivery is promised.

## Repeat checks

```sh
npm ci --ignore-scripts
npm run check
npm test
node scripts/smoke-mcp.mjs
npm run bench
npm audit --omit=dev
```
