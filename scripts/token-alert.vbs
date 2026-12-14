' Token 超支弹窗（2026-11-14）。
' 用法：wscript.exe //nologo token-alert.vbs "<告警文本绝对路径>" [超时秒数]
' 文本由 daily-token-report.mjs 以 UTF-8 写好；这里用 ADODB.Stream 按 UTF-8 读，避免中文乱码。
Option Explicit

Dim args, filePath, seconds, stream, text, shell
Set args = WScript.Arguments
If args.Count < 1 Then WScript.Quit 1

filePath = args(0)
seconds = 600
If args.Count > 1 Then
  If IsNumeric(args(1)) Then seconds = CLng(args(1))
End If

Set stream = CreateObject("ADODB.Stream")
stream.Type = 2
stream.Charset = "utf-8"
stream.Open
stream.LoadFromFile filePath
text = stream.ReadText
stream.Close

Set shell = CreateObject("WScript.Shell")
' 48 = 感叹号图标 + 确定按钮；超时会自动关掉，不会挂住计划任务。
shell.Popup text, seconds, "SurfCore Token Alert", 48

WScript.Quit 0
