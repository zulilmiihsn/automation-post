Option Explicit

Dim fso, shell, repoRoot, launchScript, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

repoRoot = fso.GetParentFolderName(WScript.ScriptFullName)
launchScript = fso.BuildPath(repoRoot, "scripts\launch.ps1")

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & launchScript & """ -Tray"
shell.Run cmd, 0, False
