# 只读统计 DSH 桌面端 Cookies 里 dsh-auth 的估算占用（不读取/不打印任何 cookie 值）
# 用法：DSH 完全退出后双击 dsh-cookie-count.bat，或右键“使用 PowerShell 运行”。
$ErrorActionPreference = 'Stop'
$path = Join-Path $env:APPDATA '@deepseek-ai\dsh-desktop\Network\Cookies'
$perCookie = 229
$limit = 16384

if (-not (Test-Path -LiteralPath $path)) {
  Write-Host "没找到 Cookies 文件：$path"
  exit 1
}

try {
  $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
  $fs = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
  try {
    $ms = New-Object IO.MemoryStream
    $fs.CopyTo($ms)
    $bytes = $ms.ToArray()
  } finally { $fs.Dispose() }
} catch {
  Write-Host '打不开 Cookies：DSH 还开着，先完全退出（含托盘/后台进程）再跑。'
  exit 2
}

$text = [Text.Encoding]::ASCII.GetString($bytes)
$count = 0
$i = 0
while (($i = $text.IndexOf('dsh-auth', $i, [StringComparison]::Ordinal)) -ge 0) {
  $count++
  $i += 8
}

$used = $count * $perCookie
$remain = $limit - $used
if ($used -ge $limit) { $verdict = '已超（431 白屏风险）' }
elseif ($used -ge [int]($limit * 0.7)) { $verdict = '接近（建议清理）' }
else { $verdict = '安全' }

Write-Host ("Cookies 文件：{0}" -f $path)
Write-Host ("dsh-auth 条数：{0}" -f $count)
Write-Host ("估算占用：{0} 字节（{1} 字节/条）" -f $used, $perCookie)
Write-Host ("剩余余量：{0} 字节（请求头上限 {1}）" -f $remain, $limit)
Write-Host ("结论：{0}" -f $verdict)
