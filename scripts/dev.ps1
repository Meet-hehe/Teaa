param(
    [int]$ApiPort = 0,
    [int]$AppPort = 0,
    [switch]$SkipBuild,
    [switch]$NoBot,
    [switch]$BypassViteLock
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
$spawnedPids = New-Object System.Collections.Generic.List[int]

Push-Location $root
try {
    Assert-SonoraPrerequisites
    Ensure-SonoraEnvFile -Root $root

    $apiHost = Get-SonoraEnvValue -Root $root -Key "API_HOST"
    if (-not $apiHost) { $apiHost = "127.0.0.1" }

    if ($ApiPort -le 0) {
        $apiPortRaw = if ($env:API_PORT) { $env:API_PORT } else { Get-SonoraEnvValue -Root $root -Key "API_PORT" }
        $ApiPort = if ($apiPortRaw) { [int]$apiPortRaw } else { 3001 }
    }
    if ($AppPort -le 0) {
        $appPortRaw = if ($env:APP_PORT) { $env:APP_PORT } else { Get-SonoraEnvValue -Root $root -Key "APP_PORT" }
        $AppPort = if ($appPortRaw) { [int]$appPortRaw } else { 3000 }
    }

    $env:API_HOST = $apiHost
    $env:API_PORT = "$ApiPort"
    $env:APP_PORT = "$AppPort"

    # Prevent duplicate Vite / API processes before launching anything
    Assert-SonoraPortsAvailable -Ports @($ApiPort, $AppPort)

    $llCheck = Test-SonoraLavalinkReady -Root $root
    if ($llCheck.Ready) {
        Write-Host "[SONORA] $($llCheck.Message)" -ForegroundColor Green
    } elseif ($llCheck.Status -eq "auth_error") {
        Write-Warning "[SONORA] $($llCheck.Message)"
    } else {
        Write-Host "[SONORA] $($llCheck.Message)" -ForegroundColor Yellow
    }

    if (-not $SkipBuild) {
        Write-Host "[SONORA] Building workspace packages..." -ForegroundColor Cyan
        & pnpm build:packages
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    $tsxCli = Join-Path $root "node_modules\tsx\dist\cli.mjs"
    $viteCli = Join-Path $root "apps\dashboard\node_modules\vite\bin\vite.js"
    if (-not (Test-Path $tsxCli)) {
        Write-Error "Missing tsx CLI at $tsxCli. Run .\scripts\setup.ps1 first."
    }
    if (-not (Test-Path $viteCli)) {
        Write-Error "Missing Vite CLI at $viteCli. Run .\scripts\setup.ps1 first."
    }

    # 1. Start API and wait for /api/health before starting Dashboard & Bot
    Write-Host "[SONORA] Starting API on http://${apiHost}:${ApiPort}..." -ForegroundColor Cyan
    $apiProc = Start-Process -FilePath "node" `
        -ArgumentList @($tsxCli, "watch", "src/index.ts") `
        -WorkingDirectory (Join-Path $root "apps\api") `
        -NoNewWindow `
        -PassThru
    $spawnedPids.Add([int]$apiProc.Id)

    $apiReady = $false
    $healthUri = "http://${apiHost}:${ApiPort}/api/health"
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        if ($apiProc.HasExited) {
            Write-Error "SONORA API exited early with code $($apiProc.ExitCode)."
        }
        try {
            $health = Invoke-RestMethod -Uri $healthUri -TimeoutSec 2
            if ($health -and $health.PSObject.Properties["status"] -and $health.status -eq "healthy") {
                $apiReady = $true
                break
            }
        } catch {
            # Waiting for API to bind
        }
    }
    if (-not $apiReady) {
        Write-Error "Timed out waiting for SONORA API health at $healthUri."
    }

    # 2. Start Dashboard strictly on APP_PORT
    Write-Host "[SONORA] Starting Dashboard on http://localhost:${AppPort}..." -ForegroundColor Cyan
    $viteArgs = @($viteCli, "--port", "$AppPort", "--strictPort")
    if ($BypassViteLock) {
        $viteArgs += "--bypass-lock"
    }
    $dashProc = Start-Process -FilePath "node" `
        -ArgumentList $viteArgs `
        -WorkingDirectory (Join-Path $root "apps\dashboard") `
        -NoNewWindow `
        -PassThru
    $spawnedPids.Add([int]$dashProc.Id)

    $dashReady = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        if ($dashProc.HasExited) {
            Write-Error "SONORA Dashboard exited early with code $($dashProc.ExitCode)."
        }
        $dashListeners = @(Get-SonoraPortListeners -Port $AppPort)
        if ($dashListeners.Count -gt 0) {
            $dashReady = $true
            break
        }
    }
    if (-not $dashReady) {
        Write-Warning "Dashboard port $AppPort is still warming up."
    }

    # 3. Start Discord Bot after API is healthy (if configured and not disabled)
    $discordToken = Get-SonoraEnvValue -Root $root -Key "DISCORD_TOKEN"
    $discordClientId = Get-SonoraEnvValue -Root $root -Key "DISCORD_CLIENT_ID"
    $botProc = $null
    if (-not $NoBot -and $discordToken -and $discordClientId) {
        Write-Host "[SONORA] Starting Discord Bot..." -ForegroundColor Cyan
        $botProc = Start-Process -FilePath "node" `
            -ArgumentList @($tsxCli, "watch", "src/index.ts") `
            -WorkingDirectory (Join-Path $root "apps\bot") `
            -NoNewWindow `
            -PassThru
        $spawnedPids.Add([int]$botProc.Id)
    } elseif ($NoBot) {
        Write-Host "[SONORA] Discord Bot skipped (-NoBot)." -ForegroundColor Yellow
    } else {
        Write-Host "[SONORA] Discord credentials not set in .env; Discord Bot skipped." -ForegroundColor Yellow
    }

    Write-Host ""
    Write-Host "=== SONORA Development Services ===" -ForegroundColor Magenta
    Write-Host "  Dashboard : http://localhost:${AppPort}" -ForegroundColor Green
    Write-Host "  API       : http://${apiHost}:${ApiPort}/api/health" -ForegroundColor Green
    Write-Host "  Lavalink  : $($llCheck.Message)" -ForegroundColor $(if ($llCheck.Ready) { "Green" } else { "Yellow" })
    Write-Host "  Bot       : $(if ($botProc) { "Running (PID $($botProc.Id))" } else { "Skipped / Not configured" })" -ForegroundColor Cyan
    Write-Host "Press Ctrl+C to stop SONORA cleanly." -ForegroundColor DarkGray
    Write-Host ""

    while ($true) {
        Start-Sleep -Seconds 1
        if ($apiProc.HasExited) {
            Write-Error "SONORA API stopped unexpectedly (exit code $($apiProc.ExitCode))."
        }
        if ($dashProc.HasExited) {
            Write-Error "SONORA Dashboard stopped unexpectedly (exit code $($dashProc.ExitCode))."
        }
        if ($botProc -and $botProc.HasExited) {
            Write-Error "SONORA Bot stopped unexpectedly (exit code $($botProc.ExitCode))."
        }
    }
}
finally {
    if ($spawnedPids.Count -gt 0) {
        Write-Host "`n[SONORA] Cleaning up spawned dev processes..." -ForegroundColor Yellow
        for ($i = $spawnedPids.Count - 1; $i -ge 0; $i--) {
            Stop-SonoraProcessTree -RootPid $spawnedPids[$i]
        }
    }
    Pop-Location
}
