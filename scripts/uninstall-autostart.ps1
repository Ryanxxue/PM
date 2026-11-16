$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Startup = [Environment]::GetFolderPath('Startup')
$Launcher = Join-Path $Startup 'PM-Panel.vbs'
$LockPath = Join-Path $Root 'data\supervisor.lock'
$ServerPidPath = Join-Path $Root 'data\server.pid'

if (Test-Path -LiteralPath $Launcher) {
  Remove-Item -LiteralPath $Launcher -Force
  Write-Host "已移除开机自启: $Launcher"
} else {
  Write-Host "开机自启未安装。"
}

if (Test-Path -LiteralPath $LockPath) {
  $supervisorPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $LockPath -Raw).Trim(), [ref]$supervisorPid)
  if ($supervisorPid -gt 0 -and (Get-Process -Id $supervisorPid -ErrorAction SilentlyContinue)) {
    Stop-Process -Id $supervisorPid -Force
    Write-Host "已停止守护进程 PID=$supervisorPid"
  }
  Remove-Item -LiteralPath $LockPath -Force -ErrorAction SilentlyContinue
}

if (Test-Path -LiteralPath $ServerPidPath) {
  $serverPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $ServerPidPath -Raw).Trim(), [ref]$serverPid)
  if ($serverPid -gt 0 -and (Get-Process -Id $serverPid -ErrorAction SilentlyContinue)) {
    Stop-Process -Id $serverPid -Force
    Write-Host "已停止服务进程 PID=$serverPid"
  }
  Remove-Item -LiteralPath $ServerPidPath -Force -ErrorAction SilentlyContinue
}

Write-Host "自动启动和守护进程已卸载。"
