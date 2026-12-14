param(
  [string]$Action = "move",
  [int]$X = 0,
  [int]$Y = 0,
  [int]$X2 = 0,
  [int]$Y2 = 0,
  [int]$Duration = 300,
  [string]$Text = "",
  [string]$Key = ""
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinInput {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, IntPtr extra);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  public struct POINT { public int X; public int Y; }
  public const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004, RIGHTDOWN = 0x0008, RIGHTUP = 0x0010, MIDDLEDOWN = 0x0020, MIDDLEUP = 0x0040, WHEEL = 0x0800;
}
"@
function Move-Slow([int]$fromX, [int]$fromY, [int]$toX, [int]$toY, [int]$ms) {
  $steps = [Math]::Max(10, [int]($ms / 12))
  for ($i = 1; $i -le $steps; $i++) {
    $t = $i / $steps
    $cx = [int]($fromX + ($toX - $fromX) * $t)
    $cy = [int]($fromY + ($toY - $fromY) * $t)
    [WinInput]::SetCursorPos($cx, $cy) | Out-Null
    Start-Sleep -Milliseconds 12
  }
}
switch ($Action) {
  "move" { [WinInput]::SetCursorPos($X, $Y) | Out-Null; Write-Output "OK move $X,$Y" }
  "click" {
    [WinInput]::SetCursorPos($X, $Y) | Out-Null; Start-Sleep -Milliseconds 80
    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [WinInput]::mouse_event([WinInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "OK click $X,$Y"
  }
  "dblclick" {
    [WinInput]::SetCursorPos($X, $Y) | Out-Null; Start-Sleep -Milliseconds 60
    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    [WinInput]::mouse_event([WinInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 90
    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    [WinInput]::mouse_event([WinInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "OK dblclick $X,$Y"
  }
  "rightclick" {
    [WinInput]::SetCursorPos($X, $Y) | Out-Null; Start-Sleep -Milliseconds 60
    [WinInput]::mouse_event([WinInput]::RIGHTDOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [WinInput]::mouse_event([WinInput]::RIGHTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "OK rightclick $X,$Y"
  }
  "down" { [WinInput]::SetCursorPos($X, $Y) | Out-Null; Start-Sleep -Milliseconds 50; [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero); Write-Output "OK down $X,$Y" }
  "up" { [WinInput]::mouse_event([WinInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero); Write-Output "OK up" }
  "drag" {
    $p = New-Object WinInput+POINT
    [WinInput]::GetCursorPos([ref]$p) | Out-Null
    if ($X -ne 0 -or $Y -ne 0) {
      [WinInput]::SetCursorPos($X, $Y) | Out-Null
      $p.X = $X; $p.Y = $Y
      Start-Sleep -Milliseconds 120
    }
    # 按下前先小抖一下（让游戏先收到一次移动事件，知道光标在哪）
    [WinInput]::mouse_event(0x0001, 1, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [WinInput]::mouse_event(0x0001, -1, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 150
    # 用「相对移动事件」拖（游戏里用相对位移才收得到，SetCursorPos 常被忽略）
    $steps = [Math]::Max(30, [int]($Duration / 8))
    $prevX = $p.X; $prevY = $p.Y
    for ($i = 1; $i -le $steps; $i++) {
      $t = $i / $steps
      $tx = [int]($p.X + ($X2 - $p.X) * $t)
      $ty = [int]($p.Y + ($Y2 - $p.Y) * $t)
      $dx = $tx - $prevX; $dy = $ty - $prevY
      if ($dx -ne 0 -or $dy -ne 0) {
        [WinInput]::mouse_event(0x0001, $dx, $dy, 0, [IntPtr]::Zero)
        $prevX = $tx; $prevY = $ty
      }
      Start-Sleep -Milliseconds 8
    }
    Start-Sleep -Milliseconds 150
    [WinInput]::mouse_event([WinInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "OK drag -> $X2,$Y2"
  }
  "type" {
    [System.Windows.Forms.SendKeys]::SendWait($Text)
    Write-Output "OK type"
  }
  "key" {
    [System.Windows.Forms.SendKeys]::SendWait($Key)
    Write-Output "OK key $Key"
  }
  default { Write-Output "ERR unknown action"; exit 1 }
}
