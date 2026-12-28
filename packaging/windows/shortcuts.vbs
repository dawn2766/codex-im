Option Explicit
Dim sh, fs, app, launcher, wscriptExe, p, lnk, paths, legacyPaths, created(), n, rc, i, menuFolder, desktopFolder
Const CurrentDescription = "Codex IM - QQ and WeChat for Codex"
Const LegacyDescription = "Ternpost Control Room - QQ and WeChat for Codex"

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
paths = Array(fs.BuildPath(menuFolder, "Codex IM.lnk"), fs.BuildPath(desktopFolder, "Codex IM.lnk"))
legacyPaths = Array(fs.BuildPath(menuFolder, "Ternpost Control Room.lnk"), fs.BuildPath(desktopFolder, "Ternpost Control Room.lnk"))

' Only our exact installed shortcut is eligible for modification/migration.
Function OwnedShortcut(p, description)
  Dim item
  OwnedShortcut = False
  On Error Resume Next
  If Not fs.FileExists(p) Then Exit Function
  Set item = sh.CreateShortcut(p)
  If Err.Number <> 0 Then Exit Function
  If StrComp(item.TargetPath, wscriptExe, vbTextCompare) <> 0 Then Exit Function
  If StrComp(item.Arguments, Chr(34) & launcher & Chr(34), vbTextCompare) <> 0 Then Exit Function
  If StrComp(item.WorkingDirectory, app, vbTextCompare) <> 0 Then Exit Function
  If StrComp(item.Description, description, vbBinaryCompare) <> 0 Then Exit Function
  If Err.Number = 0 Then OwnedShortcut = True
End Function
' Check both before touching either. User-authored shortcuts with the same name are preserved.
For Each p In paths
  If fs.FileExists(p) Then
    If Not OwnedShortcut(p, CurrentDescription) Then WScript.Quit 1
  End If
Next
ReDim created(1)
n = 0
rc = 0
On Error Resume Next
For Each p In paths
  Err.Clear
  If Not fs.FileExists(p) Then
    created(n) = p
    n = n + 1
  End If
  Set lnk = sh.CreateShortcut(p)
  lnk.TargetPath = wscriptExe
  lnk.Arguments = Chr(34) & launcher & Chr(34)
  lnk.WorkingDirectory = app
  lnk.IconLocation = fs.BuildPath(app,"Codex-IM.ico") & ",0"
  lnk.Description = CurrentDescription
  lnk.WindowStyle = 7
  lnk.Save
  If Err.Number <> 0 Then rc = 1 : Exit For
Next
If rc <> 0 Then
  For i = 0 To n - 1
    If fs.FileExists(created(i)) Then fs.DeleteFile created(i), True
  Next
Else
  ' The new links are in place. Leave unrelated/edited links untouched. If a
  ' verified legacy link cannot be removed, it still opens the same app path.
  For Each p In legacyPaths
    If OwnedShortcut(p, LegacyDescription) Then fs.DeleteFile p, False
  Next
End If
WScript.Quit rc
