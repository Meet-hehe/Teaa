$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$taskName = "TeaaEcosystemStartup"
Write-Host "[Teaa~] Removing Windows Scheduled Task '$taskName'..." -ForegroundColor Cyan

$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "[Teaa~] Successfully unregistered Task '$taskName'." -ForegroundColor Green
} else {
    Write-Host "[Teaa~] Task '$taskName' is not registered." -ForegroundColor Yellow
}
exit 0
