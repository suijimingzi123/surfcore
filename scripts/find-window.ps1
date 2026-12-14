param([string]$Title = "明日方舟", [switch]$ClientArea)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinRect {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT p);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$p = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "ERR no window"; exit 1 }
$h = $p.MainWindowHandle
if ([WinRect]::IsIconic($h)) { [WinRect]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 400 }
[WinRect]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 250
if ($ClientArea) {
  $cr = New-Object WinRect+RECT
  [WinRect]::GetClientRect($h, [ref]$cr) | Out-Null
  $pt = New-Object WinRect+POINT
  $pt.X = 0; $pt.Y = 0
  [WinRect]::ClientToScreen($h, [ref]$pt) | Out-Null
  $x = $pt.X; $y = $pt.Y; $w = $cr.Right - $cr.Left; $ht = $cr.Bottom - $cr.Top
} else {
  $wr = New-Object WinRect+RECT
  [WinRect]::GetWindowRect($h, [ref]$wr) | Out-Null
  $x = $wr.Left; $y = $wr.Top; $w = $wr.Right - $wr.Left; $ht = $wr.Bottom - $wr.Top
}
Write-Output ("OK " + $x + " " + $y + " " + $w + " " + $ht)
