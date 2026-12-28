' System windowed entry; no cmd.exe, terminal window, administrator or service.
Option Explicit
Dim fs, sh, desktopDir, scriptPath, exe, candidate, root, dir, v, args, code, interactive, runtimeFile, input
Set fs=CreateObject("Scripting.FileSystemObject")
Set sh=CreateObject("WScript.Shell")
desktopDir=fs.GetParentFolderName(fs.GetParentFolderName(WScript.ScriptFullName))
scriptPath=fs.BuildPath(desktopDir,"launch.mjs")
exe=""
Sub Consider(p)
  If exe="" And Len(p)>0 Then
    If fs.FileExists(p) Then exe=p
  End If
End Sub
' A future packaged runtime takes precedence; existing installs use Node on the host.
root=fs.GetParentFolderName(fs.GetParentFolderName(fs.GetParentFolderName(desktopDir)))
runtimeFile=fs.BuildPath(root,"node-runtime.txt")
If fs.FileExists(runtimeFile) Then
  On Error Resume Next
  Set input=fs.OpenTextFile(runtimeFile,1,False,-1)
  candidate=""
  candidate=Trim(input.ReadLine)
  input.Close
  On Error GoTo 0
  If Len(candidate)>2 Then
    If Mid(candidate,2,2)=":\" And LCase(fs.GetFileName(candidate))="node.exe" Then Consider candidate
  End If
End If
Consider fs.BuildPath(root,"runtime\node.exe")
For Each v In Split(sh.Environment("PROCESS")("PATH"),";")
  dir=Replace(Trim(v),Chr(34),"")
  If Len(dir)>2 Then
    ' Skip relative path entries and empty components; never resolve against the desktop.
    If Mid(dir,2,2)=":\" Then Consider fs.BuildPath(dir,"node.exe")
  End If
Next
For Each v In Array("ProgramW6432","ProgramFiles","ProgramFiles(x86)")
  dir=sh.ExpandEnvironmentStrings("%" & v & "%")
  If Left(dir,1)<>"%" Then Consider fs.BuildPath(dir,"nodejs\node.exe")
Next
interactive=True
args=""
If WScript.Arguments.Count>0 Then
  Select Case WScript.Arguments(0)
    Case "--background", "--stop", "--status", "--login"
      args=" " & WScript.Arguments(0)
      interactive=False
    Case Else
      WScript.Quit 2
  End Select
End If
If exe="" Or Not fs.FileExists(scriptPath) Then
  If interactive Then MsgBox "Install Node.js 22.16 or later and reopen the Ternpost shortcut.",48,"Ternpost"
  WScript.Quit 1
End If
sh.CurrentDirectory=desktopDir
code=sh.Run(Chr(34) & exe & Chr(34) & " " & Chr(34) & scriptPath & Chr(34) & args,0,True)
If code<>0 And interactive Then MsgBox "Ternpost could not open its local control room. Check Node.js and the installation folder, then reopen the shortcut.",48,"Ternpost"
WScript.Quit code
