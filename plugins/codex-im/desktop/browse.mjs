// Optional OS dialog; the path is returned to the draft form and is never applied here.
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const powershell = path.win32.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
// Show the transparent owner before opening the dialog so Windows applies
// TopMost. A hidden console can suppress the first ShowWindow call.
const dialog = (file) => `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
try {
  if (${file ? "$true" : "$false"}) {
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = 'Codex IM: Select Codex CLI'
    $dialog.Filter = 'Codex CLI (codex.exe)|codex.exe'
    $property = 'FileName'
  } else {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = 'Codex IM: Select a project or export folder'
    $dialog.ShowNewFolderButton = $false
    $property = 'SelectedPath'
  }
  $owner.Text = 'Codex IM'
  $owner.StartPosition = 'CenterScreen'
  $owner.Opacity = 0
  $owner.TopMost = $true
  $owner.Show()
  $owner.Hide()
  $owner.Show()
  if ($dialog.ShowDialog($owner) -eq 'OK') {
    [Console]::Write($dialog.$property)
  }
} finally {
  if ($dialog) { $dialog.Dispose() }
  $owner.Dispose()
}
`;

export function createPicker({
  platform = process.platform,
  run = exec,
  signal,
} = {}) {
  let active = false;
  return async ({ kind }, requestSignal) => {
    if (!["codex", "workspace", "exports"].includes(kind))
      throw Error("Invalid picker type.");
    if (platform !== "win32") return { path: "", manual: true };
    if (active)
      throw Object.assign(Error("Picker active."), {
        publicMessage:
          "文件选择窗口已打开。A selection dialog is already open.",
      });
    const cancel = AbortSignal.any([signal, requestSignal].filter(Boolean));
    cancel.throwIfAborted();
    active = true;
    try {
      const { stdout } = await run(
        powershell,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-STA",
          "-Command",
          dialog(kind === "codex"),
        ],
        {
          windowsHide: true,
          encoding: "utf8",
          timeout: 120_000,
          maxBuffer: 32 * 1024,
          signal: cancel,
        },
      );
      return { path: stdout.trim() };
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw Object.assign(error, {
        publicMessage: error.killed
          ? "选择已超时，请重试或手动输入路径。Selection timed out. Retry or enter the path manually."
          : "无法打开选择窗口，请手动输入路径。Picker unavailable. Enter the path manually.",
      });
    } finally {
      active = false;
    }
  };
}
