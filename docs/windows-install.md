# Windows desktop installation

The native Codex plugin can open settings directly. Install this optional per-user Windows companion for standalone shortcuts. It runs without an open terminal. Windows Script Host and a supported Node.js installation (22.16+, with npm) are required. No administrator rights or Windows service are needed.

> **Using 0.4.0 or earlier?** [Migrate your settings and bindings](../README.en.md#migration) and remove the old shortcuts before installing. The new desktop manager uses a separate installation path and private directory.

1. Download `Codex-IM-Desktop-0.6.0-Windows.zip` from the [project release](https://github.com/dawn2766/codex-im/releases/tag/v0.6.0). Its `.sha256` is provided as a separate asset.
2. Extract **the whole ZIP** before double-clicking **Install Codex IM.vbs**. Confirm the per-user install. It fetches the exact locked dependencies from the public npm registry with integrity validation and installation scripts disabled.
3. Open **Codex IM** from Start or the desktop. Set your workspace and permissions, pair with your phone, then explicitly start the desired listener. You may close the browser afterward. Your Windows session must stay logged in, awake and connected. Nothing starts at login by default.
4. If you already use `listen qq` or `listen weixin` in a terminal, stop that listener yourself before switching its channel to the desktop manager. The installer never terminates unrelated processes. To send from Codex conversations, install or update the native Codex plugin as described in the [README](../README.en.md).

**Updating 0.5.0 and later.** Use the graphical installer and keep the extracted ZIP outside the installation folder. The installer verifies files and installs dependencies before replacing the existing desktop manager. If swapping the app or creating shortcuts fails, it attempts to restore the previous installation. Reopen settings and start the channels you want.

**What gets installed.** The app lives in `%LOCALAPPDATA%\Programs\Codex IM\app`. Setup creates desktop and Start menu shortcuts for the current Windows user. Private data lives in `%LOCALAPPDATA%\codex-im` or your custom `CODEX_IM_HOME`. Account pairing, message delivery and login startup all require separate user action. Install Codex separately. Setup fetches the QQ QR connector, marked `UNLICENSED` on npm, from the original registry.

**Dot is optional.** The installer includes a separate lockfile for mail dependencies. The first explicit mailbox verification installs those packages. Verification needs a supported email account, an app-specific mail password and a Dot address. Stop both listeners before changing this connection. [Dot setup](../README.en.md#dot-by-email)

**Seeing an old icon?** Unpin the old entry. Check that the new shortcut points to the app above and uses `Codex-IM-Current.ico` in that directory. Launch and pin the new shortcut. For the native plugin, check `codex plugin list -m codex-im-labs --json`, restart Codex and open a new conversation. [Current plugin icon](../plugins/codex-im/assets/codex-im-69ceac2d.png) · [Vector logo](../plugins/codex-im/assets/codex-im.svg)

**Troubleshooting.** If Node cannot be found, install a supported Node.js with npm and rerun the installer. For dependency errors, check access to `registry.npmjs.org`. A network failure leaves any existing installation in place. Where Windows Script Host is disabled by policy, follow the organization's policy and use the documented CLI workflow instead. A machine that is off or asleep cannot receive messages via its local listener.

**Release reproduction (maintainers).** Run `python scripts/package-desktop.py` from a clean checkout. The archive uses a reviewed input list, normalized text, deterministic ZIP metadata and an internal SHA-256 file manifest. On Windows, `node scripts/smoke-desktop-install.mjs dist/Codex-IM-Desktop-0.6.0-Windows.zip` exercises GUI bootstrap discovery, original-registry dependency setup, native shortcuts, updating an active test manager, independent restart and normal stop in temporary directories.
