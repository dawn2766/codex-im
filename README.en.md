<p align="center"><img src="docs/hero.svg" width="100%" alt="Codex IM · WeChat + QQ"></p>
<h3 align="center">Start a Codex task from your phone. Get the result in WeChat or QQ.</h3>
<p align="center">
  <a href="https://github.com/dawn2766/codex-im/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/dawn2766/codex-im?color=087b76"></a>
  <a href="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dawn2766/codex-im/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-087b76"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b>　│　<a href="#quick-start">Quick start</a> · <a href="#commands">Commands</a> · <a href="#notifications-and-attachments">Notifications</a> · <a href="#qq-groups">QQ groups</a></p>

**Codex IM** connects a local Codex installation to WeChat and QQ. Give it a private task, ask for a notification when a desktop task finishes, or invite selected QQ group members to a tool-free conversation. The listener makes outbound connections and needs no public port.

## Quick start

> **Upgrading from 0.4.0 or earlier?** Version 0.5.0 changes the plugin ID, marketplace and private data directory. [Migrate your account bindings](#migration) before starting the new version.

Use a signed-in local Codex with `codex plugin` support, Git, and [Node.js 22.16+](https://nodejs.org/) with npm.

```sh
codex plugin marketplace add dawn2766/codex-im
codex plugin add codex-im@codex-im-labs
```

1. In a fresh local Codex conversation, say **“Open Codex IM settings.”** You can also use plugin setup where available. First launch installs missing pinned SDKs from npm. The private settings page opens in your default browser. Switch to English at the bottom of the sidebar.
2. Pair your own WeChat or QQ by scanning the QR code. You can also bind an existing QQ bot under Manage. Enter credentials and PINs only in the local settings page.
3. Check the workspace and permissions, start the corresponding listener and DM the bot `/status`. You can close the tab. Keep your computer online and awake.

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
- For development, run `npm ci --ignore-scripts` followed by `npm run im -- settings`. Terminal-only setup uses `npm run im -- setup`, then `npm run im -- listen weixin` or `npm run im -- listen qq`.

</details>

## Commands

Set separate defaults for WeChat and QQ. Load the local model catalog or enter an ID. The signed-in account determines model availability. A local profile edit resets the corresponding DM preferences.

<img src="plugins/codex-im/assets/settings.png" width="100%" alt="Per-channel model, reasoning, permission, role and custom identity settings">

| Command | Effect |
| --- | --- |
| `/help`, `/status`, `/config` | Inspect commands, current work and effective settings |
| `/new`, `/stop` | Start fresh on the next task or request cancellation. Completed changes remain |
| `/model`, `/model ID` | List available models or switch to an ID |
| `/effort`, `/effort high` | List reasoning levels for the model or select a level |
| `/permission read`, `/permission write`, `/permission full` | Change access within the local ceiling. Elevating to full requires `/permission full confirm` within 60 seconds |
| `/preset reviewer` | Choose `assistant`, `reviewer` or `developer` |
| `/prompt Answer in three lines` | Set a custom role prompt. Use `/prompt` to inspect it and `/prompt clear` to remove it |
| `/reset` | Restore local model, effort and role defaults while retaining current access. Individual settings also accept `default` |
| `/file weekly.pdf` | Return one approved attachment in the bound DM |

New installations start read-only. **Full access disables Codex sandboxing and command approval. It permits network access and changes outside the workspace.** Use only with your trusted personal account. Other configured tools may have separate privileges.

## Notifications and attachments

Ask a desktop Codex session to do something specific, for example **“When the tests finish, send the pass count and first failure to my WeChat.”** Or **“Send the finalized report.pdf in the export folder to my QQ DM as an attachment.”**

The current task calls the notification tool. Interrupted tasks may never reach that step. Enable file delivery locally and choose a dedicated export folder. Default limit 20 MiB, QQ maximum 20 MiB, WeChat local maximum 100 MiB. Platform limits may be lower. A provider response confirms acceptance only. Check your phone before retrying. If WeChat rejects a push, enable the listener and send `/status` to establish fresh context.

## QQ groups

Invite a group-capable bot, start QQ and have the intended user mention the bot with `/id 8810`. Match the code locally, approve the group and member, and save. Each member gets a separate, temporary, text-only thread without local tools. Everyone in the group sees replies.

For proactive posts, enable a specific group alias in settings and ask the group owner to enable proactive bot messages in QQ. A single mention also requires Markdown permission and an explicitly approved group member OpenID. WeChat supports DMs only. [Detailed QQ setup in Chinese](docs/QQ.md)

[Configuration](docs/CONFIG.md) · [Protocol](docs/PROTOCOL.md) · [Testing](docs/QUALITY.md) · [Distribution](docs/DISTRIBUTION.md) · [Issues](https://github.com/dawn2766/codex-im/issues)

[0.5.0 release notes](docs/release-v0.5.0.md) · [Plugin icon (PNG)](plugins/codex-im/assets/codex-im-69ceac2d.png) · [Logo (SVG)](plugins/codex-im/assets/codex-im.svg)

Independent community software, unaffiliated with OpenAI or Tencent. Thanks to [dsh-im](https://github.com/xmanrui/dsh-im) and [SwanLab](https://github.com/SwanHubX/SwanLab) for inspiration. [MIT license](LICENSE). Third-party packages retain their respective licenses.
