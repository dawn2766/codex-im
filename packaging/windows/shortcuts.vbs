Option Explicit
Dim sh, fs, app, launcher, wscriptExe, item, p, lnk, paths, created(), n, rc, i, menuFolder, desktopFolder
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
If WScript.Arguments.Count <> 1 And WScript.Arguments.Count <> 3 Then WScript.Quit 1
app = WScript.Arguments(0)

launcher = fs.BuildPath(app, "plugins\ternpost\desktop\windows\Launch.vbs")
wscriptExe = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
If Not fs.FileExists(launcher) Then WScript.Quit 1
If WScript.Arguments.Count = 3 Then
  ' Smoke tests substitute two private directories; the normal installer never supplies these.
  menuFolder = WScript.Arguments(1)
  desktopFolder = WScript.Arguments(2)
Else
  menuFolder = sh.SpecialFolders("Programs")
  desktopFolder = sh.SpecialFolders("Desktop")
End If
paths = Array(fs.BuildPath(menuFolder, "Ternpost Control Room.lnk"), fs.BuildPath(desktopFolder, "Ternpost Control Room.lnk"))
' Check both before touching either. User-authored shortcuts with the same name are preserved.
For Each p In paths
  If fs.FileExists(p) Then
    Set lnk = sh.CreateShortcut(p)
    If StrComp(lnk.TargetPath, wscriptExe, vbTextCompare) <> 0 Then WScript.Quit 1
    If StrComp(lnk.Arguments, Chr(34) & launcher & Chr(34), vbTextCompare) <> 0 Then WScript.Quit 1
  End If
Next
ReDim created(1)
n = 0
rc = 0
On Error Resume Next
For Each p In paths
  If Not fs.FileExists(p) Then
    created(n) = p
    n = n + 1
  End If
  Set lnk = sh.CreateShortcut(p)
  lnk.TargetPath = wscriptExe
  lnk.Arguments = Chr(34) & launcher & Chr(34)
  lnk.WorkingDirectory = app
  lnk.IconLocation = fs.BuildPath(app,"Ternpost.ico") & ",0"
  lnk.Description = "Ternpost Control Room - QQ and WeChat for Codex"
  lnk.WindowStyle = 7
  lnk.Save
  If Err.Number <> 0 Then rc = 1 : Exit For
Next
If rc <> 0 Then
  For i = 0 To n - 1
    If fs.FileExists(created(i)) Then fs.DeleteFile created(i), True
  Next
End If
WScript.Quit rc
