' Silent Windows Launcher for KI-Hub (runs Node app-launcher with zero console window)
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
launcherJs = fso.BuildPath(scriptDir, "app-launcher.mjs")
shell.CurrentDirectory = fso.GetParentFolderName(scriptDir)
shell.Run "node """ & launcherJs & """", 0, False
