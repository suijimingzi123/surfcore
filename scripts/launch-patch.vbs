' 2026-12-14：独立于 DSH 运行——DSH 关闭后继续打补丁并重开
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""D:\dafeiyu-code\default-workspace\surfcore-main\scripts\patch-and-relaunch.ps1""", 0, False