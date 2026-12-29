# Windows desktop installation

The native Codex plugin can open settings directly. Bookmark [local settings](http://127.0.0.1:3913/) while the manager is running. If the port is unavailable, open settings through Codex and copy the current address from **Service & logs**. Any program or user on this computer can access settings without a login.

The optional per-user Windows companion provides standalone access. It runs without an open terminal. Windows Script Host and a supported Node.js installation (22.16+, with npm) are required. No administrator rights or Windows service are needed.

> **Using 0.4.0 or earlier?** [Migrate your settings and bindings](../README.en.md#migration) and remove the old shortcuts before installing. The new desktop manager uses a separate installation path and private directory.

1. Download [`Codex-IM-Desktop-0.17.1-Windows.zip`](https://github.com/dawn2766/codex-im/releases/download/v0.17.1/Codex-IM-Desktop-0.17.1-Windows.zip). The [0.17.1 release page](https://github.com/dawn2766/codex-im/releases/tag/v0.17.1) includes its `.sha256` checksum.
2. Extract **the whole ZIP** before double-clicking **Install Codex IM.vbs**. Confirm the per-user install. It fetches the exact locked dependencies from the public npm registry with integrity validation and installation scripts disabled.
3. Open **Codex IM** from Start or the desktop. Check your workspace, [private chat permissions](../README.en.md#commands) and separate [QQ group permissions](../README.en.md#qq-groups). **Owner DMs default to full access**, which permits local commands, network access and changes outside the workspace. Updates keep explicitly saved permissions. Pair with your phone and start the desired listener. You may close the browser afterward. Your Windows session must stay logged in, awake and connected.
4. If you already use `listen qq` or `listen weixin` in a terminal, stop that listener yourself before switching its channel to the desktop manager. The installer never terminates unrelated processes. To send from Codex conversations, install or update the native Codex plugin as described in the [README](../README.en.md).

**Installing or updating without shortcuts** is available starting in 0.15.0. Run `node .\setup\install.mjs --no-shortcuts` in the extracted folder instead of launching the graphical installer. This leaves existing shortcuts untouched. Open settings from Codex or run the installed `app\plugins\codex-im\desktop\windows\Launch.vbs` directly.

## Resuming at Windows sign-in

Open **Service & logs → Startup** to select one of three modes. Closing the settings tab leaves active listeners running. Quitting the manager stops the listeners it started. A CLI listener stays under the control of its terminal.

| Mode | Behavior |
| --- | --- |
| **Start and stop with Codex** | Default for new installations. Opening the Codex desktop app restores enrolled accounts. When the last desktop app process exits, the manager stops and active work may be interrupted. Closing a window can leave the app running. CLI and MCP sessions do not trigger recovery. |
| **Start at Windows sign-in** | Restore accounts at sign-in, even with Codex closed. Choose this for unattended reminders, message reception or Dot. |
| **Start manually** | Start each listener in **Connections** when needed. Switching to this mode leaves current listeners running. |

In both automatic modes, start each account manually once in **Connections**. It joins the recovery list when ready. Selecting an automatic mode records the listeners currently running under this manager. Updates keep the saved sign-in or manual preference. Recovery restores the account’s permissions, including full access.

- Stop an account or quit the manager to pause reception until the next trigger.
- After changing a binding, workspace, model or permission, review the new settings and manually restart the affected listener. Retries and automatic restarts during a settings save cannot update the saved authorization.
- Before removing the app or moving its installation folder, select **Start manually** to remove the old startup entry.

In Codex mode, a small helper waits for desktop window events and process exits. Windows compiles it locally on first use with the .NET Framework compiler. No polling or persistent Node.js process is needed while waiting. If local policy prevents the helper from running, choose another mode.

## Maintenance

**Updating 0.5.0 and later.** Use the graphical installer and keep the extracted ZIP outside the installation folder. The installer verifies files and installs dependencies before replacing the existing desktop manager. If swapping the app or creating shortcuts fails, it attempts to restore the previous installation. The installer updates the automatic startup path. Reopen settings and start the channels you want.

**Native plugin only.** After upgrading, open settings once from a fresh Codex conversation. Once runtime dependencies are ready, the plugin moves the saved startup entry and desktop helper to the new plugin cache path. This leaves active sessions alone. Reopen Codex to use the new version.

**What gets installed.** The app lives in `%LOCALAPPDATA%\Programs\Codex IM\app`. Setup creates desktop and Start menu shortcuts for the current Windows user. Private data lives in `%LOCALAPPDATA%\codex-im` or your custom `CODEX_IM_HOME`. The manager saves startup preferences in `desktop-login.json` and registers `Codex IM Listener.vbs` in your Startup folder when a listener is enrolled. Install Codex separately. Setup fetches the QQ QR connector, marked `UNLICENSED` on npm, from the original registry.

**Dot is optional.** Stop both listeners before changing its settings. Connect a private OpenAI tunnel and authorize paired chats, then start a listener. The first Dot connection on Windows x64 downloads [OpenAI tunnel-client v0.0.23](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) and verifies the archive and executable. It uses the current user’s `AppData\Local\codex-im\tunnel-client\v0.0.23` directory independently of the workspace or `CODEX_IM_HOME`. Other Windows architectures are unsupported for this connection. Install the private ChatGPT plugin and subscribe from your [Dot main conversation](../README.en.md#dot-main-conversation).

**Seeing an old icon?** Unpin the old entry. Check that the new shortcut points to the app above and uses `Codex-IM-Current.ico` in that directory. Launch and pin the new shortcut. For the native plugin, check `codex plugin list -m codex-im-labs --json`, restart Codex and open a new conversation. [Current plugin icon](../plugins/codex-im/assets/codex-im-69ceac2d.png) · [Vector logo](../plugins/codex-im/assets/codex-im.svg)

**Troubleshooting.** If Node cannot be found, install a supported Node.js with npm and rerun the installer. For dependency errors, check access to `registry.npmjs.org`. A network failure leaves any existing installation in place. Where Windows Script Host is disabled by policy, follow the organization's policy and use the documented CLI workflow instead. A machine that is off or asleep cannot receive messages via its local listener.

**Release reproduction (maintainers).** Run `python scripts/package-desktop.py` from a clean checkout. The archive uses a reviewed input list, normalized text, deterministic ZIP metadata and an internal SHA-256 file manifest. On Windows, `node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.17.1-Windows.zip` exercises GUI bootstrap discovery, original-registry dependency setup, native shortcuts, updating an active test manager, independent restart and normal stop in temporary directories.
