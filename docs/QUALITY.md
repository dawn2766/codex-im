# Verification notes · v0.1.0

## What was actually exercised

- Windows / Node 24.16.0 / native Codex 0.180.0-alpha.5.1. Installed a custom local marketplace in a clean Codex test profile and enabled the actual plugin, then queried native `mcpServerStatus/list`; the app server discovered the two MCP tools. The independent stdio probe negotiated MCP, listed tools and called read-only readiness. Native app-server initialization was also exercised without running model inference.
- 20 offline tests passed. They use real Node child-process pipes and controllable Codex/QQ/iLink peers, not paid inference or customer messaging accounts. Fixtures cover successful new/resumed threads; early / out-of-order events, commentary suppression, failed turns, interrupted or timed-out turns, local workspace mismatch, denied approvals, unknown senders, groups, old messages, duplicates and bursts. Retest with `npm test`.
- For QQ: token acquisition is singleflight, passive replies and proactive messages have different payloads, the SDK callback uses the normalized message (not its middleware context), and pairing requires knowledge of a non-reusable challenge.
- For iLink: tests cover confirmed owner binding, provider-required verification, token revocation, trusted HTTPS redirects, exact 64-bit message IDs, expired/foreign/group inputs, durable update cursors and context-bound responses. QR polling recovers from transient failures; a phone PIN, when required, is supplied in the local terminal only. Ctrl+C cancels pairing and releases the lock. Error output omits raw provider responses and credentials.
- Packaging checks: parse all JS, check manifest paths / version and relative doc links (`npm run check`). Package lock pins **three installed npm packages**; without the optional companion, the installed MCP plugin uses just Node's standard library. Registry audit reported zero known vulnerabilities for the locked dependency set at release preparation; that is not a security guarantee.

## A small performance sample

`npm run bench` measures local receipt handling, not end-to-end throughput. On the Windows review machine: 150 fresh owner status messages with atomic disk checkpoints, median **2.10 ms** / p95 **2.96 ms**; 10,000 already-seen messages **5.58 ms total**; process RSS **80.4 MiB** including Node, runner and filesystem buffers. This short single-process sample excludes real IM, the SDK gateway, model inference, Codex processes, and provider latency. Numbers vary by storage and machine.

## What the tests do not prove

Delivery to a real phone was **not** tested. QQ bot approval, IP allowlists, notification rights/limits, iLink availability and provider reply-window expiry depend on your account. Confirm with a non-sensitive message after you pair. No model thread on the user's account was started for testing. No cloud service is installed. Local crash recovery intentionally favors not rerunning work over guaranteed delivery. The workspace check prevents attaching to a thread in a different directory; OS/Codex sandbox policies control actual filesystem capabilities, and other running clients must not operate the same thread concurrently.

## Run the checks

```sh
npm ci --ignore-scripts
npm run check
npm test
node scripts/smoke-mcp.mjs
npm run bench
npm audit --omit=dev
```
