Option Explicit
' Remove only shortcuts that an older Codex IM/Ternpost installer can prove it owns.
' This script never creates shortcuts and deliberately keeps same-named custom links.
Dim sh, fs, app, menuFolder, desktopFolder, dirs, names, i, p
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
If WScript.Arguments.Count < 1 Then WScript.Quit 0
app = WScript.Arguments(0)

If WScript.Arguments.Count >= 3 Then
  menuFolder = WScript.Arguments(1)
  desktopFolder = WScript.Arguments(2)
ElseIf Len(sh.Environment("PROCESS")("CODEX_IM_TEST_SHORTCUT_DIRS")) > 0 Then
  dirs = Split(sh.Environment("PROCESS")("CODEX_IM_TEST_SHORTCUT_DIRS"), "|")
  If UBound(dirs) >= 1 Then
    menuFolder = dirs(0)
    desktopFolder = dirs(1)
  End If
End If
If Len(menuFolder) = 0 Then menuFolder = sh.SpecialFolders("Programs")
If Len(desktopFolder) = 0 Then desktopFolder = sh.SpecialFolders("Desktop")

Function ParentN(value, count)
  Dim n
  n = value
  For i = 1 To count
    n = fs.GetParentFolderName(n)
  Next
  ParentN = n
End Function

Function OwnedShortcut(linkPath, expectedName)
  Dim item, target, launch, working, description, expectedDescription, component
  OwnedShortcut = False
  On Error Resume Next
  If Not fs.FileExists(linkPath) Then Exit Function
  Set item = sh.CreateShortcut(linkPath)
  If Err.Number <> 0 Then Exit Function
  target = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
  If StrComp(item.TargetPath, target, vbTextCompare) <> 0 Then Exit Function
  If Len(item.Arguments) < 4 Then Exit Function
  If Left(item.Arguments, 1) <> Chr(34) Or Right(item.Arguments, 1) <> Chr(34) Then Exit Function
  launch = Mid(item.Arguments, 2, Len(item.Arguments) - 2)
  If InStr(launch, Chr(34)) > 0 Or InStr(launch, vbCr) > 0 Or InStr(launch, vbLf) > 0 Then Exit Function
  component = LCase(launch)
  If Right(component, Len("\plugins\codex-im\desktop\windows\launch.vbs")) = "\plugins\codex-im\desktop\windows\launch.vbs" Then
    expectedDescription = "Codex IM - QQ and WeChat for Codex"
  ElseIf Right(component, Len("\plugins\ternpost\desktop\windows\launch.vbs")) = "\plugins\ternpost\desktop\windows\launch.vbs" Then
    expectedDescription = "Ternpost Control Room - QQ and WeChat for Codex"
  Else
    Exit Function
  End If
  If LCase(fs.GetFileName(linkPath)) = "codex im.lnk" And expectedDescription <> "Codex IM - QQ and WeChat for Codex" Then Exit Function
  If LCase(fs.GetFileName(linkPath)) = "ternpost control room.lnk" And expectedDescription <> "Ternpost Control Room - QQ and WeChat for Codex" Then Exit Function
  If StrComp(item.WorkingDirectory, ParentN(launch, 5), vbTextCompare) <> 0 Then Exit Function
  If StrComp(item.Description, expectedDescription, vbBinaryCompare) <> 0 Then Exit Function
  If Err.Number = 0 Then OwnedShortcut = True
End Function

On Error Resume Next
For Each p In Array( _
  fs.BuildPath(menuFolder, "Codex IM.lnk"), _
  fs.BuildPath(desktopFolder, "Codex IM.lnk"), _
  fs.BuildPath(menuFolder, "Ternpost Control Room.lnk"), _
  fs.BuildPath(desktopFolder, "Ternpost Control Room.lnk"))
  Err.Clear
  If OwnedShortcut(p, fs.GetFileName(p)) Then fs.DeleteFile p, True
Next
WScript.Quit 0
