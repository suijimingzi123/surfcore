# 2026-12-14 v3：不让脚本杀 DSH（会连自己一起杀）。
# 流程：双击 → 它等你手动关 DSH（最多 10 分钟）→ 打补丁 → 自动重开。
$repo = 'D:\dafeiyu-code\default-workspace\surfcore-main'
$log  = Join-Path $repo 'state\dsh-patch.log'
$node = 'D:\feiyu\resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
$exe  = 'D:\feiyu\DeepSeek Harness.exe'

function Log([string]$m) {
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $m
  try { Add-Content -Path $log -Value $line -Encoding UTF8 } catch {}
  Write-Host $line
}

try { $Host.UI.RawUI.WindowTitle = 'SurfCore Patch' } catch {}
Log '===== 打补丁 v3 开始 ====='

if (Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue) {
  Log '请现在手动关闭 DSH（点窗口右上角 ×）'
  Log '关掉后我会自动打补丁并重开，最多等 10 分钟'
  $deadline = (Get-Date).AddMinutes(10)
  while ((Get-Date) -lt $deadline) {
    if (-not (Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 800
  }
  if (Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue) {
    Log '10 分钟没等到 DSH 关闭，放弃（没有改任何文件）'
    Write-Host '按任意键关闭…'
    $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown')
    exit 1
  }
}
Log 'DSH 已关闭'

# 等文件锁释放
Start-Sleep -Seconds 2

$ok = $false
try {
  $out = & $node (Join-Path $repo 'scripts\patch-dsh-session-guard.mjs') --apply 2>&1 | Out-String
  Log ('补丁输出：' + ($out.Trim() -replace "`r?`n", ' | '))
  $ok = ($out -match 'patched')
} catch {
  Log ('补丁失败：' + $_.Exception.Message)
}

try {
  # 2026-12-19 主人要求：重启的 DSH 不能是子程序（用 Win32_Process.Create 完全脱离本脚本系）；关掉本窗口也不会带走它
  $null = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$exe`"" }
  Log 'DSH 已重新启动（已脱离本脚本进程）'
} catch {
  Log ('重开失败：' + $_.Exception.Message)
}
Log ('===== 结束（' + $(if ($ok) { '补丁成功' } else { '补丁未成功' }) + '）=====')
Write-Host ''
Write-Host '可以关掉这个窗口了。' -ForegroundColor Gray
Start-Sleep -Seconds 8
