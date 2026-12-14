# dock-widget.ps1 —— 桌面悬浮窗 v3（2026-12-13）
#
# 和网页浮窗同一套视觉，但独立于 DSH 窗口：
#   · 圆角、蓝底白字、连接用**圆点**
#   · 标题栏：左「● 记忆系统」，右「— ×」（按钮靠右）
#   · 尺寸更小（宽 214，行距紧凑）
#   · 启动立即向插件报备（wantOpen）→ 网页浮窗彻底消失（互斥）
#   · × 关闭前按心跳判定：里面没活着就拒绝关
#   · 第一件事：隐藏自己的控制台窗口（不能用 -WindowStyle Hidden，那会连 WPF 一起藏）

Add-Type -AssemblyName PresentationFramework
# 2026-12-13：显隐要直接用 Win32（WPF 的 Visibility=Hidden 会结束 ShowDialog 的循环，定时器全停）
try {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Win32Show {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@
} catch {}
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$cfgPath = Join-Path $root 'state\dock-widget-token.json'
$posPath = Join-Path $root 'state\dock-widget-pos.json'
$runLog  = Join-Path $root 'state\dock-widget-run.log'
$beatPath = Join-Path $root 'state\dock-widget-beat.json'

function Log([string]$msg) {
  try { ('[' + (Get-Date -Format 'HH:mm:ss') + '] ' + $msg) | Out-File -Append -Encoding UTF8 $runLog } catch {}
}

# ── 隐藏自己的控制台（只藏控制台窗口，不影响 WPF）───────────────
try {
  $sig = '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);'
  $w = Add-Type -MemberDefinition $sig -Name ConsoleHide -Namespace Dock -PassThru
  $ch = $w::GetConsoleWindow()
  if ($ch -ne [IntPtr]::Zero) { $w::ShowWindow($ch, 0) | Out-Null }
} catch {}

function Read-Cfg {
  try {
    $c = Get-Content -Raw -Encoding UTF8 $cfgPath | ConvertFrom-Json
    if ($c.baseUrl -and $c.token) { return $c }
  } catch {}
  return $null
}

function Api([string]$action) {
  try {
    $cfg = Read-Cfg
    if (-not $cfg) { return $null }
    $u = ($cfg.baseUrl.TrimEnd('/')) + '/presence?action=' + $action + '&kind=desktop&t=' + $cfg.token
    return Invoke-RestMethod -Uri $u -TimeoutSec 5
  } catch { return $null }
}

$cfg0 = Read-Cfg
if (-not $cfg0) {
  [System.Windows.MessageBox]::Show("读不到 $cfgPath`n先在 DSH 里点一次浮窗的「出窗」。", '记忆浮窗') | Out-Null
  exit 1
}
Log ('启动 pid=' + $PID)

# 2026-12-13：单实例保护（内核命名互斥量）。
# 之前的"查命令行找同类进程"会把自己也算进去而误退出；互斥量不会。
$script:mutex = New-Object System.Threading.Mutex($false, 'Local\SurfcoreDockWidgetMutex')
if (-not $script:mutex.WaitOne(0)) {
  Log '已有实例在跑，本次退出'
  exit 0
}

# 启动即报备：让网页浮窗彻底消失（互斥）
Api 'wantOpen' | Out-Null

# ── 窗口 ────────────────────────────────────────────────
$win = New-Object System.Windows.Window
$win.WindowStyle = 'None'
$win.AllowsTransparency = $true
$win.Background = [System.Windows.Media.Brushes]::Transparent
$win.Topmost = $true
$win.ShowInTaskbar = $false
$win.ResizeMode = 'NoResize'
$win.SizeToContent = 'Height'
$win.Width = 214

$border = New-Object System.Windows.Controls.Border
$border.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(31, 95, 208))
$border.CornerRadius = '10'
$border.Padding = '0'
$border.ClipToBounds = $true
$win.Content = $border

# 2026-12-14：WPF 的 Border.CornerRadius 只画圆角，**不裁剪子元素/窗口矩形**，
# 所以收起时会看到方角。这里用 RectangleGeometry 真裁剪（随尺寸变化重设）。
function Update-RoundedClip {
  try {
    $w = $border.ActualWidth; $h = $border.ActualHeight
    if ($w -le 0 -or $h -le 0) { return }
    $radius = if ($script:collapsed) { [Math]::Min(16, $h / 2) } else { 10 }
    $border.Clip = New-Object System.Windows.Media.RectangleGeometry((New-Object System.Windows.Rect(0, 0, $w, $h)), $radius, $radius)
  } catch {}
}
$border.Add_SizeChanged({ Update-RoundedClip })
$win.Add_Loaded({ Update-RoundedClip })

$stack = New-Object System.Windows.Controls.StackPanel
$border.Child = $stack

# ── 标题栏：Grid 三列，按钮靠右 ─────────────────────────
$head = New-Object System.Windows.Controls.Border
$head.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(40, 255, 255, 255))
$head.Padding = '8,5'
$head.Cursor = [System.Windows.Input.Cursors]::SizeAll
$stack.Children.Add($head) | Out-Null

$hg = New-Object System.Windows.Controls.Grid
$head.Child = $hg
$c1 = New-Object System.Windows.Controls.ColumnDefinition; $c1.Width = New-Object System.Windows.GridLength(1, 'Star')
$c2 = New-Object System.Windows.Controls.ColumnDefinition; $c2.Width = New-Object System.Windows.GridLength(1, 'Auto')
$hg.ColumnDefinitions.Add($c1); $hg.ColumnDefinitions.Add($c2)

$left = New-Object System.Windows.Controls.StackPanel
$left.Orientation = 'Horizontal'
[System.Windows.Controls.Grid]::SetColumn($left, 0)
$hg.Children.Add($left) | Out-Null

$dot = New-Object System.Windows.Shapes.Ellipse
$dot.Width = 8; $dot.Height = 8
$dot.Fill = [System.Windows.Media.Brushes]::LimeGreen
$dot.Margin = '0,0,6,0'
$dot.VerticalAlignment = 'Center'
$left.Children.Add($dot) | Out-Null

$titleText = New-Object System.Windows.Controls.TextBlock
$titleText.Text = '记忆系统'
$titleText.Foreground = [System.Windows.Media.Brushes]::White
$titleText.FontWeight = 'Bold'
$titleText.FontSize = 12
$titleText.VerticalAlignment = 'Center'
$left.Children.Add($titleText) | Out-Null

$right = New-Object System.Windows.Controls.StackPanel
$right.Orientation = 'Horizontal'
$right.HorizontalAlignment = 'Right'
[System.Windows.Controls.Grid]::SetColumn($right, 1)
$hg.Children.Add($right) | Out-Null

# 2026-12-13：标题栏按钮统一为"无框、透明底、白字"，和网页浮窗一致（主人要求去掉白框）
function New-HeadBtn([string]$label, [int]$size = 14) {
  $b = New-Object System.Windows.Controls.Button
  $b.Content = $label
  $b.Width = 22; $b.Height = 20
  $b.Margin = '0,0,0,0'
  $b.Padding = '0'
  $b.FontSize = $size
  $b.FontWeight = 'Bold'
  $b.HorizontalContentAlignment = 'Center'
  $b.VerticalContentAlignment = 'Center'
  $b.Foreground = [System.Windows.Media.Brushes]::White
  $b.Background = [System.Windows.Media.Brushes]::Transparent
  $b.BorderThickness = '0'
  $b.Cursor = [System.Windows.Input.Cursors]::Hand
  return $b
}
$minBtn = New-HeadBtn '' 15
$lineShape = New-Object System.Windows.Shapes.Rectangle
$lineShape.Width = 11; $lineShape.Height = 2
$lineShape.Fill = [System.Windows.Media.Brushes]::White
$lineShape.HorizontalAlignment = 'Center'
$lineShape.VerticalAlignment = 'Center'
$minBtn.Content = $lineShape
# 2026-12-13 主人要求：× 不要白框、要更显眼（大一点）
$closeBtn = New-HeadBtn '×' 16
$closeBtn.Width = 22
$closeBtn.Height = 20
$closeBtn.Margin = '8,0,0,0'
$right.Children.Add($minBtn) | Out-Null
$right.Children.Add($closeBtn) | Out-Null

# 2026-12-13：标题栏既能拖、收起后点一下又能展开。
# 用位移阈值区分：移动超过 3px 算拖动；没移动才算点击。
# 2026-12-13：别让窗口跑出工作区（否则右侧/底部被切掉）
function Clamp-Window {
  try {
    $w = if ($win.ActualWidth -gt 0) { $win.ActualWidth } else { $win.Width }
    $h = if ($win.ActualHeight -gt 0) { $win.ActualHeight } else { 300 }
    if ($win.Left -lt $wa.Left) { $win.Left = $wa.Left }
    if ($win.Top -lt $wa.Top) { $win.Top = $wa.Top }
    if (($win.Left + $w) -gt $wa.Right) { $win.Left = $wa.Right - $w }
    if (($win.Top + $h) -gt $wa.Bottom) { $win.Top = $wa.Bottom - $h }
  } catch {}
}

$script:dragging = $false
$script:moved = $false
$script:lastPoint = $null
$script:userClosed = $false   # 用户点过 ×（主动关闭）→ 看门狗不再自动弹出
$head.Add_LostMouseCapture({ $script:dragging = $false })

$head.Add_MouseLeftButtonDown({
  $script:dragging = $true
  $script:moved = $false
  $script:lastPoint = $_.GetPosition($win)
  $head.CaptureMouse() | Out-Null
})

$head.Add_MouseMove({
  if (-not $script:dragging) { return }
  if ([System.Windows.Input.Mouse]::LeftButton -ne [System.Windows.Input.MouseButtonState]::Pressed) {
    $script:dragging = $false
    try { $head.ReleaseMouseCapture() } catch {}
    return
  }
  $pt = $_.GetPosition($win)
  if ($script:lastPoint -ne $null) {
    $dx = $pt.X - $script:lastPoint.X
    $dy = $pt.Y - $script:lastPoint.Y
    if ([Math]::Abs($dx) -gt 1 -or [Math]::Abs($dy) -gt 1) { $script:moved = $true }
    if ($script:moved) {
      $win.Left = $win.Left + $dx
      $win.Top = $win.Top + $dy
    }
  }
})

$head.Add_MouseLeftButtonUp({
  $script:dragging = $false
  $head.ReleaseMouseCapture()
  # 收起状态下、且没拖动 → 视为点击，展开
  if ($script:collapsed -and -not $script:moved) { Set-Collapsed $false }
  Clamp-Window
})

# ── 内容区 ──────────────────────────────────────────────
$body = New-Object System.Windows.Controls.StackPanel
$body.Margin = '9,6,9,8'
$stack.Children.Add($body) | Out-Null

$rowsPanel = New-Object System.Windows.Controls.StackPanel
$body.Children.Add($rowsPanel) | Out-Null

$sep = New-Object System.Windows.Controls.Border
$sep.Height = 1
$sep.Margin = '0,6,0,5'
$sep.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(70, 255, 255, 255))
$body.Children.Add($sep) | Out-Null

$linksPanel = New-Object System.Windows.Controls.StackPanel
$body.Children.Add($linksPanel) | Out-Null

# 2026-12-14 操作台：档位一行（和网页浮窗同一份数据）
$tierText = New-Object System.Windows.Controls.TextBlock
$tierText.Foreground = [System.Windows.Media.Brushes]::White
$tierText.Opacity = 0.75
$tierText.FontSize = 10
$tierText.Margin = '0,6,0,0'
$body.Children.Add($tierText) | Out-Null

# 2026-12-14 操作台：桌面窗档位轨道（宽度与「详情」一致；滑块在最上层，白描边）
$tierSwitch = New-Object System.Windows.Controls.Border
$tierSwitch.Height = 26
$tierSwitch.CornerRadius = '13'
$tierSwitch.Margin = "0,6,0,0"
$tierSwitch.HorizontalAlignment = 'Stretch'
$tierSwitch.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(70, 0, 0, 0))
$tierSwitch.BorderBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(150, 255, 255, 255))
$tierSwitch.BorderThickness = '1'
$tierSwitch.Cursor = [System.Windows.Input.Cursors]::Hand
$body.Children.Add($tierSwitch) | Out-Null

$tierGrid = New-Object System.Windows.Controls.Grid
for ($i = 0; $i -lt 3; $i++) { $c = New-Object System.Windows.Controls.ColumnDefinition; $c.Width = New-Object System.Windows.GridLength(1, "Star"); $tierGrid.ColumnDefinitions.Add($c) }
$tierSwitch.Child = $tierGrid

# 标签（先加，滑块后加压在上层但半透明，文字仍可见）
$script:tierLabels = @()
$tierNames = @("省", "标准", "高")
for ($i = 0; $i -lt 3; $i++) {
  $t = New-Object System.Windows.Controls.TextBlock
  $t.Text = $tierNames[$i]
  $t.Foreground = [System.Windows.Media.Brushes]::White
  $t.FontSize = 11
  $t.HorizontalAlignment = "Center"
  $t.VerticalAlignment = "Center"
  [System.Windows.Controls.Grid]::SetColumn($t, $i)
  [System.Windows.Controls.Panel]::SetZIndex($t, 2)
  $tierGrid.Children.Add($t) | Out-Null
  $script:tierLabels += $t
}

# 滑块（最上层，白描边 + 半透明填充）
# 2026-12-14：三段各一个透明按钮——点击精确选档，不再靠坐标猜（之前点不到中间档）
$script:tierHit = @()
for ($i = 0; $i -lt 3; $i++) {
  $hb = New-Object System.Windows.Controls.Button
  $hb.Tag = $i
  $hb.Background = [System.Windows.Media.Brushes]::Transparent
  $hb.BorderThickness = "0"
  $hb.Opacity = 0.01
  $hb.Cursor = [System.Windows.Input.Cursors]::Hand
  [System.Windows.Controls.Grid]::SetColumn($hb, $i)
  [System.Windows.Controls.Panel]::SetZIndex($hb, 4)
  $hb.Add_Click({ param($sender, $e) ; Set-TierIndex ([int]$sender.Tag) $true })
  $tierGrid.Children.Add($hb) | Out-Null
  $script:tierHit += $hb
}
$script:tierKnob = New-Object System.Windows.Controls.Border
$script:tierKnob.Width = 56
$script:tierKnob.Height = 18
$script:tierKnob.CornerRadius = '9'
$script:tierKnob.HorizontalAlignment = 'Left'
$script:tierKnob.VerticalAlignment = 'Center'
$script:tierKnob.Margin = New-Object System.Windows.Thickness(4, 0, 0, 0)
$script:tierKnob.Opacity = 0.92
$script:tierKnob.BorderBrush = [System.Windows.Media.Brushes]::White
$script:tierKnob.BorderThickness = '2'
$script:tierKnob.IsHitTestVisible = $false
$tierGrid.Children.Add($script:tierKnob) | Out-Null
[System.Windows.Controls.Grid]::SetColumnSpan($script:tierKnob, 3)
[System.Windows.Controls.Panel]::SetZIndex($script:tierKnob, 3)

$script:tierIds = @("saver", "standard", "rich")
$script:tierColors = @("#22c55e", "#3b82f6", "#f97316")
$panelColors = @("#166534", "#1d4ed8", "#c2410c")
$script:tierIndex = 1

function Set-TierIndex([int]$idx, [bool]$apply) {
  try {
    $idx = [Math]::Max(0, [Math]::Min(2, $idx))
    $script:tierIndex = $idx
    $w = 0.0
    try { $w = [double]$tierSwitch.ActualWidth } catch {}
    if (-not ($w -gt 0)) { $w = 214 }
    $seg = ($w - 8) / 3
    $knobW = [Math]::Max(40, $seg - 6)
    $script:tierKnob.Width = $knobW
    $script:tierKnob.Margin = New-Object System.Windows.Thickness((4 + $idx * $seg + 3), 0, 0, 0)
    $script:tierKnob.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($script:tierColors[$idx]))
    try { $border.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($panelColors[$idx])) } catch {}
    for ($li = 0; $li -lt 3; $li++) { $script:tierLabels[$li].FontWeight = if ($li -eq $idx) { "Bold" } else { "Normal" } }
    if ($apply) {
      $cfg = Read-Cfg
      if ($cfg) {
        $u = ($cfg.baseUrl.TrimEnd("/")) + "/tier?t=" + $cfg.token + "&set=" + $script:tierIds[$idx]
        Invoke-RestMethod -Uri $u -TimeoutSec 5 | Out-Null
        Refresh-Dock
      }
    }
  } catch { Log ("Set-TierIndex 异常: " + $_) }
}

function TierIndexAt([double]$x) {
  $w = $tierSwitch.ActualWidth
  if (-not ($w -gt 0)) { $w = 214 }
  $r = [Math]::Max(0, [Math]::Min(0.999, $x / $w))
  return [int][Math]::Floor($r * 3)
}

$script:tierDragging = $false
$tierSwitch.Add_SizeChanged({ Set-TierIndex $script:tierIndex $false })
$tierSwitch.Add_MouseLeftButtonDown({
  param($sender, $e)
  try {
    $script:tierDragging = $true
    $tierSwitch.CaptureMouse() | Out-Null
    Set-TierIndex (TierIndexAt $e.GetPosition($tierGrid).X) $true
  } catch { Log ("tier down 异常: " + $_) }
})
$tierSwitch.Add_MouseMove({
  param($sender, $e)
  try {
    if (-not $script:tierDragging) { return }
    if ([System.Windows.Input.Mouse]::LeftButton -ne [System.Windows.Input.MouseButtonState]::Pressed) {
      $script:tierDragging = $false
      try { $tierSwitch.ReleaseMouseCapture() } catch {}
      return
    }
    $idx = TierIndexAt $e.GetPosition($tierSwitch).X
    if ($idx -ne $script:tierIndex) { Set-TierIndex $idx $false }
  } catch {}
})
$tierSwitch.Add_MouseLeftButtonUp({
  param($sender, $e)
  try {
    if (-not $script:tierDragging) { return }
    if ([System.Windows.Input.Mouse]::LeftButton -ne [System.Windows.Input.MouseButtonState]::Pressed) {
      $script:tierDragging = $false
      try { $tierSwitch.ReleaseMouseCapture() } catch {}
      return
    }
    $script:tierDragging = $false
    $tierSwitch.ReleaseMouseCapture()
    Set-TierIndex (TierIndexAt $e.GetPosition($tierSwitch).X) $true
  } catch { Log ("tier up 异常: " + $_) }
})
$errText = New-Object System.Windows.Controls.TextBlock
$errText.Foreground = [System.Windows.Media.Brushes]::LightYellow
$errText.FontSize = 10
$errText.TextWrapping = 'Wrap'
$errText.Margin = '0,5,0,0'
$body.Children.Add($errText) | Out-Null

$detailBtn = New-Object System.Windows.Controls.Button
$detailBtn.Content = '详情'
$detailBtn.Height = 22
$detailBtn.Margin = '0,7,0,0'
$detailBtn.FontSize = 11
$detailBtn.Foreground = [System.Windows.Media.Brushes]::White
$detailBtn.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(64, 255, 255, 255))
$detailBtn.BorderBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(130, 255, 255, 255))
$detailBtn.BorderThickness = '1'
$detailBtn.Cursor = [System.Windows.Input.Cursors]::Hand
$body.Children.Add($detailBtn) | Out-Null

function New-WhiteText([string]$text, [string]$align = 'Left', [bool]$bold = $false, [double]$opacity = 1.0, [int]$size = 11) {
  $t = New-Object System.Windows.Controls.TextBlock
  $t.Text = $text
  $t.Foreground = [System.Windows.Media.Brushes]::White
  $t.FontSize = $size
  $t.Opacity = $opacity
  if ($bold) { $t.FontWeight = 'Bold' }
  if ($align -eq 'Right') { $t.TextAlignment = 'Right' }
  return $t
}

function Update-Dock {
  param($payload)
  if (-not $payload -or $payload.ok -eq $false) {
    $errText.Text = '读取失败：' + ($(if ($payload) { $payload.error } else { '接口无响应' }))
    $dot.Fill = [System.Windows.Media.Brushes]::OrangeRed
    return
  }
  $errText.Text = ''
  try {
    $tier = $payload.extra.tier
    if ($tier) {
      $tierText.Text = '档位：' + $tier.label + ' · 约 ' + $tier.estimate.tokens + ' tokens/次'
      $idx = [Array]::IndexOf($script:tierIds, [string]$tier.id)
      if ($idx -ge 0) { Set-TierIndex $idx $false }
    } else {
      $tierText.Text = ''
    }
  } catch { $tierText.Text = '' }
  $titleText.Text = if ($payload.title) { [string]$payload.title } else { '状态' }

  $rowsPanel.Children.Clear()
  foreach ($row in @($payload.rows)) {
    $g = New-Object System.Windows.Controls.Grid
    $g.Margin = '0,0,0,1'
    $c1 = New-Object System.Windows.Controls.ColumnDefinition; $c1.Width = New-Object System.Windows.GridLength(1, 'Star')
    $c2 = New-Object System.Windows.Controls.ColumnDefinition; $c2.Width = New-Object System.Windows.GridLength(1, 'Auto')
    $g.ColumnDefinitions.Add($c1); $g.ColumnDefinitions.Add($c2)
    $l = New-WhiteText ([string]$row.label) 'Left' $false 0.85
    $v = New-WhiteText ([string]$row.value) 'Right' $true
    [System.Windows.Controls.Grid]::SetColumn($v, 1)
    $g.Children.Add($l) | Out-Null
    $g.Children.Add($v) | Out-Null
    $rowsPanel.Children.Add($g) | Out-Null
  }

  $linksPanel.Children.Clear()
  $allOk = $true
  foreach ($link in @($payload.links)) {
    if ($link.ok -ne $true) { $allOk = $false }
    $g = New-Object System.Windows.Controls.Grid
    $g.Margin = '0,0,0,1'
    $c0 = New-Object System.Windows.Controls.ColumnDefinition; $c0.Width = New-Object System.Windows.GridLength(14, 'Pixel')
    $c1 = New-Object System.Windows.Controls.ColumnDefinition; $c1.Width = New-Object System.Windows.GridLength(1, 'Star')
    $c2 = New-Object System.Windows.Controls.ColumnDefinition; $c2.Width = New-Object System.Windows.GridLength(1, 'Auto')
    $g.ColumnDefinitions.Add($c0); $g.ColumnDefinitions.Add($c1); $g.ColumnDefinitions.Add($c2)
    # 圆点（主人要求：连接前面是圆点）
    $d = New-Object System.Windows.Shapes.Ellipse
    $d.Width = 7; $d.Height = 7
    $d.VerticalAlignment = 'Center'
    $d.HorizontalAlignment = 'Left'
    $d.Fill = if ($link.ok -eq $true) { [System.Windows.Media.Brushes]::LightGreen } else { [System.Windows.Media.Brushes]::OrangeRed }
    [System.Windows.Controls.Grid]::SetColumn($d, 0)
    $n = New-WhiteText ([string]$link.name) 'Left' $false 0.9
    [System.Windows.Controls.Grid]::SetColumn($n, 1)
    $dv = New-WhiteText ([string]$link.detail) 'Right' $false 0.8
    [System.Windows.Controls.Grid]::SetColumn($dv, 2)
    $g.Children.Add($d) | Out-Null
    $g.Children.Add($n) | Out-Null
    $g.Children.Add($dv) | Out-Null
    $linksPanel.Children.Add($g) | Out-Null
  }
  $dot.Fill = if ($allOk) { [System.Windows.Media.Brushes]::LimeGreen } else { [System.Windows.Media.Brushes]::OrangeRed }
}

function Touch-Beat {
  try { (Get-Date).ToUniversalTime().ToString('o') | Set-Content -Encoding UTF8 $beatPath } catch {}
}

function Refresh-Dock {
  Touch-Beat
  try {
    $cfg = Read-Cfg
    if (-not $cfg) { Update-Dock @{ ok = $false; error = '读不到令牌文件' }; return }
    $u = ($cfg.baseUrl.TrimEnd('/')) + '/status?kind=desktop&t=' + $cfg.token
    $resp = Invoke-RestMethod -Uri $u -TimeoutSec 6
    Update-Dock $resp
  } catch {
    Update-Dock @{ ok = $false; error = $_.Exception.Message }
  }
}

# ── 交互 ────────────────────────────────────────────────
# 2026-12-13：自动切换的核心——判断 DSH 主窗口是否真的在屏幕上。
# 可见 → 藏起自己（用网页里的浮窗）；不可见/最小化 → 自己冒出来。
try {
  $sig2 = '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'
  $W32 = Add-Type -MemberDefinition $sig2 -Name WinState -Namespace Dock -PassThru
} catch {}
function DshVisible {
  try {
    $procs = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue
    foreach ($p2 in @($procs)) {
      $h = $p2.MainWindowHandle
      if ($h -eq 0) { continue }
      if ($W32::IsIconic($h)) { continue }
      if ($W32::IsWindowVisible($h)) { return $true }
    }
    return $false
  } catch { return $false }
}

$script:collapsed = $false
function Set-Collapsed([bool]$on) {
  $script:collapsed = $on
  # 2026-12-13 主人要求：收起后是网页那个"药丸"——「● 记忆」+ ×（不要 —）；
  # 展开时是「● 记忆系统」+ — + ×。点药丸展开。
  $body.Visibility = if ($on) { 'Collapsed' } else { 'Visible' }
  $titleText.Text = if ($on) { '记忆' } else { '记忆系统' }
  $closeBtn.FontSize = if ($on) { 17 } else { 16 }
  $minBtn.Visibility = if ($on) { 'Collapsed' } else { 'Visible' }
  # 收起时让窗口贴合内容宽度；展开时恢复固定 214（否则中间空一大截）
  if ($on) {
    $win.SizeToContent = 'WidthAndHeight'
    $win.Width = [double]::NaN
  } else {
    $win.SizeToContent = 'Height'
    $win.Width = 214
  }
  # Set-Collapsed 后重设圆角裁剪（收起/展开尺寸不同）
  Update-RoundedClip
  if (-not $on) { Refresh-Dock; Clamp-Window }
}

$minBtn.Add_Click({ Set-Collapsed $true })

$closeBtn.Add_Click({
  # 2026-12-14：点 × 只隐藏窗口，不退出进程（否则看门狗死掉，DSH 隐藏后再也出不来）
  try { Api 'wantClose' | Out-Null } catch {}
  Log '用户点 ×：隐藏桌面窗（进程保留）'
  try {
    if (-not $script:hwnd) {
      $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
      $script:hwnd = $helper.Handle
    }
    [Win32Show]::ShowWindow($script:hwnd, 0) | Out-Null
  } catch { try { $win.Hide() } catch {} }
  $script:shown = $false
  $script:userClosed = $true
})

$detailBtn.Add_Click({
  try {
    $cfg = Read-Cfg
    if ($cfg) {
      Start-Process (($cfg.baseUrl.TrimEnd('/')) + '/page?t=' + $cfg.token) | Out-Null
      # 2026-12-14 主人要求：外面窗和它自己的详情页互斥——打开详情就把小窗收起
      $script:detailGuardUntil = (Get-Date).AddMinutes(5)
      Log '打开详情页：桌面窗先收起（5 分钟内不自动弹出）'
      try {
        if (-not $script:hwnd) {
          $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
          $script:hwnd = $helper.Handle
        }
        [Win32Show]::ShowWindow($script:hwnd, 0) | Out-Null
      } catch {}
      $script:shown = $false
    }
  } catch {}
})

# ── 位置（记忆；越界就回右下角）──────────────────────────
Add-Type -AssemblyName System.Windows.Forms
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$place = $null
if (Test-Path $posPath) { try { $place = Get-Content -Raw $posPath | ConvertFrom-Json } catch {} }
$win.WindowStartupLocation = 'Manual'
if ($place -and [double]$place.left -ge 0 -and [double]$place.left -lt ($wa.Right - 60) -and [double]$place.top -ge 0 -and [double]$place.top -lt ($wa.Bottom - 40)) {
  $win.Left = [double]$place.left
  $win.Top = [double]$place.top
} else {
  $win.Left = $wa.Right - 250
  $win.Top = $wa.Bottom - 380
}
$win.Add_LocationChanged({
  try { @{ left = $win.Left; top = $win.Top } | ConvertTo-Json -Compress | Set-Content -Encoding UTF8 $posPath } catch {}
})

$script:lastVis = $null
$script:lastVis = $null
$script:shown = $true
function Watch-Dsh {
  try {
    if (-not $script:hwnd) {
      $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
      $script:hwnd = $helper.Handle
    }
    # 2026-12-14：退出 DSH 时（进程没了）别把外面窗带出来
    $procCount = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue).Count
    if ($procCount -eq 0) {
      if ($script:shown) {
        [Win32Show]::ShowWindow($script:hwnd, 0) | Out-Null
        $script:shown = $false
        Log 'DSH 已退出 -> 桌面窗隐藏'
      }
      return
    }
    $vis = DshVisible
    if ($script:lastVis -ne $vis) { $script:lastVis = $vis; Log ('DSH 可见=' + $vis) }
    if ($vis) {
      try { $script:detailGuardUntil = $null; $script:userClosed = $false } catch {}
      if ($script:shown) {
        Api 'wantClose' | Out-Null
        [Win32Show]::ShowWindow($script:hwnd, 0) | Out-Null   # SW_HIDE
        $script:shown = $false
        Log 'DSH 在屏幕上 -> 桌面窗隐藏'
      }
    } else {
      if ($script:userClosed) { return }
      $guard = $null
      try { $guard = $script:detailGuardUntil } catch {}
      if ($guard -and (Get-Date) -lt $guard) { return }
      if (-not $script:shown) {
        Api 'wantOpen' | Out-Null
        [Win32Show]::ShowWindow($script:hwnd, 4) | Out-Null   # SW_SHOWNOACTIVATE
        $script:shown = $true
        Log 'DSH 不在前台 -> 桌面窗出现'
      }
    }
  } catch { Log ('watch 异常: ' + $_) }
}

$watch = New-Object System.Windows.Threading.DispatcherTimer
$watch.Interval = [TimeSpan]::FromMilliseconds(1000)
$watch.Add_Tick({ Watch-Dsh })
$watch.Start()

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(5)
$timer.Add_Tick({ Refresh-Dock })
$timer.Start()

$win.Add_Loaded({ Log '窗口已显示'; Refresh-Dock; Watch-Dsh })
$win.Add_Closed({ Log '窗口已关闭' })
[void]$win.ShowDialog()
