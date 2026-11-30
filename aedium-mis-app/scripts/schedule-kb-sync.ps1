# Schedule the OneDrive -> Ask sync (npm run kb-sync) every 15 minutes on this computer while you are signed in.
# Run once in PowerShell from aedium-mis-app:   powershell -ExecutionPolicy Bypass -File scripts\schedule-kb-sync.ps1
# Remove it later:                               Unregister-ScheduledTask -TaskName "Aedium KB OneDrive sync" -Confirm:$false
$app = (Resolve-Path "$PSScriptRoot\..").Path
$log = Join-Path $app "kb-sync.log"
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c cd /d `"$app`" && npm run kb-sync >> `"$log`" 2>&1" -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "Aedium KB OneDrive sync" -Action $action -Trigger $trigger -Settings $settings -Description "Sync the OneDrive PO and Legal folders into the Aedium MIS Ask knowledge base" -Force | Out-Null
Write-Host "Scheduled: every 15 minutes. Log: $log"
