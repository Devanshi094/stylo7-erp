# Creates a Windows scheduled task that backs up the Stylo7 IMS database every day.
# Run once, from PowerShell:   .\scripts\schedule-backup.ps1            (default 02:00)
#                              .\scripts\schedule-backup.ps1 -At 23:30
# Remove later with:           Unregister-ScheduledTask -TaskName 'Stylo7-IMS-Backup' -Confirm:$false
param([string]$At = '02:00', [string]$TaskName = 'Stylo7-IMS-Backup')
$app = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$action = New-ScheduledTaskAction -Execute $npm -Argument 'run backup' -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Daily pg_dump backup of the Stylo7 IMS database (keeps the newest 14).' -Force | Out-Null
Write-Host "Scheduled '$TaskName' daily at $At. Backups go to $app\backups (change with BACKUP_DIR in .env)."
Write-Host 'Test it now with:  npm run backup   then   npm run backup:verify'
