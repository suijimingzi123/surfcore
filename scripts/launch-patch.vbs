' 2026-12-14：独立于 DSH 运行——DSH 关闭后继续打补丁并重开
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\patch-and-relaunch.ps1""", 0, False