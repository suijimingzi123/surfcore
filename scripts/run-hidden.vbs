' Hidden launcher for Windows scheduled tasks.
' wscript.exe is a GUI-subsystem host, so no console window flashes.
' Usage: wscript.exe //nologo run-hidden.vbs "G:\path\script.cmd"
Option Explicit
Dim sh, cmd, target
If WScript.Arguments.Count = 0 Then
  WScript.Quit 1
End If
target = WScript.Arguments(0)
Set sh = CreateObject("WScript.Shell")
cmd = "cmd /c """ & target & """"
sh.Run cmd, 0, False
