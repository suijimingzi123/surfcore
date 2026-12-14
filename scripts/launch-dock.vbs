' launch-dock.vbs —— 静默启动桌面浮窗（2026-12-13 最终版）
'
' 目标：**完全不弹控制台**，但 WPF 浮窗正常显示。
'
' 实测结论（别改回去）：
'   · wscript（本身无控制台）+ Run 样式 0（隐藏）+ powershell -WindowStyle Hidden
'     → 控制台不出现，WPF 窗口**正常显示**（已验证 rect 1638,455 size 214x268）
'   · 之前以为"-WindowStyle Hidden 会把 WPF 一起藏掉"，那是旧脚本的 bug 造成的误判
'   · 不要用 cmd /c start（会闪一下黑控制台）
Option Explicit
Dim fso, shell, here, script, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(here, "dock-widget.ps1")
If Not fso.FileExists(script) Then
  WScript.Quit 2
End If
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & script & """"
shell.Run cmd, 0, False
