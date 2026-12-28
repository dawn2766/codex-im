# Windows desktop installation

The native Codex plugin can open settings directly. Install this optional per-user Windows companion for standalone shortcuts. It runs without an open terminal. Windows Script Host and a supported Node.js installation (22.16+, with npm) are required. No administrator rights or Windows service are needed.

> **Using 0.4.0 or earlier?** [Migrate your settings and bindings](../README.en.md#migration) and remove the old shortcuts before installing. The new desktop manager uses a separate installation path and private directory.

1. Download `Codex-IM-Desktop-0.10.0-Windows.zip` from the [0.10.0 release](https://github.com/dawn2766/codex-im/releases/tag/v0.10.0). Its `.sha256` is provided as a separate asset.
2. Extract **the whole ZIP** before double-clicking **Install Codex IM.vbs**. Confirm the per-user install. It fetches the exact locked dependencies from the public npm registry with integrity validation and installation scripts disabled.
3. Open **Codex IM** from Start or the desktop. Set your workspace and permissions, pair with your phone, then explicitly start the desired listener. You may close the browser afterward. Your Windows session must stay logged in, awake and connected. Nothing starts at login by default.
4. If you already use `listen qq` or `listen weixin` in a terminal, stop that listener yourself before switching its channel to the desktop manager. The installer never terminates unrelated processes. To send from Codex conversations, install or update the native Codex plugin as described in the [README](../README.en.md).

## Resuming at Windows sign-in

Loading the plugin in Codex starts only its MCP tools. Opening settings starts or reconnects to the separate background manager. **Closing the browser or restarting Codex leaves active listeners running and stopped listeners off.** Quitting the manager stops all listeners it started. A separate CLI listener stays under the control of its terminal.

1. Start each account you want to resume in the local settings page.
2. Under **Service & logs**, enable **Resume listeners at sign-in**. The manager automatically records the accounts it is listening to at that moment.
3. At the next Windows sign-in, a per-user script starts the manager in the background. It resumes only accounts that were listening under the manager when you enabled the option and whose pairing and configuration still match. You do not need to open Codex or a terminal.

This option runs only at Windows sign-in. To add another account or save a new pairing, workspace, model or permission setting for startup, disable the option, adjust the active accounts, then enable it again. Disabling it leaves current listeners running. Disable it before removing the app or moving its installation folder.

## Maintenance

**Updating 0.5.0 and later.** Use the graphical installer and keep the extracted ZIP outside the installation folder. The installer verifies files and installs dependencies before replacing the existing desktop manager. If swapping the app or creating shortcuts fails, it attempts to restore the previous installation. Reopen settings and start the channels you want.

**What gets installed.** The app lives in `%LOCALAPPDATA%\Programs\Codex IM\app`. Setup creates desktop and Start menu shortcuts for the current Windows user. Private data lives in `%LOCALAPPDATA%\codex-im` or your custom `CODEX_IM_HOME`. Account pairing, message delivery and login startup all require separate user action. Install Codex separately. Setup fetches the QQ QR connector, marked `UNLICENSED` on npm, from the original registry.

**Dot is optional.** Stop both listeners before changing its settings. Connect a private OpenAI tunnel and authorize paired chats, then start a listener. The first Dot connection on Windows x64 downloads [OpenAI tunnel-client v0.0.23](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) and verifies the archive and executable. It uses the current user’s `AppData\Local\codex-im\tunnel-client\v0.0.23` directory independently of the workspace or `CODEX_IM_HOME`. Other Windows architectures are unsupported for this connection. Install the private ChatGPT plugin and subscribe from your [Dot main conversation](../README.en.md#dot-main-conversation).

**Seeing an old icon?** Unpin the old entry. Check that the new shortcut points to the app above and uses `Codex-IM-Current.ico` in that directory. Launch and pin the new shortcut. For the native plugin, check `codex plugin list -m codex-im-labs --json`, restart Codex and open a new conversation. [Current plugin icon](../plugins/codex-im/assets/codex-im-69ceac2d.png) · [Vector logo](../plugins/codex-im/assets/codex-im.svg)

**Troubleshooting.** If Node cannot be found, install a supported Node.js with npm and rerun the installer. For dependency errors, check access to `registry.npmjs.org`. A network failure leaves any existing installation in place. Where Windows Script Host is disabled by policy, follow the organization's policy and use the documented CLI workflow instead. A machine that is off or asleep cannot receive messages via its local listener.

**Release reproduction (maintainers).** Run `python scripts/package-desktop.py` from a clean checkout. The archive uses a reviewed input list, normalized text, deterministic ZIP metadata and an internal SHA-256 file manifest. On Windows, `node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.10.0-Windows.zip` exercises GUI bootstrap discovery, original-registry dependency setup, native shortcuts, updating an active test manager, independent restart and normal stop in temporary directories.
