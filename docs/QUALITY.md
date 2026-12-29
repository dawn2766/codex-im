# Verification · Codex IM 0.17.2

The test suite uses disposable profiles, synthetic credentials and mocked provider traffic. CI runs on Windows and Ubuntu with Node.js 22 and 24.

| Check | What it establishes |
| --- | --- |
| Unit and integration tests | Binding and PIN flows, voice transcripts and quotes, prompt and model choices, permission migration, duplicate and busy behavior, interruption, stale settings, attachment restrictions, rebinding, provider errors, group isolation, aliases, optional mentions, upgrade and rollback |
| Native Codex | A clean marketplace installation discovers all six tools through the actual app-server. The isolated engine smoke uses a local mock Responses endpoint. The isolation probe checks both top-level and inline tool declarations. A synthetic call goes through the real Codex app-server and writes a file under a disposable group root. Read-only mode offers no write action. Full mode exposes the native command tool, which the fixture does not invoke. Four private turns check the model and reasoning level while setting, changing, clearing and restoring a separate user-level identity prompt |
| Dot | Synthetic HTTP MCP traffic, signed callback verification, restricted DNS fallback, channel filters, key rotation, expiry, cancellation, restart recovery, reply context isolation, write-ahead duplicate suppression and ambiguous delivery |
| Background service | Disposable profiles exercise direct local access, configuration, permission changes, listener restarts and shutdown. The browser test closes the browser, injects a simulated WeChat `/status`, checks the reply and reopens the same manager |
| Settings UI | The optional Edge run checks seven pages in Chinese and English, light and dark layouts, widths down to 340 px, navigation, draft retention, the floating save bar, command search and simulated clipboard writes. In-memory snapshots cover connected channels and the subscribed Dot summary |
| File transfers | Offline fixtures exercise 200 MiB QQ multipart uploads, 200 MiB WeChat streaming uploads and encrypted downloads, native image previews, group attachment limits, cancellation and temporary file cleanup. Owner DMs accept ordinary local files outside the workspace and ignore retired export settings |
| Windows installer | ZIP extraction, pinned npm packages, generated shortcuts, Unicode and short paths, upgrading a running disposable manager and preserving unrelated files |
| Dependency check | `npm audit --omit=dev` checks production dependencies against the registry's current advisories |

**Listener lifecycle.** The browser test closes and reopens the settings tab without stopping the manager. On Windows, `node scripts/smoke-codex-follow.mjs` uses disposable desktop processes and the Windows event helper to check startup and shutdown. It leaves the user's Codex app running. The fixture does not simulate a Windows reboot.

## 0.17.2 · Direct approval replies

- All 436 Windows tests passed. In QQ and WeChat fixtures, a standalone `同意` or `拒绝` decided the current operation. The same words answered a free-text question normally. With no pending prompt, they started no local task.
- Tests covered replies during prompt delivery, queued replies, cancelled requests, stale timestamps, duplicate message IDs and parallel chats. A manual resend has a new ID and can decide a subsequent request. QQ timestamps can have only second precision.
- The real Codex app-server and simulated providers exercised command denial, file approval and desktop confirmation. Edge checked the Chinese and English copy buttons. Both ZIPs reproduced byte for byte and passed installation tests.

## 0.17.1 · Owner DM approvals

- All 434 Windows tests passed. The QQ and WeChat fixtures requested two approvals in a single conversation without enabling a switch. A bare confirmation and a previous approval number could not authorize the second operation.
- The native Codex app-server exercised owner questions, command denial, a disposable file approval and desktop confirmation. Both adapters used simulated provider traffic.
- Edge verified that neither channel displays or saves an approval switch. Tests covered existing profiles with the option on and off, unchanged permissions and Windows startup. Both release ZIPs reproduced byte for byte and passed installation checks.

## 0.17.0 · Direct replies, scheduling and local files

- On Windows with Node 24.16.0, all 435 tests passed. The real Codex app-server (CLI 0.180.0-alpha.5.1) and local model fixture accepted a follow-up in the running turn before any question. QQ and WeChat fixtures also exercised plain replies, one-time approvals, denials and desktop questions. No live message was sent.
- Simulated clocks covered replies and approvals after 30 minutes, delayed task selection, caller cancellation and expiry of the configured task budget. Tests checked that a reply describing a reminder did not create a job and a stale approval could not authorize a different request.
- File tests covered absolute paths outside the workspace, quoted paths, profile directory aliases, relative paths, retired limits and protected files. The startup check reproduced the previous version’s fingerprint for existing users with saved permissions.
- Edge exercised Chinese and English layouts from 340 to 1,300 pixels. Repeated QQ and WeChat group switches preserved header positions and QQ drafts. WeChat showed no group input. Both ZIPs built twice with identical hashes. A clean marketplace install exposed all six tools, and the Windows installer upgraded a running manager in a disposable profile.

## 0.16.0 · Private questions and approvals

- On Windows with Node 24.16.0 and Codex CLI 0.180.0-alpha.5.1, the real app-server ran four conversations against a local Responses fixture. Both the QQ and WeChat adapters used simulated provider HTTP. Each conversation returned a choice or custom answer, declined a command, approved a single patch in a disposable workspace and verified its contents. The sandbox remained read-only. A non-blocking question was answered either during the original turn or after it finished, on the same thread.
- A separate MCP process invoked `ask_owner` for each simulated DM. The listener returned the typed answer and explicit business confirmation over local IPC. Tests cover cancellation, wrong channels and senders, stale IDs, changed patches, timeouts, reply budgets and incomplete or sensitive requests. No live DM approval was requested.
- The isolated Edge run covered the two language settings, channel-specific opt-in, cancellation, revocation and copying the commands. A disposable Codex profile loaded the six tools from the marketplace ZIP. The Windows companion was installed and upgraded in a separate test profile.

## 0.15.0 · Local settings and Windows dialogs

- On Windows with Node 24.16.0, all 381 tests passed. A missing, previously saved Codex executable no longer prevented a group identity edit. Saving a newly entered invalid path still failed. Tests checked the 60-minute default for private and QQ group turns and retained explicit limits.
- Edge opened the local page without a sign-in step, copied its address, closed and reopened the browser, and verified that saved changes persisted. An occupied port triggered a temporary address. The browser fixture exercised cancellation and manual path entry while a simulated picker waited.
- In a separate Windows check, the real directory and executable dialogs appeared in front of the browser. Selecting a folder with spaces and non-ASCII characters returned the expected path. Cancelling and reopening the dialog worked.
- The marketplace ZIP and Windows upgrade passed in disposable profiles. Tests covered installation without shortcuts, all five native plugin tools, Codex startup and shutdown, local model requests and provider switching. Two consecutive builds produced identical SHA-256 digests for each ZIP. These tests sent no messages to real contacts or groups.

## 0.14.0 · Channel identities, model providers and delivery

- On Windows with Node 24.16.0, all 374 tests passed. Two QQ groups shared a channel identity while retaining separate histories. Tests covered editing and clearing the prompt, reading the latest value when a job starts, and keeping private identities, WeChat presets and startup preferences independent. The Edge run exercised both languages and saved the settings.
- MCP stdio tests verified status and ping during an upload, active and queued cancellation and rejection of malformed requests before dispatch. Conversation tests checked routing in older threads, restricted turns, corrected scheduling parameters and distinct receipts for skipped requests.
- Codex CLI 0.180.0-alpha.5.1 ran against local Responses API fixtures. They exercised custom model names, environment keys, file-based API login, a provider change, a URL change under the same provider ID, pinned conversations, key rotation and recovery after a 401. The tests inspected which fixture received each request. They do not establish compatibility with a particular hosted service or third-party sign-in screen.
- Offline checks covered native MP4 delivery, WeChat image batches and quoted attachments, finite schedules, QQ reply deadlines, cancellation during permission checks, listener recovery and Dot subscription filters. No messages were sent to real contacts or groups in these checks.
- The Codex startup helper, isolated desktop upgrade, marketplace installation and five-tool MCP discovery passed. Two consecutive builds produced identical SHA-256 digests for each ZIP.

## 0.13.0 · Attachments, scheduling and Windows startup

- On Windows with Node 24.16.0, 314 tests passed. The synthetic 200 MiB transfer tests use controlled HTTP transports. The actual QQ and WeChat upload quotas were not load-tested.
- The real Codex app-server with a local model fixture handled a private first turn with attachments and isolated group image and text input. Attachment and quote turns retained group file reads and blocked changes through IM tools. Shared text reads use 32 KiB pages after a larger response was observed to lose its middle section.
- A stalled scheduled model turn no longer blocks a plain reminder. The test clock covers disabled and unknown QQ notification permissions, reply sequence numbers, editing out of the reply window, concurrent timers, and replies after unrelated messages.
- Windows shell events were exercised with two disposable desktop processes, a rapid reopen during shutdown, opt-out, path migration and cache replacement. A separate profile detected the real running Codex desktop. The real desktop was left open. The Edge settings test, isolated upgrade, marketplace installation and MCP discovery passed. Two consecutive ZIP builds produced identical SHA-256 digests.

## 0.12.0 · Interactive tools

- The real local app-server and a synthetic model exercise tool calls in a new private thread, following a restart, in an older thread, and in an isolated QQ group. The fixture checks both direct functions and calls through Code Mode, including duplicate mutations and delivery to a simulated file sink.
- The offline suite checks caller scope, attachment isolation, per-turn delivery consent, cancellation, updates, local dates, weekly recurrence, permission changes, missed runs, persistence errors and rejected deliveries. A mock of QQ error `40034105` checks that only the original sender in that group can query the recent error and that the hint expires.
- The local plugin exposes five desktop MCP tools. The additional interactive tools belong to individual conversations. They do not give desktop callers access to other people's reminders.

## 0.11.0 · Group tasks, sign-in and local latency

- Group tests verify separate files by bot, owner and group, text reads and writes, rejection of links and out-of-scope paths, and refusal of read-only writes. The desktop test rejects unconfirmed full access. Conversation tests check permission separation and refusal of remote escalation.
- A simulated QQ clock and mocked provider cover reminders, one-time and daily tasks, private task management within a public group, missed occurrences, changes to permissions or workspace, original-group routing, and suppression of uncertain retries. No live group was contacted during this release.
- A disposable Windows sign-in directory tests automatic enrollment after an explicit successful start, persistent opt-out, stale configuration, failed shortcut installation and recovery. The Edge test observes a real sign-in file written to the fixture directory. This does not simulate a complete Windows reboot.

### Dot callback dispatch

On Windows with Node 24.16.0, three paired runs of 100 sequential synthetic events compared the 0.10.0 dispatch path with 0.11.0 on the same machine. The ranges show the lowest and highest result across the three runs.

| Local elapsed time | 0.10.0 | 0.11.0 |
| --- | ---: | ---: |
| Median | 13.06–13.47 ms | 5.47–6.26 ms |
| 95th percentile | 19.28–26.10 ms | 6.68–10.17 ms |

Run `node scripts/bench.mjs --dot` to measure the current build. The timer starts at local event publication and stops at the mocked callback entry. It covers configuration reads, permission checks, atomic state writes, signing and scheduling. It excludes state encryption, the tunnel, network, model execution and delivery to QQ or WeChat. Disk contention affects timing. A separate run during concurrent tests measured a 9.98 ms median. No end-to-end speedup is inferred.

## Live checks

Each heading identifies the version actually exercised. Offline adapters can verify multipart boundaries, temporary file cleanup and typing requests. They cannot prove that a particular client renders the indicator, that all reply parts reach a phone or that a local model can read a given document.

### 0.15.0 · Desktop file sends and one-time Dot reminders on Windows

Desktop Codex called `notify_file` once per owner DM with a different UTF-8 text file from the enabled export folder. Both requests used the original file format. The two reminders used the same live Dot subscription. Each requested a different message after two minutes, with a separate confirmation first.

| Check | QQ | WeChat |
| --- | --- | --- |
| Proactive file | The service accepted 78 bytes. QQ displayed a file card and the downloaded file matched the original SHA-256. | The service accepted 82 bytes. Client receipt was unverified. |
| Request to Dot | Sent `/dot` from the QQ desktop client. Dot confirmed the scheduled time in that DM. | Submitted a test event through the local WeChat bridge using the existing owner DM context. The bridge recorded a successful `reply`. |
| Scheduled push | The bridge recorded a successful `notify` for the expected text and channel. QQ displayed the message once. | The bridge recorded a successful `notify` for the expected text and channel. Client receipt was unverified. |

The QQ notification started about 13 seconds after the time in Dot’s confirmation. The WeChat desktop client was signed out, so this check did not exercise a new incoming WeChat message. Neither test verified phone delivery. These were one-time Dot tasks, independent of the local `/remind` scheduler.

### 0.13.0 · Windows

QQ reported that proactive notifications were enabled in the paired DM and disabled in the designated test group. A proactive post to that group returned `40034105`. No automatic retry was made. After installation, a ten-second Chinese reminder in that same group produced a short confirmation and a second message with the reminder text. Both were visible in the QQ desktop client. These were replies to the initiating message. Successful unsolicited group delivery with the switch enabled was not verified.

### 0.12.0 development build · Windows

The real model created a reminder, listed it, changed its time and canceled it. It invoked status and group file tools together. The file listing was a fixture. In a separate private test it invoked `im_status`, `im_schedule` and `im_send_file`. The file went to an in-memory sink. A native command with the existing full-access setting read a random marker from a disposable file.

An additional probe of read-only and workspace-write commands failed on this Windows Store build of Codex CLI 0.180.0-alpha.5.1. The app-server reported `registered Core process has no package identity`. The same error occurred outside the IM bridge. Native commands require a functional host sandbox. IM tools and isolated group file operations worked without a native shell. No automatic privilege change was made.

The delivery harness injected a local request into each router. A real model invoked the scheduler with a five-second reminder and a fixed approved body. The test used disposable job stores, suppressed the conversational confirmations and called each authorized outbound API once.

| Route | Tool call after local input | Dispatch after tool call | Provider response |
| --- | ---: | ---: | --- |
| WeChat DM | 5.15 s | 5.02 s | Accepted |
| QQ DM | 4.37 s | 5.00 s | Accepted |
| QQ group | 4.19 s | 5.00 s | Rejected with `40034105` (group owner permission for proactive posts) |

No fallback or retry followed. These are individual observations. They exclude inbound network latency and do not establish receipt on a phone. The group test did not send a member mention or verify a regular group reply.

### 0.10.0 development build · QQ group reply on Windows

With group replies on and no notification groups configured, an owner selected the bot from QQ’s mention menu and sent one short test prompt. The bot returned the requested answer in that same group exactly once. The settings page recorded the interaction.

Proactive group posts and outgoing member mentions were checked offline only. A caller must supply either a saved `alias` or an explicit `groupOpenid`. The group reply switch applies only to incoming mentions. The plugin requires no local enrollment, separate posting switch or recent group interaction for a proactive post. QQ permissions and quotas still apply. No live 100 MiB transfer was attempted.

### 0.9.0 · Private chat tests on Windows

Both owner DMs received the same 83-byte UTF-8 sample as a native file card. QQ downloaded it automatically. Sending it back to the local Codex engine on each service produced the correct sample name, quantity and batch. The first QQ return exposed a missing document host. The fixed adapter allowed the exact `grouptalk.c2c.qq.com` hostname, and the repeat succeeded. No temporary inbound directory remained after completion. This was a text file check, not a live test of every image, Office document or size limit.

The WeChat client displayed a typing header during a local task, a simple table and a highlighted JavaScript block with a copy button. QQ showed a three-dot bubble during a Dot turn and rendered headings, emphasis, list bullets and a quotation. The table became a labeled line. Other clients and versions can differ. Pagination, long code, retries, private/group separation, group mentions and group continuations were exercised with fixtures. No live group was contacted.

Each successful Dot request returned one answer without a prefix to the original chat. Both clients showed a single short confirmation for `/engine dot`. In the final build, `/status` in QQ showed that the event had been accepted. WeChat subsequently retrieved the QQ marker without being given the answer. It still returned to WeChat after the user-facing mode switched back to Codex. The following intervals start when the listener creates the event and end when it records the provider's successful response.

| Chat | Event acknowledgment | Wait for the reply tool | Send and record | Total |
| --- | ---: | ---: | ---: | ---: |
| QQ · one-off | 6.145 s | 75.571 s | 0.392 s | 82.108 s |
| WeChat · one-off | 4.912 s | 43.548 s | 0.369 s | 48.829 s |
| QQ · after switching to Dot | 0.903 s | 22.879 s | 0.513 s | 24.295 s |
| WeChat · after switching to Dot, cross-chat context | 1.629 s | 61.748 s | 0.363 s | 63.740 s |

An earlier WeChat event was acknowledged but produced no local reply attempt. Dot reported a tool connection timeout. No duplicate or alternate notification was sent. The one-off samples preceded the final DNS warm-up change. The latter two used the final installed build. The questions and network conditions varied. These measurements include variable platform scheduling, network and tunnel time. They are individual observations and cannot establish a speedup or guarantee phone delivery.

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

One 0.14.0 run on Windows with Node 24.16.0 processed 150 fresh receipts with a median of 1.80 ms and a 95th percentile of 2.31 ms. Rejecting 10,000 duplicates took 4.71 ms in total. The separate Dot test dispatched 100 events to a simulated callback with a median of 5.42 ms and a 95th percentile of 6.86 ms. Use `npm run bench -- --dot` to repeat both measurements. These local timings exclude the network, Codex inference and delivery to a phone. Interactive load and disk activity affect the results.

## Repeat locally

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run bench
node scripts/smoke-mcp.mjs
node scripts/smoke-desktop.mjs
node scripts/smoke-codex-engine.mjs
node scripts/smoke-im-interaction.mjs
node scripts/smoke-provider-switch.mjs
node scripts/smoke-codex-plugin.mjs codex 0.17.2
python scripts/package-desktop.py
node scripts/smoke-marketplace.mjs
```

The plugin discovery check requires the installed native plugin. The engine check requires a compatible local Codex executable. Pass its absolute path as the first argument if needed. The browser and installer checks on Windows use disposable locations.

```powershell
node scripts/smoke-desktop.mjs "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node scripts/smoke-codex-follow.mjs
node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.17.2-Windows.zip
```

For a live check on your own account, send a harmless unique phrase once, confirm which conversation received it, inspect the tool call and then check the original DM. Test a separate notification only with explicit permission. Verify QQ group permissions independently.

To check files, send a small, non-sensitive UTF-8 file containing a unique marker to a local Codex DM. Check the returned marker, then test an image with a vision-capable model. Request a long answer and compare the numbered parts with the original answer. Verify that `/more` continues in the same chat. For Dot, check that a long answer used one `reply` tool call. Record the client, channel, observed parts and whether an indicator appeared separately.

For an optional reminder check, first confirm that your account can schedule the task. Request a harmless reminder in one authorized DM, inspect the saved schedule in Dot and verify which chat receives it. A reply confirming the request and a notification delivered at the intended time are separate checks. Revoke the test schedule when finished.
