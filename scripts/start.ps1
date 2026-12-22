$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
Push-Location $root
try {
    Assert-SonoraPrerequisites -RequireJava
    Ensure-SonoraEnvFile -Root $root

    $logsDir = Join-Path $root "logs"
    New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
    $apiPidFile = Join-Path $logsDir "sonora-api.pid"
    $dashPidFile = Join-Path $logsDir "sonora-dashboard.pid"
    $botPidFile = Join-Path $logsDir "sonora-bot.pid"
    $llPidFile = Join-Path $logsDir "sonora-lavalink.pid"
    $supPidFile = Join-Path $logsDir "sonora-supervisor.pid"

    # Read configured ports
    $apiPortRaw = Get-SonoraEnvValue -Root $root -Key "API_PORT"
    $apiPort = if ($apiPortRaw) { [int]$apiPortRaw } else { 3101 }

    $appPortRaw = Get-SonoraEnvValue -Root $root -Key "APP_PORT"
    $appPort = if ($appPortRaw) { [int]$appPortRaw } else { 3002 }

    $llPortRaw = Get-SonoraEnvValue -Root $root -Key "LAVALINK_PORT"
    $llPort = if ($llPortRaw) { [int]$llPortRaw } else { 2333 }

    # Strict protection: Port 3001 is BLOOM. Check Teaa~ ports only.
    Assert-SonoraPortsAvailable -Ports @($apiPort, $appPort)

    # 1. Step 1: Lavalink Audio Engine (Port 2333)
    $llCheck = Test-SonoraLavalinkReady -Root $root
    if (-not $llCheck.Ready) {
        Write-Host "[Teaa~] Starting Lavalink audio engine on port $llPort..." -ForegroundColor Yellow
        $llScript = Join-Path $PSScriptRoot "lavalink.ps1"
        $llProc = Start-Process -FilePath "powershell.exe" `
            -ArgumentList "-ExecutionPolicy Bypass -File `"$llScript`"" `
            -WorkingDirectory $root `
            -PassThru `
            -WindowStyle Hidden
        Set-Content -Path $llPidFile -Value $llProc.Id

        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 500
            $llCheck = Test-SonoraLavalinkReady -Root $root
            if ($llCheck.Ready) { break }
        }
    }
    Write-Host "[Teaa~] $($llCheck.Message)" -ForegroundColor $(if ($llCheck.Ready) { "Green" } else { "Yellow" })

    # Build artifacts check
    $apiEntry = Join-Path $root "apps\api\dist\index.js"
    $botEntry = Join-Path $root "apps\bot\dist\index.js"
    $dashDist = Join-Path $root "apps\dashboard\dist\index.html"
    if (-not (Test-Path $apiEntry) -or -not (Test-Path $botEntry) -or -not (Test-Path $dashDist)) {
        Write-Host "[Teaa~] Build artifacts missing; running pnpm build first..." -ForegroundColor Yellow
        & pnpm build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    # 2. Step 2: Start Fastify API (Port 3101)
    if (Test-Path $apiPidFile) {
        $existingProc = Get-TeaaServiceProcess -PidFilePath $apiPidFile -ServiceName "Teaa API"
        if ($existingProc) {
            Write-Error "Teaa~ API is already running (PID $($existingProc.Id)). Run .\scripts\stop.ps1 first."
        }
        Remove-Item $apiPidFile -Force -ErrorAction SilentlyContinue
    }

    $apiStdout = Join-Path $logsDir "api-stdout.log"
    $apiStderr = Join-Path $logsDir "api-stderr.log"

    $apiProc = Start-Process -FilePath "node" `
        -ArgumentList $apiEntry `
        -WorkingDirectory $root `
        -RedirectStandardOutput $apiStdout `
        -RedirectStandardError $apiStderr `
        -PassThru `
        -WindowStyle Hidden

    Set-Content -Path $apiPidFile -Value $apiProc.Id

    $apiHealthy = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        if ($apiProc.HasExited) {
            Remove-Item $apiPidFile -Force -ErrorAction SilentlyContinue
            Write-Error "Teaa~ API exited early (code $($apiProc.ExitCode)). Check $apiStderr"
        }
        $apiCheck = Test-SonoraApiReady -Root $root
        if ($apiCheck.Ready) {
            $apiHealthy = $true
            break
        }
    }

    if (-not $apiHealthy) {
        Write-Error "Teaa~ API started (PID $($apiProc.Id)) but /api/health did not respond in time. Check $apiStderr"
    }
    Write-Host "[Teaa~] API running (PID $($apiProc.Id)) and healthy at http://127.0.0.1:${apiPort}/api/health" -ForegroundColor Green

    # 3. Step 3: Start Vite React Dashboard (Port 3002)
    if (Test-Path $dashPidFile) {
        $existingDash = Get-TeaaServiceProcess -PidFilePath $dashPidFile -ServiceName "Dashboard"
        if ($existingDash) {
            Stop-SonoraProcessTree -RootPid $existingDash.Id
        }
        Remove-Item $dashPidFile -Force -ErrorAction SilentlyContinue
    }

    $dashStdout = Join-Path $logsDir "dashboard-stdout.log"
    $dashStderr = Join-Path $logsDir "dashboard-stderr.log"

    $dashProc = Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/c pnpm --filter @sonora/dashboard preview --port $appPort --host 127.0.0.1" `
        -WorkingDirectory $root `
        -RedirectStandardOutput $dashStdout `
        -RedirectStandardError $dashStderr `
        -PassThru `
        -WindowStyle Hidden

    Set-Content -Path $dashPidFile -Value $dashProc.Id

    $dashHealthy = $false
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Milliseconds 500
        $dashCheck = Test-SonoraDashboardReady -Root $root
        if ($dashCheck.Ready) {
            $dashHealthy = $true
            break
        }
    }
    Write-Host "[Teaa~] Dashboard running (PID $($dashProc.Id)) at http://127.0.0.1:${appPort}/" -ForegroundColor Green

    # 4. Step 4: Start Discord Bot Gateway
    if (Test-Path $botPidFile) {
        $existingBot = Get-TeaaServiceProcess -PidFilePath $botPidFile -ServiceName "Discord Bot"
        if ($existingBot) {
            Write-Error "Teaa~ Bot is already running (PID $($existingBot.Id)). Run .\scripts\stop.ps1 first."
        }
        Remove-Item $botPidFile -Force -ErrorAction SilentlyContinue
    }

    $discordToken = Get-SonoraEnvValue -Root $root -Key "DISCORD_TOKEN"
    $discordClientId = Get-SonoraEnvValue -Root $root -Key "DISCORD_CLIENT_ID"
    if ($discordToken -and $discordClientId) {
        $botStdout = Join-Path $logsDir "bot-stdout.log"
        $botStderr = Join-Path $logsDir "bot-stderr.log"
        $botProc = Start-Process -FilePath "node" `
            -ArgumentList $botEntry `
            -WorkingDirectory $root `
            -RedirectStandardOutput $botStdout `
            -RedirectStandardError $botStderr `
            -PassThru `
            -WindowStyle Hidden
        Set-Content -Path $botPidFile -Value $botProc.Id
        Start-Sleep -Milliseconds 1200
        if ($botProc.HasExited) {
            Remove-Item $botPidFile -Force -ErrorAction SilentlyContinue
            Write-Warning "Teaa~ Bot exited early (code $($botProc.ExitCode)). Check $botStderr"
        } else {
            Write-Host "[Teaa~] Discord Bot running (PID $($botProc.Id))" -ForegroundColor Green
        }
    } else {
        Write-Host "[Teaa~] Discord credentials not configured in .env; skipping Discord Bot startup." -ForegroundColor Yellow
    }

    # 5. Step 5: Start Process Supervisor
    $supProc = Get-TeaaServiceProcess -PidFilePath $supPidFile -ServiceName "Supervisor"
    if (-not $supProc -or $supProc.HasExited) {
        $supScript = Join-Path $PSScriptRoot "supervisor.ps1"
        $supProcNew = Start-Process -FilePath "powershell.exe" `
            -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$supScript`"" `
            -WorkingDirectory $root `
            -PassThru `
            -WindowStyle Hidden
        Set-Content -Path $supPidFile -Value $supProcNew.Id
        Write-Host "[Teaa~] Background process supervisor running (PID $($supProcNew.Id))." -ForegroundColor Green
    } else {
        Write-Host "[Teaa~] Background process supervisor already active (PID $($supProc.Id))." -ForegroundColor Green
    }

    Write-Host "[Teaa~] Complete service stack started successfully." -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
