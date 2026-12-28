# Advanced configuration / 高级配置

Open Ternpost Control Room for everyday settings. The optional interactive `npm run im -- setup` remains available. Stop both listeners first; changes to relevant local settings cause older listener snapshots to reject new tasks until restarted. A request already submitted to Codex or the provider cannot necessarily be recalled.

Default config is private to the machine/user: Windows `%LOCALAPPDATA%/ternpost/config.json`, or `$XDG_CONFIG_HOME/ternpost/config.json` / `~/.config/ternpost/config.json`. `TERNPOST_HOME` overrides the directory. Do not commit the directory or its credentials.

Example (not real credentials):

```json
{
  "workspace": "D:/my-project",
  "codexPath": "",
  "filesEnabled": true,
  "fileRoot": "D:/my-project/exports",
  "fileMaxMiB": 20,
  "turnTimeoutMinutes": 30,
  "qq": {
    "appId": "",
    "owner": "",
    "threadId": "",
    "permission": "read-only",
    "preset": "assistant"
  },
  "weixin": {
    "threadId": "",
    "permission": "workspace-write",
    "preset": "reviewer"
  }
}
```

- **workspace**: existing absolute project directory. The wizard can offer its current directory, but requires your selection. Do not choose a drive root or home directory. Send-only uses an empty workspace.
- **codexPath**: blank to use PATH; Windows GUI's backend `resources/codex.exe` is discovered when possible. Select the actual CLI rather than desktop GUI.
- **filesEnabled**: false by default, including v0.1 upgrades; only enable the export surface knowingly.
- **fileRoot**: absolute approved directory or, when explicitly enabled, empty to use workspace. Prefer a dedicated export subdirectory. `fileMaxMiB` is an integer 1–100; native QQ upload caps at 20 MiB, both default to 20 MiB. Providers can impose lower limits.
- **turnTimeoutMinutes**: defaults to 30; integer 1–180. The bridge asks Codex to interrupt a known turn at its deadline. Provider reply windows can be shorter; inspect Codex if a long answer cannot be returned.
- **permission**: `read-only` or `workspace-write`; no remote escalation option. Sandbox writes are limited by native Codex policy. Codex may persist the selected permission for later turns in a resumed thread. Prefer a dedicated thread. Trusted configured tools may have their own permissions outside the filesystem sandbox.
- **model** (optional, per channel): a model ID supported by your locally authorized Codex; leave blank to inherit Codex defaults. This does not add model access or change subscription limits.
- **preset**: assistant/reviewer/developer. A bound owner may select another preset via `/preset`; persisted state remembers the choice until the local default changes or identity is re-paired.
- **threadId**: optional existing Codex thread UUID (from a link `codex://threads/<UUID>`). Project directory must match and the thread must be idle. Otherwise the bridge creates and persists a dedicated thread automatically. `/new` clears only the automatic thread binding. Setup clears an explicit pin on re-pair to avoid exposing its old history.
- **appId / owner**: QQ application and provider-returned per-bot OpenID, not a QQ number. Do not insert a friend's identity; use setup to bind your own account. WeChat auth comes from confirmed scanning account.
- All tokens/secrets stay outside the repo. Unix private files are not encrypted at rest; credential protection on Windows is per-user DPAPI. Local same-user code can access your account and files; never treat a bot or arbitrary model output as a security boundary.

## Recovery

- Start a listener after pairing. `doctor` only reads configuration presence; it does not test network, phone delivery, or guarantee the PID represented by a lock is alive.
- If the lock persists after a crash, verify that the recorded process has ended, then remove only that stale channel lock. Setup needs both channels stopped.
- If WeChat expires, run setup and explicitly replace the old WeChat binding. After replacement, send a new message for the reply context.
- If QR is unavailable for QQ, choose manual credentials in setup. Existing v0.1 scripts still work: `init` creates but never overwrites, `pair weixin` pairs via QR, `pair qq` requires AppID and the `TERNPOST_QQ_SECRET` environment variable for manual nonce enrollment, and `--replace` explicitly replaces a binding. Prefer setup for transactional changes.
- If phone requests arrive while busy, the bridge replies briefly; resend only if you have inspected the prior task. It does not maintain a durable execution queue.
