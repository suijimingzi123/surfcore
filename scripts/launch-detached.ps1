param([Parameter(Mandatory = $true)][string]$Target)
# 直接让 Windows 用快捷方式启动（走 Explorer shell），不要再套 cmd start
try {
  Start-Process -FilePath $Target -ErrorAction Stop
  Write-Output "OK launched"
} catch {
  Write-Output ("ERR " + $_.Exception.Message)
  exit 1
}
