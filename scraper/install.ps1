# One-time setup: registers a hidden task that updates the site at every login and every evening, then runs it once.
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Install Node.js LTS from https://nodejs.org first, then run this again.' -ForegroundColor Red; Read-Host 'Enter to close'; exit 1 }
$script = Join-Path $PSScriptRoot 'update.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`"" -WorkingDirectory $PSScriptRoot
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME; $logon.Delay = 'PT2M'   # give Wi-Fi a moment
$daily = New-ScheduledTaskTrigger -Daily -At '9:00PM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'EHS Stats Update' -Action $action -Trigger $logon, $daily -Settings $settings -Description 'Hudl -> Firebase for the EHS stats site' -Force | Out-Null
Write-Host 'Task "EHS Stats Update" installed (runs at login + 9 PM, hidden). Running it once now...' -ForegroundColor Green
& powershell -NoProfile -ExecutionPolicy Bypass -File $script
Get-Content (Join-Path $PSScriptRoot 'update.log') -Tail 6
Read-Host 'Done. Enter to close'
