# do-restart.ps1 —— 延迟重启 DSH 桌面端（脱离调用者进程，关掉自己也能跑完）
#
# 为什么需要它：重启命令本身跑在 DSH 里，杀 DSH 会连带杀掉调用者。
# 所以必须用 WMI Create 起一个**完全脱离进程树**的 powershell，让它自己等待、自己杀、自己拉。
#
# 用法（在 DSH 里调用时）：
#   Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
#     CommandLine = 'powershell ... -File "<repo>\scripts\do-restart.ps1" -DelaySeconds 60'
#   }
param(
  [int]$DelaySeconds = 60,
  [string]$Exe = '',
  [string]$Log = (Join-Path $PSScriptRoot '..\state\restart.log')
)

if (-not $Exe) { $lp = Join-Path (Split-Path -Parent $PSScriptRoot) 'local-paths.json'; if (Test-Path $lp) { $Exe = (Get-Content $lp -Raw -Encoding UTF8 | ConvertFrom-Json).dsh_exe } elseif ($env:SURFCORE_DSH_EXE) { $Exe = $env:SURFCORE_DSH_EXE } else { $Exe = 'DeepSeek Harness.exe' } }

function Write-Log([string]$msg) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg"
  try { Add-Content -Path $Log -Value $line -Encoding UTF8 } catch {}
}

Write-Log "调度：${DelaySeconds}s 后重启 DSH"
Start-Sleep -Seconds $DelaySeconds

$procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
Write-Log "结束 $($procs.Count) 个 DSH 进程：$($procs.Id -join ',')"
foreach ($p in $procs) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {} }

Start-Sleep -Seconds 6

try {
  $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$Exe`"" }
  Write-Log "拉起：returnValue=$($r.ReturnValue) pid=$($r.ProcessId)"
} catch {
  Write-Log "拉起失败：$($_.Exception.Message)"
}

Start-Sleep -Seconds 8
$after = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
Write-Log "重启后进程数：$($after.Count)（$($after.Id -join ',')）"
