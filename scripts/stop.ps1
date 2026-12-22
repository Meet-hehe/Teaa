$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
$logsDir = Join-Path $root "logs"

# 1. First signal supervisor to stop cleanly
$supervisorStopSignal = Join-Path $logsDir "supervisor-stop.signal"
Set-Content -Path $supervisorStopSignal -Value "stop" -ErrorAction SilentlyContinue

$supervisorPidFile = Join-Path $logsDir "sonora-supervisor.pid"
if (Test-Path $supervisorPidFile) {
    $supProc = Get-TeaaServiceProcess -PidFilePath $supervisorPidFile -ServiceName "Supervisor"
    if ($supProc) {
        Write-Host "[Teaa~] Stopping process supervisor (PID $($supProc.Id))..." -ForegroundColor Cyan
        Stop-SonoraProcessTree -RootPid $supProc.Id
    }
    Remove-Item $supervisorPidFile -Force -ErrorAction SilentlyContinue
}

# 2. Stop services in reverse dependency order
$pidFiles = @(
    @{ Name = "Discord Bot"; Path = Join-Path $logsDir "sonora-bot.pid" },
    @{ Name = "Teaa~ Dashboard"; Path = Join-Path $logsDir "sonora-dashboard.pid" },
    @{ Name = "Teaa~ API Bridge"; Path = Join-Path $logsDir "sonora-api.pid" },
    @{ Name = "Lavalink Audio Engine"; Path = Join-Path $logsDir "sonora-lavalink.pid" }
)

foreach ($entry in $pidFiles) {
    if (-not (Test-Path $entry.Path)) { continue }

    $proc = Get-TeaaServiceProcess -PidFilePath $entry.Path -ServiceName $entry.Name
    if ($proc) {
        Write-Host "[Teaa~] Stopping $($entry.Name) (PID $($proc.Id))..." -ForegroundColor Cyan
        Stop-SonoraProcessTree -RootPid $proc.Id
        Write-Host "[Teaa~] $($entry.Name) stopped cleanly." -ForegroundColor Green
    } else {
        Write-Host "[Teaa~] $($entry.Name) was already stopped." -ForegroundColor Yellow
    }
    Remove-Item $entry.Path -Force -ErrorAction SilentlyContinue
}

# Ensure ports 3101 and 3002 listeners owned by Teaa~ are freed (NEVER touch port 3001 or BLOOM)
foreach ($port in @(3101, 3002)) {
    $listeners = @(Get-SonoraPortListeners -Port $port)
    foreach ($l in $listeners) {
        if ($l.Pid -gt 0 -and $l.IsTeaaOwned) {
            Write-Host "[Teaa~] Cleaning up listener on port $($l.Port) (PID $($l.Pid))..." -ForegroundColor Yellow
            Stop-Process -Id $l.Pid -Force -ErrorAction SilentlyContinue
        }
    }
}

Remove-Item $supervisorStopSignal -Force -ErrorAction SilentlyContinue
Write-Host "[Teaa~] All Teaa~ services stopped." -ForegroundColor Green
exit 0
