$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

param(
    [switch]$AtStartup,
    [switch]$Force
)

$root = Get-SonoraRoot
$taskName = "TeaaEcosystemStartup"
$startScript = Join-Path $PSScriptRoot "start.ps1"

Write-Host "[Teaa~] Configuring Windows Scheduled Task '$taskName'..." -ForegroundColor Cyan

# Check if task already exists
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "[Teaa~] Unregistered existing scheduled task '$taskName'." -ForegroundColor Yellow
}

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`"" `
    -WorkingDirectory $root

if ($AtStartup) {
    # Boot-level startup (runs at system boot before user logon)
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    $modeText = "System Boot (NT AUTHORITY\SYSTEM before user logon)"
} else {
    # User logon startup (runs when user logs into Windows)
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
    $modeText = "User Logon ($env:USERNAME)"
}

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 0) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description "Automated startup task for Teaa~ Discord Bot, API (3101), Dashboard (3002), and Lavalink (2333) [$modeText]." `
    | Out-Null

Write-Host "[Teaa~] Successfully registered Windows Scheduled Task '$taskName' [$modeText]." -ForegroundColor Green
Write-Host "[Teaa~] Task configured cleanly without storing passwords or hardcoded credentials." -ForegroundColor Green
exit 0
