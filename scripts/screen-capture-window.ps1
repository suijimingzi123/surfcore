param(
  [string]$Title = "明日方舟",
  [string]$Out = "D:\1\game-shot.jpg",
  [int]$MaxWidth = 480,
  [int]$Quality = 80,
  [switch]$FullScreen
)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinCap {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT p);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = 0; $y = 0; $w = $screen.Width; $h = $screen.Height
if (-not $FullScreen) {
  $p = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) {
    $hwnd = $p.MainWindowHandle
    if ([WinCap]::IsIconic($hwnd)) { [WinCap]::ShowWindow($hwnd, 9) | Out-Null; Start-Sleep -Milliseconds 300 }
    [WinCap]::SetForegroundWindow($hwnd) | Out-Null
    Start-Sleep -Milliseconds 200
    $cr = New-Object WinCap+RECT
    [WinCap]::GetClientRect($hwnd, [ref]$cr) | Out-Null
    $pt = New-Object WinCap+POINT
    [WinCap]::ClientToScreen($hwnd, [ref]$pt) | Out-Null
    $x = $pt.X; $y = $pt.Y; $w = $cr.Right - $cr.Left; $h = $cr.Bottom - $cr.Top
  }
}
if ($w -lt 8 -or $h -lt 8) { $x = 0; $y = 0; $w = $screen.Width; $h = $screen.Height }
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen((New-Object System.Drawing.Point $x, $y), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size $w, $h))
$g.Dispose()
$scale = [Math]::Min(1.0, $MaxWidth / $w)
$nw = [int]($w * $scale); $nh = [int]($h * $scale)
$small = New-Object System.Drawing.Bitmap $nw, $nh
$g2 = [System.Drawing.Graphics]::FromImage($small)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.DrawImage($bmp, 0, 0, $nw, $nh)
$g2.Dispose(); $bmp.Dispose()
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$Quality)
$small.Save($Out, $codec, $ep)
$small.Dispose()
Write-Output ("OK " + $Out + " " + $nw + "x" + $nh)
