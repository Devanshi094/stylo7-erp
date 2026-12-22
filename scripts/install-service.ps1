# Install (or remove) the Stylo7 IMS Windows service. Shows a Windows admin prompt.
#   .\scripts\install-service.ps1               build + install + start
#   .\scripts\install-service.ps1 -Uninstall    stop and remove
# Afterwards:  Get-Service Stylo7IMS   |   Restart-Service Stylo7IMS (admin)   |   open http://localhost:4000
param([switch]$Uninstall, [switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
Set-Location $app
$node = (Get-Command node.exe -ErrorAction Stop).Source
$log = Join-Path $app 'service-install.log'

if (-not $Uninstall -and -not $SkipBuild) {
  Write-Host 'Building (web UI + server)...'
  npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
}
$verb = if ($Uninstall) { 'uninstall' } else { 'install' }
$inner = "Set-Location '$app'; & '$node' scripts/service.mjs $verb *> '$log'"
Write-Host "Requesting administrator rights to $verb the service..."
$p = Start-Process powershell -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile', '-Command', $inner
Start-Sleep -Seconds 6
if (Test-Path $log) { Get-Content $log }
Get-Service Stylo7IMS -ErrorAction SilentlyContinue | Format-Table Name, Status, StartType -AutoSize
