# Windows desktop installation

The native Codex plugin can open settings directly. Install this optional per-user Windows companion for standalone shortcuts. It runs without an open terminal. Windows Script Host and a supported Node.js installation (22.16+, with npm) are required. No administrator rights or Windows service are needed.

> **Using 0.4.0 or earlier?** [Migrate your settings and bindings](../README.en.md#migration) and remove the old shortcuts before installing. The new desktop manager uses a separate installation path and private directory.

1. Download `Codex-IM-Desktop-0.11.0-Windows.zip` from the [0.11.0 release](https://github.com/dawn2766/codex-im/releases/tag/v0.11.0). Its `.sha256` is provided as a separate asset.
2. Extract **the whole ZIP** before double-clicking **Install Codex IM.vbs**. Confirm the per-user install. It fetches the exact locked dependencies from the public npm registry with integrity validation and installation scripts disabled.
3. Open **Codex IM** from Start or the desktop. Check your workspace, private permissions and separate [QQ group permissions](../README.en.md#qq-groups). Pair with your phone and start the desired listener. You may close the browser afterward. Your Windows session must stay logged in, awake and connected.
4. If you already use `listen qq` or `listen weixin` in a terminal, stop that listener yourself before switching its channel to the desktop manager. The installer never terminates unrelated processes. To send from Codex conversations, install or update the native Codex plugin as described in the [README](../README.en.md).

## Resuming at Windows sign-in

Loading the plugin in Codex starts only its MCP tools. Opening settings starts or reconnects to the separate background manager. **Closing the browser or restarting Codex leaves active listeners running and stopped listeners off.** Quitting the manager stops all listeners it started. A separate CLI listener stays under the control of its terminal.

**Automatic recovery at Windows sign-in is on by default.** Installing or opening settings alone never starts reception. Each listener you start manually in **Connections** joins the recovery list when it becomes ready. Starting a second account adds it to the same list.

At Windows sign-in a per-user script starts the manager and attempts to resume only the saved accounts with matching bindings and settings, including any full access you approved. Codex and the terminal can stay closed.

- **Stop for this session** by stopping the account in **Connections** or quitting the manager. The account stays on the sign-in list.
- **Opt out** under **Service & logs** with **Disable at sign-in**. The choice persists and current listeners keep running. Re-enabling the option records the accounts currently running under this manager.
- **After changing a binding, workspace, model or permission**, review the new settings and manually restart that listener, or disable and re-enable sign-in. Automatic retries and restarts during a settings save cannot update the saved authorization.
- **Before removing the app or moving its installation folder**, disable sign-in to remove the old entry. Check the recovery list after updating. Older installations that stored no preference use the new default.

## Maintenance

**Updating 0.5.0 and later.** Use the graphical installer and keep the extracted ZIP outside the installation folder. The installer verifies files and installs dependencies before replacing the existing desktop manager. If swapping the app or creating shortcuts fails, it attempts to restore the previous installation. Reopen settings and start the channels you want.

**What gets installed.** The app lives in `%LOCALAPPDATA%\Programs\Codex IM\app`. Setup creates desktop and Start menu shortcuts for the current Windows user. Private data lives in `%LOCALAPPDATA%\codex-im` or your custom `CODEX_IM_HOME`. The manager saves sign-in preferences in `desktop-login.json` and registers `Codex IM Listener.vbs` in your Startup folder when a listener is enrolled. Install Codex separately. Setup fetches the QQ QR connector, marked `UNLICENSED` on npm, from the original registry.

**Dot is optional.** Stop both listeners before changing its settings. Connect a private OpenAI tunnel and authorize paired chats, then start a listener. The first Dot connection on Windows x64 downloads [OpenAI tunnel-client v0.0.23](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) and verifies the archive and executable. It uses the current user’s `AppData\Local\codex-im\tunnel-client\v0.0.23` directory independently of the workspace or `CODEX_IM_HOME`. Other Windows architectures are unsupported for this connection. Install the private ChatGPT plugin and subscribe from your [Dot main conversation](../README.en.md#dot-main-conversation).

**Seeing an old icon?** Unpin the old entry. Check that the new shortcut points to the app above and uses `Codex-IM-Current.ico` in that directory. Launch and pin the new shortcut. For the native plugin, check `codex plugin list -m codex-im-labs --json`, restart Codex and open a new conversation. [Current plugin icon](../plugins/codex-im/assets/codex-im-69ceac2d.png) · [Vector logo](../plugins/codex-im/assets/codex-im.svg)

**Troubleshooting.** If Node cannot be found, install a supported Node.js with npm and rerun the installer. For dependency errors, check access to `registry.npmjs.org`. A network failure leaves any existing installation in place. Where Windows Script Host is disabled by policy, follow the organization's policy and use the documented CLI workflow instead. A machine that is off or asleep cannot receive messages via its local listener.

**Release reproduction (maintainers).** Run `python scripts/package-desktop.py` from a clean checkout. The archive uses a reviewed input list, normalized text, deterministic ZIP metadata and an internal SHA-256 file manifest. On Windows, `node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.11.0-Windows.zip` exercises GUI bootstrap discovery, original-registry dependency setup, native shortcuts, updating an active test manager, independent restart and normal stop in temporary directories.
