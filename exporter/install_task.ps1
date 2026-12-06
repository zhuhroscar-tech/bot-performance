# Registers the "BotPerformanceExport" scheduled task: runs exporter\export.py every 30 minutes,
# whether or not you are signed in (S4U, no password stored), and keeps going after reboots.
# Usage:  powershell -ExecutionPolicy Bypass -File exporter\install_task.ps1
# Remove: Unregister-ScheduledTask -TaskName BotPerformanceExport -Confirm:$false
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Python = "C:\polymarket\.venv\Scripts\pythonw.exe"
$Task = "BotPerformanceExport"

$action = New-ScheduledTaskAction -Execute $Python -Argument "`"$Root\exporter\export.py`"" -WorkingDirectory $Root
$start = (Get-Date).AddMinutes(2)
$trigger = New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval (New-TimeSpan -Minutes 30)
$boot = New-ScheduledTaskTrigger -AtStartup
$boot.Delay = "PT3M"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 5)
$desc = "Read-only export of the trading bots' unit values to the bot-performance GitHub Pages site."

try {
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
    Register-ScheduledTask -TaskName $Task -Action $action -Trigger @($trigger, $boot) -Principal $principal `
        -Settings $settings -Description $desc -Force | Out-Null
    Write-Output "Registered $Task (runs whether or not you are signed in)."
} catch {
    # S4U needs an elevated prompt on some machines; fall back to running while you are signed in.
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    $logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    Register-ScheduledTask -TaskName $Task -Action $action -Trigger @($trigger, $logon) -Principal $principal `
        -Settings $settings -Description $desc -Force | Out-Null
    Write-Output "Registered $Task (runs while you are signed in; S4U needs admin: $($_.Exception.Message))."
}
Get-ScheduledTask -TaskName $Task | Get-ScheduledTaskInfo | Select-Object TaskName, NextRunTime, LastRunTime, LastTaskResult
