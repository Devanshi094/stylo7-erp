# Installs the new version into the running Windows service, safely.
#   1. verified database backup          2. build          3. apply database upgrades (with its own backup)
#   4. restart the service (asks for Windows admin permission once)          5. health check
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
Set-Location $app
function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan }

Step '1/5  Backing up the database'
npm.cmd run backup; if ($LASTEXITCODE -ne 0) { throw 'Backup failed - nothing was changed.' }
npm.cmd run backup:verify; if ($LASTEXITCODE -ne 0) { throw 'Backup could not be verified - nothing was changed.' }

Step '2/5  Building the new version'
npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'Build failed - the running service was not touched.' }

Step '3/5  Checking the original demo data is untouched'
npm.cmd run dataset:verify; if ($LASTEXITCODE -ne 0) { throw 'The original dataset differs from the pristine copy.' }

Step '4/5  Upgrading the database (a backup is taken first)'
npm.cmd run migrate; if ($LASTEXITCODE -ne 0) { throw 'Database upgrade failed. It was rolled back; the old version keeps running.' }

Step '5/5  Restarting the service (click YES on the Windows prompt)'
$log = Join-Path $app 'deploy-restart.log'
$inner = "try { Restart-Service -Name 'Stylo7IMS' -Force -ErrorAction Stop; 'restarted' } catch { try { Stop-Service 'Stylo7IMS' -Force; Start-Service 'Stylo7IMS'; 'restarted' } catch { `$_.Exception.Message } } *> '$log'"
Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-Command', $inner
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 2
  try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:4000/api/health' -TimeoutSec 3; if ($h.ok) { $ok = $true; break } } catch {}
}
if (Test-Path $log) { Get-Content $log }
Get-Service Stylo7IMS -ErrorAction SilentlyContinue | Format-Table Name, Status -AutoSize
if ($ok) { Write-Host 'DONE - the new version is running at http://localhost:4000' -ForegroundColor Green }
else { Write-Host 'The service did not answer. Open Services, start "Stylo7 IMS" manually, or tell your developer. Your data is safe (backup taken in step 1).' -ForegroundColor Red }
