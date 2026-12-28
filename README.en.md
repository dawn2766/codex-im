<p align="center"><img src="docs/hero.svg" width="100%" alt="Codex IM · WeChat + QQ"></p>
<h3 align="center">Start a Codex task from your phone. Get the result in WeChat or QQ.</h3>
<p align="center">
  <a href="https://github.com/dawn2766/codex-im/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/dawn2766/codex-im?color=087b76"></a>
  <a href="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-087b76"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b>　│　<a href="#quick-start">Quick start</a> · <a href="#dot-main-conversation">Dot</a> · <a href="#commands">Commands</a> · <a href="#notifications-and-attachments">Notifications</a> · <a href="#qq-groups">QQ groups</a></p>

**Codex IM** connects your local Codex installation to WeChat and QQ. Ask Codex to review a project, send `/dot` with a question to your Dot main conversation, or invite selected QQ group members to a tool-free chat. Your computer makes outbound connections. No public port is needed.

## Quick start

> **Updating from 0.5 or 0.6?** Keep your plugin ID, IM pairings and workspace. Check your default chat destination, then reconnect Dot if you use it. For 0.4.0 or earlier, [migrate your account bindings](#migration) first.

Use a signed-in local Codex with `codex plugin` support, Git, and [Node.js 22.16+](https://nodejs.org/) with npm.

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

1. In a fresh local Codex conversation, say **“Open Codex IM settings.”** First launch installs missing pinned SDKs from npm. The private settings page opens in your default browser. Select **English** at the top.
2. Open **Connections** and scan a QR code to pair your WeChat or QQ. You can also bind an existing QQ bot. Enter credentials and PINs only in the local settings page.
3. Check permissions under **Chats** and confirm the directory under **Workspace**. In **Connections**, start the listener and DM the bot `/status`. You can close the tab. Keep your computer online and awake.

<img src="plugins/codex-im/assets/control-room.png" width="100%" alt="Local channel pairing, workspace and listener controls">

The default workspace is `$CODEX_HOME/im` or `~/.codex/im`. No checkout is required. To work on a project, select its directory. A blank workspace enables send-only mode. Changing workspace releases the old thread binding and leaves history in Codex.

### Migration

<details>
<summary><b>Migrate from 0.4.0</b></summary>

1. Let pending tasks finish. Disable Windows login startup, quit the old background manager and stop any separate CLI listeners. On Windows, check shortcut properties for the old app path. Unpin old shortcuts and remove only the desktop and Start menu links that point to that installation.
2. Run `codex plugin list --json` and `codex plugin marketplace list --json`. Identify the old installation by version and source. Record the full plugin ID and the marketplace name. The part before `@` is the old default private directory name under `%LOCALAPPDATA%`, `$XDG_CONFIG_HOME` or `~/.config`. If you only installed the Windows companion, use the directory name between `Programs` and `app`. Check your custom location if you chose one.
3. Keep a backup. On the same computer and OS account, copy only the existing `config.json`, `qq.auth.json`, `qq.state.json`, `weixin.auth.json` and `weixin.state.json` to an **empty** private directory. Use `%LOCALAPPDATA%\codex-im` on Windows or `$XDG_CONFIG_HOME/codex-im` (default `~/.config/codex-im`) elsewhere. Restrict access to your user. Never overwrite or merge bindings. For a custom location set `CODEX_IM_HOME`. For a QQ secret supplied through the environment, use `CODEX_IM_QQ_SECRET`.
4. If the old native plugin is installed, substitute the recorded values in `codex plugin remove "OLD_PLUGIN@OLD_MARKETPLACE"` and `codex plugin marketplace remove "OLD_MARKETPLACE"`. Only remove a marketplace dedicated to the old plugin.
5. Follow [Quick start](#quick-start) and reinstall the optional [Windows companion](docs/windows-install.md) if needed. Verify the account, workspace, permissions and export directory before starting the listener. Check `/status` and `/config` by DM. Re-enable login startup and pin the new shortcut if desired. For earlier versions, pair again if the data format is uncertain.

</details>

<details>
<summary><b>Future updates and other installation options</b></summary>

For an existing `codex-im-labs` installation tracking the default branch, quit the background manager, run the commands below and reopen settings in a fresh Codex conversation. A pinned release stays on its original tag until you change the marketplace source.

```sh
codex plugin marketplace upgrade codex-im-labs
codex plugin add codex-im@codex-im-labs
```

- [Release ZIPs](https://github.com/dawn2766/codex-im/releases/latest) include a standalone local marketplace. Extract it to a stable folder, add that absolute path as the marketplace and install the same plugin ID.
- The [Windows companion](docs/windows-install.md) provides optional shortcuts. Upgrade it too if previously installed.
- For development, run `npm ci --ignore-scripts` followed by `npm run im -- settings`. Terminal-only setup uses `npm run im -- setup`, then `npm run im -- listen qq` (use `weixin` for WeChat).

</details>

## Dot main conversation

QQ and WeChat can both reach the same Dot conversation while proactive alerts go only to QQ. For example, send `/dot What should I prepare for tomorrow’s meeting?` in your authorized QQ DM. Dot processes the event in the conversation where you subscribed and calls `reply` to answer in that DM. Switch to `/engine dot` for ongoing conversation and `/engine codex` to return to local work.

### Connect once

1. **Authorize private chats.** Pair WeChat or QQ and stop both listeners. Under **Dot**, enter your [OpenAI tunnel ID](https://platform.openai.com/settings/organization/tunnels) and a [restricted API key](https://platform.openai.com/settings/organization/api-keys) from the same organization. Grant only **Tunnels Read / Use**. Select your paired DMs and optionally one notification destination. Save, then start the relevant listeners under **Connections**.
2. **Install a personal ChatGPT plugin.** When the tunnel is online, open [ChatGPT Plugins](https://chatgpt.com/plugins). Add a custom MCP plugin named **Codex IM**, choose the same tunnel and select **No authentication**. Use your own personal workspace only. Never share the plugin or put the key in a prompt. Access to the tunnel can grant access to its tools.
3. **Subscribe in Dot.** Select **Copy instruction** in the local Dot settings and paste it into the exact Dot main conversation you want to continue. Wait for **Subscribed** before sending a test DM. To receive a separate update, explicitly ask Dot to call `notify` once with the result on your chosen channel.

<img src="docs/dot.png" width="100%" alt="Authorize a private chat, select a notification destination and copy the subscription instruction">

This is asynchronous, text-only delivery. One [live QQ check](docs/QUALITY.md#live-checks) took about **24.7 seconds** between local receipt and the recorded reply. The QQ desktop client displayed both the reply and a separate notification. Timing varies with scheduling, approvals and delivery. Only text addressed to Dot enters these events, along with the channel and a random ID. Local Codex history, permissions and identity prompts stay separate.

### Availability and troubleshooting

- Your personal workspace must have Dot, custom MCP plugins and events. Link the tunnel to that workspace. If the account lacks these controls, keep using local Codex. The GitHub marketplace install alone cannot create a ChatGPT subscription.
- On Windows x64 the first connection downloads and verifies the [official tunnel client](https://github.com/openai/tunnel-client/releases/tag/v0.0.23). On macOS or Linux, install a compatible official client in a trusted directory on PATH. Keep the computer awake and the relevant listeners running.
- **Awaiting subscription** means the tunnel is online. Check that ChatGPT lists `message.created` and that Dot subscribed in the intended conversation. Reauthorize after changing a paired account. **Connection issue** calls for checking the organization, key permissions and proxy settings. Optional Cloudflare DNS fallback only applies to proxy-generated 198.18.0.0/15 addresses.
- If a reply is missing, check Dot’s activity, pending approvals and the original chat. Do not automatically retry uncertain sends. To disconnect, stop monitoring in Dot, restore Codex as the default, stop both listeners, disconnect locally and revoke the API key on the platform.

[Transport and privacy](docs/PROTOCOL.md#dot-main-conversation) · [Detailed guide in Chinese](docs/DOT.md)

## Commands

Set separate defaults for WeChat and QQ. Choose Codex or Dot under **Chats**. For Codex, load the available model list or enter an ID. A local profile edit resets the corresponding DM preferences.

<img src="plugins/codex-im/assets/settings.png" width="100%" alt="Choose Codex or Dot per channel, then configure local model, reasoning, permissions and identity prompt">

| Command | Effect |
| --- | --- |
| `/help`, `/status`, `/config` | Inspect commands, current work and effective settings |
| `/dot message` | Send one question to Dot without switching the default destination |
| `/engine dot`, `/engine codex` | Switch subsequent messages. Use `/engine default` for the local default |
| `/new`, `/stop` | Start a new local Codex thread or interrupt a local task. Manage Dot tasks and context in the main conversation |
| `/model`, `/model ID` | List available models or switch to an ID |
| `/effort`, `/effort high` | List reasoning levels for the model or select a level |
| `/permission read`, `/permission write`, `/permission full` | Change access within the local ceiling. Elevating to full requires `/permission full confirm` within 60 seconds |
| `/prompt Answer in three lines` | Set a Codex identity prompt. Use `/prompt` to check whether one is set, `/prompt clear` to remove it or `/prompt default` to restore the local value |
| `/reset` | Restore local model, reasoning and identity defaults while retaining current access |
| `/file weekly.pdf` | Send one file from the approved local export directory to your DM in Codex mode |

Switch to `/engine codex` before changing the model, reasoning, permissions or identity prompt. The prompt travels as a separate user input block on each local DM turn. Clearing it stops future injection. Earlier messages remain in Codex. Changing local preferences does not change Dot’s settings.

New installations start read-only. **Full access disables Codex sandboxing and command approval. It permits network access and changes outside the workspace.** Use only with your trusted personal account. Other configured tools may have separate privileges.

## Notifications and attachments

Ask a desktop Codex session to do something specific, for example **“When the tests finish, send the pass count and first failure to my QQ DM.”** Or **“Send the finalized report.pdf in the export folder to my QQ DM as an attachment.”**

**Prefer QQ for long-running tasks.** Enable proactive messaging on the bot’s profile. [QQ’s standard DM rules](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) do not require recent interaction. Permissions, rate limits and quotas still apply.

**WeChat has a 24-hour reply window** after your last DM to the bot, according to a [Tencent repository collaborator](https://github.com/Tencent/openclaw-weixin/issues/185#issuecomment-4611680836). Codex and Dot alerts may go undelivered after that. Start the WeChat listener and DM the bot `/status` to renew contact. Leaving the computer online does not extend the window.

The current task calls the notification tool. Interrupted tasks may never reach that step. The plugin never switches channels automatically.

Enable file delivery locally and choose a dedicated export folder. Default limit 20 MiB, QQ maximum 20 MiB, WeChat local maximum 100 MiB. Platform limits may be lower. File transfer is outbound only from the computer to a bound DM. Dot and QQ groups only accept text. A provider response confirms acceptance only. Check your phone before retrying.

## QQ groups

Invite a group-capable bot, start QQ and have the intended user mention the bot with `/id 8810`. Match the code locally, approve the group and member, and save. Each member gets a separate, temporary, text-only thread without local tools. Everyone in the group sees replies.

For proactive posts, enable a specific group alias in settings and ask the group owner to enable proactive bot messages in QQ. A single mention also requires Markdown permission and an explicitly approved group member OpenID. WeChat supports DMs only. [Detailed QQ setup in Chinese](docs/QQ.md)

[Configuration](docs/CONFIG.md) · [Protocol](docs/PROTOCOL.md) · [Testing](docs/QUALITY.md) · [Distribution](docs/DISTRIBUTION.md) · [Issues](https://github.com/dawn2766/codex-im/issues)

[0.7.1 release notes](docs/release-v0.7.1.md) · [Plugin icon (PNG)](plugins/codex-im/assets/codex-im-69ceac2d.png) · [Logo (SVG)](plugins/codex-im/assets/codex-im.svg)

Independent community software, unaffiliated with OpenAI or Tencent. Thanks to [dsh-im](https://github.com/xmanrui/dsh-im) and [SwanLab](https://github.com/SwanHubX/SwanLab) for inspiration. [MIT license](LICENSE). Third-party packages retain their respective licenses.
