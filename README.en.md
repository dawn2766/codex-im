**English** · [简体中文](README.md)

![Codex IM: a quiet line to your coding desk](docs/hero.svg)

# Codex IM

**Codex, a message away.** Send tasks from your own WeChat or QQ bot DM, receive the final answer, and let Codex deliver short updates and native attachments back to you. No public listener or DeepSeek Harness required.

| Scan to connect | Select permissions and roles | Messages and native files |
| --- | --- | --- |
| WeChat iLink / official QQ connector | Project, read-only or workspace-write, role presets | Phone → Codex → phone, including file attachments |

An independent community project, not affiliated with OpenAI, Tencent or WeChat.

## Windows: set it up without a terminal

> **Renamed:** Codex IM was formerly Ternpost. The same repository, existing bindings and settings are preserved. The technical plugin ID and internal data directory remain unchanged, preventing duplicate installations.

[Download Codex IM Desktop 0.3.1 for Windows](https://github.com/dawn2766/codex-im/releases/download/v0.3.1/Codex-IM-Desktop-0.3.1-Windows.zip) · [SHA-256](https://github.com/dawn2766/codex-im/releases/download/v0.3.1/Codex-IM-Desktop-0.3.1-Windows.zip.sha256)

1. Install **Node.js 22.16+** (with npm) and sign in to Codex. Extract the whole ZIP, then double-click **Install Codex IM.vbs**. It fetches locked dependencies from the upstream npm registry. No administrator rights required.
2. Open **Codex IM** from your desktop or Start menu. Choose a project, detect or browse to the Codex CLI, choose permissions, and save. Each channel has an optional model and role; file export is off by default.
3. Pair WeChat or QQ from its channel card, follow the official QR on your phone, then start that channel. Existing bindings are kept. Close the browser and terminal: the separate background process keeps receiving. Sending a notification from Codex alone does not require a running listener, subject to provider rights and a valid WeChat reply context.
4. Reopen the shortcut to stop one channel or quit the entire background process. The host must remain awake and online. Optionally resume your selected active listeners at Windows sign-in; this is **off by default**. Re-arm it after changing a binding or access scope.

![Control Room in a desktop browser, with demonstration data only](docs/control-room.png)

**Upgrading from 0.2?** No re-pairing is needed. An existing CLI listener is shown as external and is never terminated for you. After its current task finishes, press Ctrl+C in the original terminal, then start the same channel in the control room. Do not delete a live lock. The control room listens only on loopback; do not forward its port, temporary access links or verification codes.

[Windows install, migration and uninstall notes](docs/windows-install.md).

## Install or update the native Codex plugin

Use Node.js **22.16+** on PATH and Codex with the native `codex plugin` commands. Windows testing used Codex 0.180; CI covers Node 22 and 24 on Windows and Linux.

```sh
codex plugin marketplace add dawn2766/codex-im --ref v0.3.1
codex plugin add ternpost@ternpost-labs
codex plugin list -m ternpost-labs --json
```

Upgrading from an older pinned marketplace? Run `codex plugin remove ternpost@ternpost-labs`, then `codex plugin marketplace remove ternpost-labs`, then the two install commands above. This touches only Codex IM. The separate pairing configuration is retained. Installation does not log into any bot or send a message.

## Optional: terminal pairing (cross-platform)

Download and extract the [release source](https://github.com/dawn2766/codex-im/releases/tag/v0.3.1) or clone:

```sh
git clone --branch v0.3.1 --depth 1 https://github.com/dawn2766/codex-im.git
cd codex-im
npm ci --ignore-scripts
npm run im -- setup
```

Use an interactive terminal for the Chinese-language guided setup. Select a channel, confirm the project directory, accept a detected local Codex CLI or give its path, select permissions and a role, opt into an export directory if desired, and scan the displayed code from your own phone. Existing bindings are kept unless you explicitly choose replacement. The wizard can then start listening if you choose.

- **WeChat:** authorize the iLink bot QR in the official mobile client and enter verification digits only in the local setup prompt, if asked.
- **QQ:** Tencent's official QR connector provisions/authorizes the bot according to the platform's account eligibility. Confirm the selected bot and verified owner; if QQ omits the owner OpenID, send the shown one-time challenge in your own private conversation. When official QR is unavailable, explicitly choose the manual AppID/AppSecret fallback, following the [QQ bot portal](https://q.qq.com/) for eligibility, DM/send permission, sandbox members and IP allowlist. The secret stays in your local hidden input.

Neither mode logs into a personal messaging account to enumerate friends or groups. Windows credentials use current-user DPAPI; Unix systems use owner-only files, not at-rest encryption. Stop both listeners before reconfiguring the shared project or export settings.

## On your phone

Send a fresh message to your bound bot DM. Plain text starts a local Codex turn, creating a conversation on first use and resuming it on later requests. Long final replies are excerpted; the complete answer stays in Codex.

| Command | Meaning |
| --- | --- |
| `/status` | Busy/ready, role, current permission |
| `/preset` | Current role and options |
| `/preset reviewer` | Select assistant, reviewer or developer |
| `/file reports/review.pdf` | Request one native file from the locally enabled export root |
| `/new` | Start a different conversation on the next task, unless pinned locally |
| `/help` | Command list |

**Permission** is configured locally: read-only by default; workspace-write permits native Codex edits within the selected project. Both request sandbox networking off. Command/file approvals that reach the remote bridge are declined; go to the desktop for any additional approval. Other configured MCP integrations are not necessarily sandboxed by those parameters, so review the environment that you expose.

The authenticated identity is fixed per channel. Role presets are only task framing (assistant, reviewer, developer), never escalation or a different account/model. To pin an existing conversation, locally set the channel's threadId to its UUID and use the matching workspace. Do not operate it simultaneously from another client. Re-pairing clears the pinned thread for the previous account.

## From Codex: send a note or a real file

Open a new Codex session; reopen the app if tools are not visible. Ask for `status`, for an explicitly requested `notify` to your QQ or WeChat, or say: “Use Codex IM to send the approved file `reports/review.pdf` to my WeChat.” For a terminal invocation:

```sh
npm run im -- notify qq "The build is ready"
npm run im -- notify-file weixin "reports/review.pdf"
```

File sending is opt-in. The file must be in the local export root, without traversal, links or known credential/metadata locations. Content is not automatically classified for secrets. Native QQ file upload is capped at 20 MiB here; WeChat is 20 MiB by default and can be configured up to 100 MiB, subject to provider limits. Original bytes travel via platform attachment APIs, not a link or a hosted file service. WeChat's CDN protocol uses encryption in upload; this is not a claim of end-to-end encryption. Specify exactly one intended file and channel, and honor native tool approval prompts.

Proactive QQ messaging requires platform rights. WeChat needs a valid reply context obtained from a recent incoming DM, so start listening and send an initial non-sensitive message. Provider acceptance is not independent proof that the phone received anything.

## Optional: foreground commands and diagnostics

```sh
npm run im -- listen weixin
npm run im -- listen qq
npm run im -- doctor
```

Start desired channels in separate terminals; Ctrl+C stops each. Listening requires the signed-in Codex host to stay online. The notify tools do not require a persistent bridge process, provided the channel is bound and provider rights/context permit it. Notifications can also run on another separately authorized always-on host while the desktop is off. That host cannot start offline desktop threads; no cloud service or native Dot connector is included.

The setup wizard maintains files under Windows `%LOCALAPPDATA%/ternpost`, Unix `~/.config/ternpost` (or XDG_CONFIG_HOME / TERNPOST_HOME). Do not publish this directory or copy a host-specific encrypted credential to another machine. For advanced settings and recovery see [Configuration](docs/CONFIG.md).

**Verified scope:** native plugin discovery and offline end-to-end protocol tests passed. Real account QR provisioning and phone delivery still require your own platform authorization and a first non-sensitive test.

[Configuration](docs/CONFIG.md) · [Design](docs/PROTOCOL.md) · [Quality](docs/QUALITY.md) · [Releases](https://github.com/dawn2766/codex-im/releases) · [MIT](LICENSE)
