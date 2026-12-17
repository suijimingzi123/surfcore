# SurfCore 状态窗（2026-12-14）
# 双击桌面「SurfCore 状态窗」打开；关掉窗口即退出。-Once 只打印一次。
param([switch]$Once)
$repo = (Split-Path -Parent $PSScriptRoot)
$lpPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'local-paths.json'
$lp = if (Test-Path $lpPath) { Get-Content $lpPath -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }
$node = if ($lp -and $lp.node) { $lp.node } elseif ($env:SURFCORE_NODE) { $env:SURFCORE_NODE } else { 'node' }
$exe = if ($lp -and $lp.dsh_exe) { $lp.dsh_exe } elseif ($env:SURFCORE_DSH_EXE) { $env:SURFCORE_DSH_EXE } else { 'DeepSeek Harness.exe' }
$patchLog  = Join-Path $repo 'state\dsh-patch.log'
$pluginLog = Join-Path $env:USERPROFILE '.dsh\surfcore\plugin.log'
$bridgeLog = Join-Path $repo 'state\bridge.log'
$tokenFile = Join-Path $repo 'state\dock-widget-token.json'

try { $Host.UI.RawUI.WindowTitle = 'SurfCore Status' } catch {}

# 静默 TCP 探测（Test-NetConnection 会打进度，导致闪屏）
function Test-Port([int]$port, [int]$timeoutMs = 250) {
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $task = $c.ConnectAsync('127.0.0.1', $port)
    if (-not $task.Wait($timeoutMs)) { $c.Close(); return $false }
    $ok = $c.Connected
    $c.Close()
    return $ok
  } catch { return $false }
}

function Row([string]$key, [string]$value, [string]$color = 'Gray') {
  Write-Host ('  ' + $key.PadRight(10)) -NoNewline -ForegroundColor DarkGray
  Write-Host $value -ForegroundColor $color
}

$patchCache = 'unknown'
$patchAt = [datetime]::MinValue

do {
  if (-not $Once) { Clear-Host }
  Write-Host ''
  Write-Host ('  SurfCore Status   ' + (Get-Date -Format 'HH:mm:ss')) -ForegroundColor Cyan
  Write-Host ('  ' + ('-' * 44)) -ForegroundColor DarkGray

  $dsh = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue
  if ($dsh) {
    $ver = ''
    try { $ver = (Get-Item $exe).VersionInfo.FileVersion } catch {}
    Row 'DSH' ('运行中  pid=' + ($dsh | Select-Object -First 1).Id + '  v' + $ver) 'Green'
  } else { Row 'DSH' '未运行' 'Red' }

  $bridge = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'bridge\.js' }
  if ($bridge) { Row 'Bridge' ('运行中  pid=' + @($bridge)[0].ProcessId) 'Green' } else { Row 'Bridge' '未运行' 'Yellow' }

  if (Test-Port 3001) { Row 'SnowLuma' '端口 3001 在线' 'Green' } else { Row 'SnowLuma' '端口 3001 未监听' 'Yellow' }

  $self = $PID
  $dock = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $self -and $_.CommandLine -and $_.CommandLine -like '*dock-widget.ps1*' }
  if ($dock) { Row 'Dock' ('运行中  pid=' + @($dock)[0].ProcessId) 'Green' } else { Row 'Dock' '未运行（看门狗 60 秒内会拉起）' 'Yellow' }

  try {
    $j = Get-Content -Raw -Encoding UTF8 $tokenFile | ConvertFrom-Json
    Row 'Server' ([string]$j.baseUrl) 'Gray'
  } catch { Row 'Server' '还没生成地址' 'Yellow' }

  # 补丁状态：30 秒才查一次（每 2 秒跑 node 会超时）
  if (((Get-Date) - $patchAt).TotalSeconds -gt 30) {
    $patchAt = Get-Date
    $patchCache = 'unknown'
    try {
      $out = & $node (Join-Path $repo 'scripts\patch-dsh-session-guard.mjs') --check 2>&1 | Out-String
      if ($out -match 'patched') { if ($out -notmatch 'unpatched') { $patchCache = 'patched' } }
      if ($out -match 'unpatched') { $patchCache = 'unpatched' }
    } catch { $patchCache = 'unknown' }
  }
  if ($patchCache -eq 'patched') { Row 'Patch' '已打 patched' 'Green' }
  elseif ($patchCache -eq 'unpatched') { Row 'Patch' '未打 unpatched' 'Yellow' }
  else { Row 'Patch' '检查中…' 'DarkGray' }

  Write-Host ('  ' + ('-' * 44)) -ForegroundColor DarkGray
  Write-Host '  Latest' -ForegroundColor Cyan
  foreach ($item in @(
    @{ name = 'Patch';  file = $patchLog },
    @{ name = 'Plugin'; file = $pluginLog },
    @{ name = 'Bridge'; file = $bridgeLog }
  )) {
    try {
      if (Test-Path $item.file) {
        $last = Get-Content $item.file -Tail 1 -Encoding UTF8 -ErrorAction SilentlyContinue
        if ($last) {
          $text = [string]$last
          if ($text.Length -gt 92) { $text = $text.Substring(0, 92) + '…' }
          Write-Host ('  [' + $item.name + '] ' + $text) -ForegroundColor DarkGray
        }
      }
    } catch {}
  }
  Write-Host ''
  if (-not $Once) {
    Write-Host '  关掉窗口即退出（不影响其他程序）' -ForegroundColor DarkGray
    Start-Sleep -Seconds 2
  }
} while (-not $Once)
