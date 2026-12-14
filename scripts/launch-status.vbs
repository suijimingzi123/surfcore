' 打开 SurfCore 状态窗（可见控制台）
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""D:\dafeiyu-code\default-workspace\surfcore-main\scripts\status-window.ps1""", 1, False