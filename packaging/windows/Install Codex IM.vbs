Option Explicit
Dim fs, sh, root, node, candidate, pf, cli, result, prompt, display, isZh, pathDir, wscriptExe
Set fs = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fs.GetParentFolderName(WScript.ScriptFullName)
isZh = (GetLocale() = 2052 Or GetLocale() = 1028 Or GetLocale() = 3076 Or GetLocale() = 4100)
Function MsgText(en, zh)
  If isZh Then MsgText = zh Else MsgText = en
End Function
Function Q(v)
  Q = Chr(34) & v & Chr(34)
End Function
Function IsNode(v)
  IsNode = False
  If Not fs.FileExists(v) Or Not fs.FileExists(fs.BuildPath(fs.GetParentFolderName(v), "node_modules\npm\bin\npm-cli.js")) Then Exit Function
  IsNode = (sh.Run(Q(v) & " -e " & Q("const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=16)?0:1)"),0,True) = 0)
End Function
node = ""
For Each pf In Array("ProgramW6432", "ProgramFiles", "ProgramFiles(x86)")
  candidate = sh.ExpandEnvironmentStrings("%" & pf & "%") & "\nodejs\node.exe"
  If IsNode(candidate) Then node = candidate : Exit For
Next
If node = "" Then
  On Error Resume Next
  candidate = sh.RegRead("HKCU\Software\Node.js\InstallPath")
  If Err.Number = 0 Then
    candidate = fs.BuildPath(candidate, "node.exe")
    If IsNode(candidate) Then node = candidate
  End If
  Err.Clear
  On Error GoTo 0
End If
If node = "" Then
  For Each pathDir In Split(sh.Environment("PROCESS")("PATH"), ";")
    candidate = Replace(Trim(pathDir), Chr(34), "")
    If Len(candidate) >= 3 Then
      If Mid(candidate,2,2) = ":\" Then
        candidate = fs.BuildPath(candidate, "node.exe")
        If IsNode(candidate) Then node = candidate : Exit For
      End If
    End If
  Next
End If
If WScript.Arguments.Count = 1 Then
  If WScript.Arguments(0) = "--check-node" Then
    If node = "" Then WScript.Quit 2 Else WScript.Quit 0
  End If
End If
If node = "" Then
  MsgBox MsgText("Install Node.js 22.16+ (including npm) from nodejs.org, then open this installer again.", "请先从 nodejs.org 安装 Node.js 22.16 或更新版本（含 npm），再重新打开此安装程序。"), vbInformation, "Codex IM"
  WScript.Quit 2
End If
If Not fs.FileExists(fs.BuildPath(root, "setup\manifest.json")) Then
  MsgBox MsgText("Extract the entire ZIP before opening this installer.", "请先完整解压 ZIP，再打开安装程序。"), vbExclamation, "Codex IM"
  WScript.Quit 1
End If
prompt = MsgText("Install or update Codex IM for your Windows account? The installer fetches locked dependencies from npm. Existing accounts and configuration stay on this computer. An existing Codex IM desktop manager will stop; a separate foreground listener is left alone. No startup task or service is installed.", "要为当前 Windows 用户安装或更新 Codex IM 吗？安装器将从 npm 获取锁定版本的组件。保留原有账号和配置；升级时停止原桌面管理器，不会动独立运行的前台监听。不会创建开机启动项或系统服务。")
If MsgBox(prompt, vbOKCancel + vbInformation, "Codex IM") <> vbOK Then WScript.Quit 0
cli = fs.BuildPath(root, "setup\install.mjs")
' No shell command expansion; Node can take several seconds to verify and install.
result = sh.Run(Q(node) & " " & Q(cli), 0, True)
If result = 0 Then
  display = MsgText("Installed. Open Codex IM now? This installer does not create desktop or Start menu shortcuts.", "已安装。现在打开 Codex IM 控制台吗？安装程序不会创建桌面或开始菜单快捷方式。")
  If MsgBox(display, vbYesNo + vbQuestion, "Codex IM") = vbYes Then
    candidate = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Codex IM\app\plugins\codex-im\desktop\windows\Launch.vbs"
    wscriptExe = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
    If fs.FileExists(candidate) Then
      sh.Run Q(wscriptExe) & " " & Q(candidate), 0, False
    Else
      MsgBox MsgText("The installation completed, but its launcher was not found. Open the installed app folder and run Launch.vbs.", "安装已完成，但未找到启动脚本。请打开已安装的应用目录并运行 Launch.vbs。"), vbExclamation, "Codex IM"
    End If
  End If
Else
  Select Case result
    Case 2: display = MsgText("This Node version is unsupported. Install Node.js 22.16 or later with npm.", "Node.js 版本过低，请安装 Node.js 22.16 或更高版本（含 npm）。")
    Case 3: display = MsgText("Source file verification failed. Extract a fresh copy of the official ZIP.", "安装文件校验未通过。请重新下载并完整解压官方 ZIP。")
    Case 4: display = MsgText("Could not fetch and verify npm dependencies. Check connectivity to registry.npmjs.org, then retry. Existing installation was not replaced.", "未能从 npm 获取或校验依赖。检查 registry.npmjs.org 的连接后重试。原安装未被替换。")
    Case 5: display = MsgText("The previous desktop manager could not stop safely. Close it and retry. No process was terminated.", "原桌面管理器未正常停止。请关闭后重试；未强制终止任何进程。")
    Case 6: display = MsgText("Install location is in use, is a link, or is not owned by Codex IM. Close another installer and retry. See Getting started.txt.", "安装目录正被使用、为链接或不属于 Codex IM。请关闭其他安装程序后重试。详见 Getting started.txt。")
    Case Else: display = MsgText("Could not install the app. Check free disk space and Windows permissions. Your account settings were not changed.", "未能完成安装。请检查磁盘空间与 Windows 权限。账号设置未改动。")
  End Select
  MsgBox display, vbExclamation, "Codex IM"
End If
WScript.Quit result
