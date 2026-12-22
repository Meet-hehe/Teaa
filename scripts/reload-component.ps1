[CmdletBinding()]
param(
    [ValidateSet("Lavalink", "Bot", "Api", "Dashboard", "All")]
    [string]$Target = "Lavalink"
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
$logsDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null

Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "        Teaa~ Targeted Component Reload Tool           " -ForegroundColor Cyan
Write-Host "======================================================" -ForegroundColor Cyan

function Reload-TeaaLavalink {
    Write-Host "[Teaa~] Target: Lavalink Audio Engine (Port 2333)" -ForegroundColor Yellow
    $llPidFile = Join-Path $logsDir "sonora-lavalink.pid"

    # 1. Stop existing verified Teaa Lavalink process
    if (Test-Path $llPidFile) {
        $llProc = Get-TeaaServiceProcess -PidFilePath $llPidFile -ServiceName "Lavalink"
        if ($llProc) {
            Write-Host "[Teaa~] Stopping existing Lavalink process (PID $($llProc.Id))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $llProc.Id
        }
        Remove-Item $llPidFile -Force -ErrorAction SilentlyContinue
    }

    # Also check Java processes owned by Teaa in infrastructure/lavalink
    $javaProcs = @(Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue)
    foreach ($jp in $javaProcs) {
        if ($jp.CommandLine -like "*SONORA\infrastructure\lavalink\Lavalink.jar*") {
            Write-Host "[Teaa~] Stopping active Lavalink JVM (PID $($jp.ProcessId))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $jp.ProcessId
        }
    }

    # 2. Wait for port 2333 to clear
    Write-Host "[Teaa~] Waiting for port 2333 listener to clear..." -ForegroundColor Gray
    for ($i = 0; $i -lt 15; $i++) {
        $listeners = @(Get-SonoraPortListeners -Port 2333)
        if (@($listeners).Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }

    # 3. Start Lavalink with new JVM flags (-Xms512m -Xmx1024m -XX:+UseG1GC ...)
    Write-Host "[Teaa~] Launching Lavalink v4 with G1GC 20ms pause tuning & 1GB heap allocation..." -ForegroundColor Yellow
    $llScript = Join-Path $PSScriptRoot "lavalink.ps1"
    $llProcNew = Start-Process -FilePath "powershell.exe" `
        -ArgumentList "-ExecutionPolicy Bypass -File `"$llScript`"" `
        -WorkingDirectory $root `
        -PassThru `
        -WindowStyle Hidden

    Set-Content -Path $llPidFile -Value $llProcNew.Id

    # 4. Verify /v4/info health endpoint
    $llHealthy = $false
    for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 600
        $llCheck = Test-SonoraLavalinkReady -Root $root
        if ($llCheck.Ready) {
            $llHealthy = $true
            break
        }
    }

    if ($llHealthy) {
        Write-Host "[Teaa~] Lavalink reloaded successfully and healthy on port 2333." -ForegroundColor Green
        Write-Host "[Teaa~] Discord Bot Gateway will auto-reconnect WebSocket within 5 seconds." -ForegroundColor Green
    } else {
        Write-Error "Lavalink process launched (PID $($llProcNew.Id)) but http://127.0.0.1:2333/v4/info did not respond in time. Check $logsDir\supervisor.log"
    }
}

function Reload-TeaaBot {
    Write-Host "[Teaa~] Target: Discord Bot Gateway" -ForegroundColor Yellow
    $botPidFile = Join-Path $logsDir "sonora-bot.pid"
    $botRestartSignal = Join-Path $logsDir "bot-restart.signal"

    Set-Content -Path $botRestartSignal -Value (Get-Date).ToString("o") -ErrorAction SilentlyContinue

    if (Test-Path $botPidFile) {
        $botProc = Get-TeaaServiceProcess -PidFilePath $botPidFile -ServiceName "Discord Bot"
        if ($botProc) {
            Write-Host "[Teaa~] Terminating active Discord Bot process (PID $($botProc.Id))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $botProc.Id
        }
        Remove-Item $botPidFile -Force -ErrorAction SilentlyContinue
    }

    Write-Host "[Teaa~] Supervisor will automatically relaunch Discord Bot process within 5 seconds..." -ForegroundColor Green
}

function Reload-TeaaApi {
    Write-Host "[Teaa~] Target: Fastify API Bridge (Port 3101)" -ForegroundColor Yellow
    $apiPidFile = Join-Path $logsDir "sonora-api.pid"
    $apiEntry = Join-Path $root "apps\api\dist\index.js"
    $apiStdout = Join-Path $logsDir "api-stdout.log"
    $apiStderr = Join-Path $logsDir "api-stderr.log"

    if (Test-Path $apiPidFile) {
        $apiProc = Get-TeaaServiceProcess -PidFilePath $apiPidFile -ServiceName "Teaa API"
        if ($apiProc) {
            Write-Host "[Teaa~] Stopping existing API process (PID $($apiProc.Id))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $apiProc.Id
        }
        Remove-Item $apiPidFile -Force -ErrorAction SilentlyContinue
    }

    Write-Host "[Teaa~] Waiting for port 3101 listener to clear..." -ForegroundColor Gray
    for ($i = 0; $i -lt 15; $i++) {
        $listeners = @(Get-SonoraPortListeners -Port 3101)
        if (@($listeners).Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }

    Write-Host "[Teaa~] Launching Fastify API process..." -ForegroundColor Yellow
    $apiProcNew = Start-Process -FilePath "node" `
        -ArgumentList $apiEntry `
        -WorkingDirectory $root `
        -RedirectStandardOutput $apiStdout `
        -RedirectStandardError $apiStderr `
        -PassThru `
        -WindowStyle Hidden

    Set-Content -Path $apiPidFile -Value $apiProcNew.Id

    $apiHealthy = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        $apiCheck = Test-SonoraApiReady -Root $root
        if ($apiCheck.Ready) {
            $apiHealthy = $true
            break
        }
    }

    if ($apiHealthy) {
        Write-Host "[Teaa~] API reloaded successfully (PID $($apiProcNew.Id)) and healthy at http://127.0.0.1:3101/api/health" -ForegroundColor Green
    } else {
        Write-Error "API started (PID $($apiProcNew.Id)) but /api/health did not respond in time. Check $apiStderr"
    }
}

function Reload-TeaaDashboard {
    Write-Host "[Teaa~] Target: React Dashboard (Port 3002)" -ForegroundColor Yellow
    $dashPidFile = Join-Path $logsDir "sonora-dashboard.pid"
    $appPortRaw = Get-SonoraEnvValue -Root $root -Key "APP_PORT"
    $appPort = if ($appPortRaw) { [int]$appPortRaw } else { 3002 }
    $dashStdout = Join-Path $logsDir "dashboard-stdout.log"
    $dashStderr = Join-Path $logsDir "dashboard-stderr.log"

    # 1. Stop existing verified Teaa Dashboard process
    if (Test-Path $dashPidFile) {
        $dashProc = Get-TeaaServiceProcess -PidFilePath $dashPidFile -ServiceName "Dashboard"
        if ($dashProc) {
            Write-Host "[Teaa~] Stopping existing Dashboard process tree (PID $($dashProc.Id))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $dashProc.Id
        }
        Remove-Item $dashPidFile -Force -ErrorAction SilentlyContinue
    }

    # Also check Node/Vite processes on port 3002 owned by Teaa in apps/dashboard
    $listeners = @(Get-SonoraPortListeners -Port $appPort)
    foreach ($l in $listeners) {
        if ($l.Pid -gt 0 -and $l.IsTeaaOwned) {
            Write-Host "[Teaa~] Stopping active Dashboard process (PID $($l.Pid))..." -ForegroundColor Cyan
            Stop-SonoraProcessTree -RootPid $l.Pid
        }
    }

    # 2. Wait for port 3002 listener to clear
    Write-Host "[Teaa~] Waiting for port $appPort listener to clear..." -ForegroundColor Gray
    for ($i = 0; $i -lt 15; $i++) {
        $checkListeners = @(Get-SonoraPortListeners -Port $appPort)
        if (@($checkListeners).Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }

    # 3. Launch Vite preview server with fresh dist files
    Write-Host "[Teaa~] Launching Teaa~ Dashboard preview server on port $appPort..." -ForegroundColor Yellow
    $dashProcNew = Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/c pnpm --filter @sonora/dashboard preview --port $appPort --host 127.0.0.1" `
        -WorkingDirectory $root `
        -RedirectStandardOutput $dashStdout `
        -RedirectStandardError $dashStderr `
        -PassThru `
        -WindowStyle Hidden

    Set-Content -Path $dashPidFile -Value $dashProcNew.Id

    # 4. Verify HTTP 200 and index-HDLQVT5E.js bundle response
    $dashHealthy = $false
    $latestHtml = ""
    for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 600
        try {
            $webRes = Invoke-WebRequest -Uri "http://127.0.0.1:${appPort}/" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($webRes.StatusCode -eq 200) {
                $latestHtml = $webRes.Content
                $dashHealthy = $true
                break
            }
        } catch {
            # Waiting for server socket
        }
    }

    if ($dashHealthy) {
        Write-Host "[Teaa~] Dashboard reloaded successfully (PID $($dashProcNew.Id)) at http://127.0.0.1:${appPort}/" -ForegroundColor Green
        $distHtmlFile = Join-Path $root "apps\dashboard\dist\index.html"
        $expectedJs = ""
        if (Test-Path $distHtmlFile) {
            $distContent = Get-Content $distHtmlFile -Raw
            if ($distContent -match 'index-[a-zA-Z0-9_-]+\.js') {
                $expectedJs = $Matches[0]
            }
        }
        if ($expectedJs -and $latestHtml -match [regex]::Escape($expectedJs)) {
            Write-Host "[Teaa~] Verified: Live dashboard is serving the latest production bundle ($expectedJs)." -ForegroundColor Green
        } else {
            Write-Host "[Teaa~] Note: Dashboard is ready on port $appPort." -ForegroundColor Green
        }
    } else {
        Write-Error "Dashboard process launched (PID $($dashProcNew.Id)) but http://127.0.0.1:${appPort}/ did not respond in time. Check $dashStderr"
    }
}

switch ($Target) {
    "Lavalink"  { Reload-TeaaLavalink }
    "Bot"       { Reload-TeaaBot }
    "Api"       { Reload-TeaaApi }
    "Dashboard" { Reload-TeaaDashboard }
    "All"       {
        Reload-TeaaLavalink
        Reload-TeaaApi
        Reload-TeaaDashboard
        Reload-TeaaBot
    }
}

Write-Host "======================================================" -ForegroundColor Cyan
exit 0
