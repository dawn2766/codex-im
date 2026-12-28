// Optional OS dialog; the path is returned to the draft form and is never applied here.
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const folder =
  "$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='Ternpost: Select a project or export folder';$d.ShowNewFolderButton=$false;";
const binary =
  "$d=New-Object System.Windows.Forms.OpenFileDialog;$d.Title='Ternpost: Select Codex CLI';$d.Filter='Codex CLI (codex.exe)|codex.exe';$d.CheckFileExists=$true;";
export function createPicker({
  platform = process.platform,
  run = exec,
  signal,
} = {}) {
  let active = false;
  return async ({ kind }) => {
    if (!["codex", "workspace", "exports"].includes(kind))
      throw Error("Invalid picker type.");
    if (platform !== "win32") return { path: "", manual: true };
    if (active)
      throw Object.assign(Error("Picker active."), {
        publicMessage:
          "文件选择窗口已打开。A selection dialog is already open.",
      });
    active = true;
    try {
      const code =
        "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);Add-Type -AssemblyName System.Windows.Forms;$o=New-Object System.Windows.Forms.Form;$o.TopMost=$true;" +
        (kind === "codex" ? binary : folder) +
        "try{if($d.ShowDialog($o) -eq 'OK'){[Console]::Write(" +
        (kind === "codex" ? "$d.FileName" : "$d.SelectedPath") +
        ")}}finally{$d.Dispose();$o.Dispose()}";
      const ps = path.win32.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
      const { stdout } = await run(
        ps,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", code],
        {
          windowsHide: true,
          encoding: "utf8",
          timeout: 240_000,
          maxBuffer: 32 * 1024,
          signal,
        },
      );
      return { path: stdout.trim() };
    } finally {
      active = false;
    }
  };
}
