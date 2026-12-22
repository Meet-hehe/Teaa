$ErrorActionPreference = "Continue"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
$logsDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null

$supervisorPidFile = Join-Path $logsDir "sonora-supervisor.pid"
$supervisorStopSignal = Join-Path $logsDir "supervisor-stop.signal"
$botRestartSignal = Join-Path $logsDir "bot-restart.signal"
$supervisorLog = Join-Path $logsDir "supervisor.log"

# Clean previous stop signal if present
Remove-Item $supervisorStopSignal -Force -ErrorAction SilentlyContinue
Set-Content -Path $supervisorPidFile -Value $PID

function Write-SupervisorLog {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $entry = "[$timestamp] [$Level] $Message"
    Write-Host $entry -ForegroundColor $(if ($Level -eq "ERROR") { "Red" } elseif ($Level -eq "WARN") { "Yellow" } else { "Cyan" })
    Add-Content -Path $supervisorLog -Value $entry -ErrorAction SilentlyContinue
}

Write-SupervisorLog "Teaa~ Supervisor started (PID $PID)."

$retryCounts = @{
    Lavalink = 0
    Api = 0
    Dashboard = 0
    Bot = 0
}
$maxRetries = 10

try {
    while ($true) {
        if (Test-Path $supervisorStopSignal) {
            Write-SupervisorLog "Stop signal detected. Exiting supervisor cleanly."
            Remove-Item $supervisorStopSignal -Force -ErrorAction SilentlyContinue
            break
        }

        Start-Sleep -Seconds 10

        if (Test-Path $supervisorStopSignal) {
            Write-SupervisorLog "Stop signal detected during cycle. Exiting supervisor cleanly."
            Remove-Item $supervisorStopSignal -Force -ErrorAction SilentlyContinue
            break
        }

        # 1. Lavalink Health Check
        $llCheck = Test-SonoraLavalinkReady -Root $root
        if (-not $llCheck.Ready) {
            $retryCounts.Lavalink++
            Write-SupervisorLog "Lavalink audio engine offline (Retry $($retryCounts.Lavalink)/$maxRetries)." "WARN"
            if ($retryCounts.Lavalink -le $maxRetries) {
                $llScript = Join-Path $PSScriptRoot "lavalink.ps1"
                $llPidFile = Join-Path $logsDir "sonora-lavalink.pid"
                $llProc = Get-TeaaServiceProcess -PidFilePath $llPidFile -ServiceName "Lavalink"
                if (-not $llProc) {
                    $llProcNew = Start-Process -FilePath "powershell.exe" -ArgumentList "-ExecutionPolicy Bypass -File `"$llScript`"" -WorkingDirectory $root -PassThru -WindowStyle Hidden
                    Set-Content -Path $llPidFile -Value $llProcNew.Id
                }
            } else {
                # Backoff reset after extended offline period
                if ($retryCounts.Lavalink -ge ($maxRetries + 6)) { $retryCounts.Lavalink = 0 }
            }
        } else {
            $retryCounts.Lavalink = 0
        }

        # 2. Fastify API Health Check
        $apiCheck = Test-SonoraApiReady -Root $root
        if (-not $apiCheck.Ready) {
            $retryCounts.Api++
            Write-SupervisorLog "Teaa~ API bridge offline (Retry $($retryCounts.Api)/$maxRetries)." "WARN"
            if ($retryCounts.Api -le $maxRetries) {
                $apiPidFile = Join-Path $logsDir "sonora-api.pid"
                $apiProc = Get-TeaaServiceProcess -PidFilePath $apiPidFile -ServiceName "Teaa API"
                if (-not $apiProc) {
                    $apiEntry = Join-Path $root "apps\api\dist\index.js"
                    $apiStdout = Join-Path $logsDir "api-stdout.log"
                    $apiStderr = Join-Path $logsDir "api-stderr.log"
                    $apiProcNew = Start-Process -FilePath "node" -ArgumentList $apiEntry -WorkingDirectory $root -RedirectStandardOutput $apiStdout -RedirectStandardError $apiStderr -PassThru -WindowStyle Hidden
                    Set-Content -Path $apiPidFile -Value $apiProcNew.Id
                }
            } else {
                if ($retryCounts.Api -ge ($maxRetries + 6)) { $retryCounts.Api = 0 }
            }
        } else {
            $retryCounts.Api = 0
        }

        # 3. Dashboard Health Check
        $dashCheck = Test-SonoraDashboardReady -Root $root
        if (-not $dashCheck.Ready) {
            $retryCounts.Dashboard++
            Write-SupervisorLog "Teaa~ Dashboard offline (Retry $($retryCounts.Dashboard)/$maxRetries)." "WARN"
            if ($retryCounts.Dashboard -le $maxRetries) {
                $dashPidFile = Join-Path $logsDir "sonora-dashboard.pid"
                $dashProc = Get-TeaaServiceProcess -PidFilePath $dashPidFile -ServiceName "Dashboard"
                if (-not $dashProc) {
                    $dashStdout = Join-Path $logsDir "dashboard-stdout.log"
                    $dashStderr = Join-Path $logsDir "dashboard-stderr.log"
                    $appPortRaw = Get-SonoraEnvValue -Root $root -Key "APP_PORT"
                    $appPort = if ($appPortRaw) { [int]$appPortRaw } else { 3002 }
                    $dashProcNew = Start-Process -FilePath "cmd.exe" -ArgumentList "/c pnpm --filter @sonora/dashboard preview --port $appPort --host 127.0.0.1" -WorkingDirectory $root -RedirectStandardOutput $dashStdout -RedirectStandardError $dashStderr -PassThru -WindowStyle Hidden
                    Set-Content -Path $dashPidFile -Value $dashProcNew.Id
                }
            } else {
                if ($retryCounts.Dashboard -ge ($maxRetries + 6)) { $retryCounts.Dashboard = 0 }
            }
        } else {
            $retryCounts.Dashboard = 0
        }

        # 4. Discord Bot Health Check & Restart Signal Detection
        $botPidFile = Join-Path $logsDir "sonora-bot.pid"
        $isExplicitRestart = Test-Path $botRestartSignal

        if ($isExplicitRestart) {
            Write-SupervisorLog "Explicit bot restart signal detected. Relaunching Discord Bot process..." "INFO"
            Remove-Item $botRestartSignal -Force -ErrorAction SilentlyContinue
            $retryCounts.Bot = 0
        }

        $botProc = Get-TeaaServiceProcess -PidFilePath $botPidFile -ServiceName "Discord Bot"
        if ($isExplicitRestart -or -not $botProc -or $botProc.HasExited) {
            if ($botProc -and -not $botProc.HasExited) {
                Stop-SonoraProcessTree -RootPid $botProc.Id
            }
            $retryCounts.Bot++
            Write-SupervisorLog "Relaunching Discord Bot process (Attempt $($retryCounts.Bot)/$maxRetries)..." "INFO"
            if ($retryCounts.Bot -le $maxRetries) {
                $botEntry = Join-Path $root "apps\bot\dist\index.js"
                $botStdout = Join-Path $logsDir "bot-stdout.log"
                $botStderr = Join-Path $logsDir "bot-stderr.log"
                $botProcNew = Start-Process -FilePath "node" -ArgumentList $botEntry -WorkingDirectory $root -RedirectStandardOutput $botStdout -RedirectStandardError $botStderr -PassThru -WindowStyle Hidden
                Set-Content -Path $botPidFile -Value $botProcNew.Id
            } else {
                if ($retryCounts.Bot -ge ($maxRetries + 6)) { $retryCounts.Bot = 0 }
            }
        } else {
            $retryCounts.Bot = 0
        }
    }
}
finally {
    Remove-Item $supervisorPidFile -Force -ErrorAction SilentlyContinue
    Write-SupervisorLog "Teaa~ Supervisor stopped."
}
