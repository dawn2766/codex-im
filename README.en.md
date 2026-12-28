**English** · [简体中文](README.md)

![Ternpost: a quiet line to your coding desk](docs/hero.svg)

# Ternpost

Ask a question in your own WeChat or QQ bot DM. Ternpost passes it to Codex in one locally chosen workspace and sends the final answer back. Going the other way, ask Codex to send a short update to your bound account.

**One owner. One conversation per channel. No public port.** An independent community project, not affiliated with OpenAI, Tencent or WeChat.

```text
Phone → “What remains on the review checklist?”
           Ternpost → Your workspace → Codex (read-only)
Phone → /status                         │
Phone ← Final answer, or an excerpt  ←───┘
```

| What you want | What you run |
| --- | --- |
| Send yourself an update from Codex | Install the native plugin; pair a channel using the companion. It exposes only `status` and `notify`. |
| Ask Codex from a phone | Start `listen qq` or `listen weixin` on the signed-in Codex host. No public webhook. |
| Notify while your PC is off | Configure the sender on another always-on trusted host. Notifications do not require inference. A sleeping PC's threads cannot run; neither cloud hosting nor a native Dot connector is bundled. |

## Install

Use Node.js **22.16+** on PATH and a Codex build with native `codex plugin` commands. Windows testing used Codex 0.180. If the desktop build does not put `codex` on PATH, use its `resources/codex.exe` binary or install the official CLI.

```sh
codex plugin marketplace add dawn2766/ternpost --ref v0.1.0
codex plugin add ternpost@ternpost-labs
codex plugin list -m ternpost-labs --json
```

This is the project's **own GitHub marketplace**, not an official directory listing. Installation starts no listener, connects no accounts and sends nothing. Open a new Codex session to check `status`; reopen Codex if the new tools do not appear.

## Pair once

Unzip the [source release](https://github.com/dawn2766/ternpost/releases/tag/v0.1.0), or:

```sh
git clone --branch v0.1.0 --depth 1 https://github.com/dawn2766/ternpost.git
cd ternpost
npm ci --ignore-scripts
npm run im -- init
```

Edit the reported config. Set `workspace` to an existing absolute project directory and optionally set `codexPath` to the actual Codex CLI executable. Forward slashes work in Windows JSON paths. A send-only deployment does not need a workspace. Repeating `init` will not overwrite your configuration.

**WeChat (iLink):** run `npm run im -- pair weixin`; scan and confirm on your own device. Start `npm run im -- listen weixin` and send your bot a new private text. The bot binds to the confirmed scanner, not arbitrary WeChat friends. Do not share temporary QR links. If the phone shows verification digits, enter them only in the local pairing terminal. Unsupported verification states stop without saving a binding.

**QQ (official bot C2C):** create your own application in the [QQ bot developer portal](https://q.qq.com/). Enable relevant DM events and messaging rights; configure sandbox users and outbound IP allowlisting if required. Set `qq.appId` locally. Do not paste a secret into chat, shell history or a repository. For PowerShell 7:

```powershell
$env:TERNPOST_QQ_SECRET = Read-Host 'QQ AppSecret' -MaskInput
try { npm run im -- pair qq } finally { Remove-Item Env:TERNPOST_QQ_SECRET }
npm run im -- listen qq
```

Send the printed challenge **in a direct message to your bot** within three minutes. This binds the returned app-specific OpenID, not a QQ number; an existing binding is not silently replaced. Credentials use current-user DPAPI on Windows. On Unix, owner-only files and directories are used, without at-rest encryption. Pair separately on each trusted host.

## Talk, check, send

- A fresh owner DM starts a local Codex thread and reuses it for that channel. To use a particular thread instead, set the channel's `threadId` to its local UUID and match the workspace. Prefer a dedicated thread; a resumed thread may retain read-only permissions for later turns. Do not operate the same thread concurrently in the desktop app or another listener.
- Send `/status` to see if a request is running. One turn per channel, one final answer. Long outputs are excerpted; use Codex for the full answer. No transcripts, reasoning, attachments, group chats, or live token streaming.
- In Codex: “Use Ternpost to send ‘The build is ready’ to my QQ.” Or run `npm run im -- notify qq "The build is ready"`. No arbitrary recipient parameter. Proactive QQ use requires provider rights; WeChat needs a recent valid context. Provider acceptance is not proof of phone delivery.
- Remote turns request read-only sandboxing with sandbox networking disabled. Command and file approvals routed to the bridge are declined. Return to desktop for edits or interactive permissions. Sandbox flags do not disable all configured MCP integrations; use a Codex environment with only the connectors you intend to expose. Bind a trusted personal account and select a workspace you are willing to discuss over IM.
- Ctrl+C stops listening. `npm run im -- doctor` checks local readiness without making a network request. Default data is under Windows `%LOCALAPPDATA%/ternpost`, or `$XDG_CONFIG_HOME/ternpost` / `~/.config/ternpost`. Override with an absolute `TERNPOST_HOME`. Do not share these files.

**Troubleshooting.** Tools installed but no incoming messages? Start a listener and send fresh text from the bound owner. Replies work but proactive sends fail? Check provider entitlements, windows, limits and IP rules. WeChat context expired? Send a new DM; use `npm run im -- pair weixin --replace` after token revocation. Stale lock after a crash? Verify the recorded PID is no longer running before removing only that channel's lock. If delivery is uncertain, inspect the local thread before resending.

[Design and protocol](docs/PROTOCOL.md) · [Quality and measurements](docs/QUALITY.md) · [Releases and checksums](https://github.com/dawn2766/ternpost/releases) · [MIT license](LICENSE)
