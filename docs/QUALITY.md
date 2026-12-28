# Verification · Codex IM 0.8.0

The test suite uses disposable profiles, synthetic credentials and mocked provider traffic. CI runs on Windows and Ubuntu with Node.js 22 and 24.

| Check | What it establishes |
| --- | --- |
| Unit and integration tests | Binding and PIN flows, prompt and model choices, mobile permission migration, duplicate and busy behavior, interruption, stale settings, file restrictions, rebind during selection, provider errors, group isolation, aliases, optional mentions, upgrade and rollback |
| Native Codex | A clean marketplace installation discovers all five tools through the actual app-server. The isolated engine smoke uses a local mock Responses endpoint. Two group turns have no tools or private identity. Four private turns check the model and reasoning level while setting, changing, clearing and restoring a separate user-level identity prompt |
| Dot | Synthetic HTTP MCP traffic, signed callback verification, restricted DNS fallback, channel filters, key rotation, expiry, cancellation, restart recovery, reply context isolation, write-ahead duplicate suppression and ambiguous delivery |
| Browser | Edge at desktop and compact widths. Configuration, risk confirmation, saved preferences, listener restart, one-time sign-in, background receipt of a simulated WeChat `/status` while the browser is closed and clean shutdown |
| Windows installer | ZIP extraction, pinned npm packages, generated shortcuts, Unicode and short paths, upgrading a running disposable manager and preserving unrelated files |
| Dependency check | `npm audit --omit=dev` checks production dependencies against the registry's current advisories |

## Live checks

### 0.8.0 · One conversation, two private chats

The installed Windows build connected two owner DMs to one unfiltered Dot subscription. The following checks used the actual WeChat and QQ desktop clients. Each test message was distinct.

| Action | Observed result |
| --- | --- |
| Send two words from WeChat | WeChat alone received the requested acknowledgment. The local incoming and completed reply writes were about 30 seconds apart. |
| Ask from QQ for the second word without repeating it | QQ received the correct word followed by the new two-character marker. |
| Ask from WeChat to reverse that marker without repeating it | WeChat received the correct reversal, confirming context in both directions. |
| Ask Dot for three separate proactive messages | The request with no destination and the explicit QQ request arrived in QQ. The explicit WeChat request arrived in WeChat. |
| Request one native Dot reminder in each DM, then send unrelated notifications before the reminders run | Both tasks retained their original routes. The WeChat reminder arrived only in WeChat. The QQ reminder arrived only in QQ. Each came once. |

All eight expected results appeared exactly once in the intended desktop chat. The final local notification writes were about **54 seconds** (WeChat) and **24 seconds** (QQ) after the times Dot quoted in its confirmations. These samples include asynchronous scheduling and processing. They are not delivery guarantees.

These checks cover one account with both DMs authorized, both listeners running and a recent WeChat interaction. They do not measure phone delivery, test the boundary of the WeChat reply window, or guarantee future service availability.

### Earlier checks

On one personal Plus workspace, an owner-created [OpenAI tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) connected an isolated test service to a Dot main conversation. Two random synthetic `message.created` events led to matching `reply` calls after **17.853 s** and **25.187 s**. The interval ends at the incoming tool call. These two observations establish feasibility on that account. They cannot predict response times, approval prompts, plan eligibility or phone delivery on other accounts.

Using the 0.7.0 production plugin, a real `/dot` message in an owner-bound QQ chat received the requested response from the same Dot conversation. Local state writes for the incoming QQ message and the completed Dot reply were **24.7 s** apart. The QQ desktop client displayed the matching response and a separate proactive `notify` message. After a listener restart a follow-up correctly referenced the earlier exchange, with local writes **24.3 s** apart. Phone delivery time was not measured. The initial subscription lease was 24 hours. Automatic renewal across a full day was not verified. WeChat was unpaired for these live checks. The 0.7.1 offline suite uses a simulated iLink endpoint to verify that a WeChat reply uses its original context, even after a restart and a newer message. It rejects a WeChat notification when QQ is the only authorized target. These checks cannot verify live WeChat delivery or platform time limits.

## Performance sample

A local Windows run on Node 24.16 processed 150 fresh receipts with a median of 2.5 ms and a 95th percentile of 3.4 ms. Rejecting 10,000 duplicates took 6.9 ms in total. Run `npm run bench` to measure your machine. These figures cover local processing and atomic state writes. Network traffic, the browser, Codex inference and the optional Dot connection are excluded. File upload memory grows with file size. Interactive load and delivery latency depend on your machine and account.

## Repeat locally

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run bench
node scripts/smoke-mcp.mjs
node scripts/smoke-desktop.mjs
node scripts/smoke-codex-engine.mjs
node scripts/smoke-codex-plugin.mjs codex 0.8.0
python scripts/package-desktop.py
node scripts/smoke-marketplace.mjs
```

The plugin discovery check requires the installed native plugin. The engine check requires a compatible local Codex executable. Pass its absolute path as the first argument if needed. The browser and installer checks on Windows use disposable locations.

```powershell
node scripts/smoke-desktop.mjs "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.8.0-Windows.zip
```

For a live check on your own account, send a harmless unique phrase once, confirm which conversation received it, inspect the tool call and then check the original DM. Test a separate notification only with explicit permission. Verify QQ group permissions independently.

For an optional reminder check, first confirm that your account can schedule the task. Request a harmless reminder in one authorized DM, inspect the saved schedule in Dot and verify which chat receives it. A reply confirming the request and a notification delivered at the intended time are separate checks. Revoke the test schedule when finished.
