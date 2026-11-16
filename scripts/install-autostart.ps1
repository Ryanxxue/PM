$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Node = (Get-Command node -ErrorAction Stop).Source
$Supervisor = Join-Path $Root 'scripts\supervisor.mjs'
$Startup = [Environment]::GetFolderPath('Startup')
$Launcher = Join-Path $Startup 'PM-Panel.vbs'

if (-not (Test-Path -LiteralPath $Supervisor)) {
  throw "找不到守护进程脚本: $Supervisor"
}

$Command = '"' + $Node + '" "' + $Supervisor + '"'
$VbsCommand = $Command.Replace('"', '""')
$Vbs = @"
Set shell = CreateObject("WScript.Shell")
shell.Run "$VbsCommand", 0, False
"@

Set-Content -LiteralPath $Launcher -Value $Vbs -Encoding Unicode
Start-Process -FilePath $Node -ArgumentList @($Supervisor) -WorkingDirectory $Root -WindowStyle Hidden

Write-Host "已安装开机自启: $Launcher"
Write-Host "守护进程: $Supervisor"
Write-Host "访问地址: http://127.0.0.1:8080/p/a/index.html"
Write-Host "服务异常退出后会自动重启。"
