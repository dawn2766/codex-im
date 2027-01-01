# Windows desktop installation

The native Codex plugin can open settings directly. Bookmark [local settings](http://127.0.0.1:3913/) while the manager is running. If the port is unavailable, open settings through Codex and copy the current address from **Service & logs**. Any program or user on this computer can access settings without a login.

The optional per-user Windows companion provides standalone access. It runs without an open terminal. Windows Script Host and a supported Node.js installation (22.16+, with npm) are required. No administrator rights or Windows service are needed.

> **Using 0.4.0 or earlier?** [Migrate your settings and bindings](../README.en.md#migration). The installer recognizes and removes old Codex IM/Ternpost links only after ownership checks. Same-named custom links remain.

1. Download [`Codex-IM-Desktop-0.17.3-Windows.zip`](https://github.com/dawn2766/codex-im/releases/download/v0.17.3/Codex-IM-Desktop-0.17.3-Windows.zip). The [0.17.3 release page](https://github.com/dawn2766/codex-im/releases/tag/v0.17.3) includes its `.sha256` checksum.
2. Extract **the whole ZIP** before double-clicking **Install Codex IM.vbs**. Confirm the per-user install. It fetches the exact locked dependencies from the public npm registry with integrity validation and installation scripts disabled.
3. Choose to open **Codex IM** after installation, open settings from a local Codex conversation, or run `app\plugins\codex-im\desktop\windows\Launch.vbs` from the installed folder. The installer does not create desktop or Start menu shortcuts. Check your workspace, [private chat permissions](../README.en.md#commands) and separate [QQ group permissions](../README.en.md#qq-groups). **Owner DMs default to full access**, which permits local commands, network access and changes outside the workspace. Updates keep explicitly saved permissions. Pair with your phone and start the desired listener. You may close the browser afterward. Your Windows session must stay logged in, awake and connected.
4. If you already use `listen qq` or `listen weixin` in a terminal, stop that listener yourself before switching its channel to the desktop manager. The installer never terminates unrelated processes. To send from Codex conversations, install or update the native Codex plugin as described in the [README](../README.en.md).

The installer never creates desktop or Start menu shortcuts. The legacy `--no-shortcuts` argument remains accepted for scripts written for 0.15.x, but it has no special effect. During a successful install or upgrade, it removes only old Codex IM/Ternpost links whose target, arguments, working directory and description prove project ownership. Same-named custom links stay in place. Open settings from Codex or run the installed `app\plugins\codex-im\desktop\windows\Launch.vbs` directly.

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

**Updating 0.5.0 and later.** Use the graphical installer and keep the extracted ZIP outside the installation folder. The installer verifies files and installs dependencies before replacing the existing desktop manager. If replacing the app fails, it attempts to restore the previous installation. The installer updates the automatic startup path and removes only verified legacy links. Reopen settings and start the channels you want.

**Native plugin only.** After upgrading, open settings once from a fresh Codex conversation. Once runtime dependencies are ready, the plugin moves the saved startup entry and desktop helper to the new plugin cache path. This leaves active sessions alone. Reopen Codex to use the new version.

## Complete removal

`codex plugin remove codex-im@codex-im-labs` removes the plugin cache and registration. It does not run an uninstall hook, so private data, the optional Windows companion, the marketplace checkout and sign-in entries need separate handling.

For an agent-assisted cleanup, first run the dry run from the installed plugin and review its plan.

```sh
node plugins/codex-im/src/cli.mjs uninstall
```

When the plan is correct, run `node plugins/codex-im/src/cli.mjs uninstall --confirm --remove-companion` to stop the manager and remove only owned login and legacy shortcut entries. Add `--purge-data` only when you explicitly want to delete settings, QQ/WeChat credentials, Dot state, logs, jobs and runtime cache. Then run `codex plugin remove codex-im@codex-im-labs`. Remove the `codex-im-labs` marketplace separately only when no other plugin uses it.

The same manual sequence is safe when an agent is unavailable. Finish or cancel tasks, choose **Start manually** in **Service & logs → Startup**, stop every listener and quit the manager. Delete `%LOCALAPPDATA%\codex-im` or the directory selected by `CODEX_IM_HOME` only when the data is no longer needed. If Dot was used with a custom `CODEX_IM_HOME`, also review `%LOCALAPPDATA%\codex-im\tunnel-client` because the Windows tunnel client uses that fixed path. Delete `%LOCALAPPDATA%\Programs\Codex IM` only when its `.codex-im-owner` contains `io.github.dawn2766.codex-im.desktop`. The cleanup helper removes verified Codex IM/Ternpost Desktop and Start menu links. A pinned taskbar item must be unpinned manually. Codex history and the `CODEX_HOME\im` workspace are separate.

If the plugin was removed first, inspect the current user's Startup folder. Delete `Codex IM Listener.vbs` only when its contents point to a Codex IM installation. A same-named entry with another target remains untouched.

**What gets installed.** The app lives in `%LOCALAPPDATA%\Programs\Codex IM\app`. Setup does not create desktop or Start menu shortcuts. Private data lives in `%LOCALAPPDATA%\codex-im` or your custom `CODEX_IM_HOME`. The manager saves startup preferences in `desktop-login.json` and registers `Codex IM Listener.vbs` in your Startup folder when a listener is enrolled. Install Codex separately. Setup fetches the QQ QR connector, marked `UNLICENSED` on npm, from the original registry.

**Dot is optional.** Stop both listeners before changing its settings. Connect a private OpenAI tunnel and authorize paired chats, then start a listener. The first Dot connection on Windows x64 downloads [OpenAI tunnel-client v0.0.23](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) and verifies the archive and executable. It uses the current user’s `AppData\Local\codex-im\tunnel-client\v0.0.23` directory independently of the workspace or `CODEX_IM_HOME`. Other Windows architectures are unsupported for this connection. Install the private ChatGPT plugin and subscribe from your [Dot main conversation](../README.en.md#dot-main-conversation).

**Seeing an old icon?** It was created by an earlier release. A successful upgrade removes verified Codex IM/Ternpost Desktop and Start menu links. A same-named link with a different target remains, and a pinned taskbar item must be unpinned manually. For the native plugin, check `codex plugin list -m codex-im-labs --json`, restart Codex and open a new conversation. [Current plugin icon](../plugins/codex-im/assets/codex-im-69ceac2d.png) · [Vector logo](../plugins/codex-im/assets/codex-im.svg)

**Troubleshooting.** If Node cannot be found, install a supported Node.js with npm and rerun the installer. For dependency errors, check access to `registry.npmjs.org`. A network failure leaves any existing installation in place. Where Windows Script Host is disabled by policy, follow the organization's policy and use the documented CLI workflow instead. A machine that is off or asleep cannot receive messages via its local listener.

**Release reproduction (maintainers).** Run `python scripts/package-desktop.py` from a clean checkout. The archive uses a reviewed input list, normalized text, deterministic ZIP metadata and an internal SHA-256 file manifest. On Windows, `node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.17.3-Windows.zip` exercises GUI bootstrap discovery, original-registry dependency setup, direct launcher use, no-shortcut behavior, updating an active test manager, independent restart and normal stop in temporary directories.
