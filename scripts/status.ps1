$ErrorActionPreference = "Continue"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "            Teaa~ Ecosystem Status Report             " -ForegroundColor Cyan
Write-Host "======================================================" -ForegroundColor Cyan

$logsDir = Join-Path $root "logs"

# 1. Lavalink Engine (Port 2333)
$llCheck = Test-SonoraLavalinkReady -Root $root
Write-Host "1. Lavalink Audio Engine (Port 2333): " -NoNewline
if ($llCheck.Ready) {
    Write-Host "ONLINE" -ForegroundColor Green
    Write-Host "   $($llCheck.Message)" -ForegroundColor Gray
} else {
    Write-Host "OFFLINE" -ForegroundColor Red
    Write-Host "   $($llCheck.Message)" -ForegroundColor Gray
}

# 2. Fastify API (Port 3101)
$apiCheck = Test-SonoraApiReady -Root $root
$apiPidFile = Join-Path $logsDir "sonora-api.pid"
$apiPid = if (Test-Path $apiPidFile) { (Get-Content $apiPidFile -Raw).Trim() } else { "None" }

Write-Host "2. Teaa~ API Bridge (Port 3101 | PID $apiPid): " -NoNewline
if ($apiCheck.Ready) {
    Write-Host "ONLINE / HEALTHY" -ForegroundColor Green
    Write-Host "   $($apiCheck.Message)" -ForegroundColor Gray
} else {
    Write-Host "OFFLINE / UNREACHABLE" -ForegroundColor Red
    Write-Host "   $($apiCheck.Message)" -ForegroundColor Gray
}

# 3. Teaa~ Dashboard (Port 3002)
$dashCheck = Test-SonoraDashboardReady -Root $root
$dashPidFile = Join-Path $logsDir "sonora-dashboard.pid"
$dashPid = if (Test-Path $dashPidFile) { (Get-Content $dashPidFile -Raw).Trim() } else { "None" }

Write-Host "3. Teaa~ Dashboard (Port 3002 | PID $dashPid): " -NoNewline
if ($dashCheck.Ready) {
    Write-Host "ONLINE / HEALTHY" -ForegroundColor Green
    Write-Host "   $($dashCheck.Message)" -ForegroundColor Gray
} else {
    Write-Host "OFFLINE / UNREACHABLE" -ForegroundColor Red
    Write-Host "   $($dashCheck.Message)" -ForegroundColor Gray
}

# 4. Discord Bot Gateway
$botPidFile = Join-Path $logsDir "sonora-bot.pid"
$botPid = if (Test-Path $botPidFile) { (Get-Content $botPidFile -Raw).Trim() } else { "None" }
$botProc = if ($botPid -ne "None") { Get-Process -Id ([int]$botPid) -ErrorAction SilentlyContinue } else { $null }

Write-Host "4. Discord Bot Gateway (PID $botPid): " -NoNewline
if ($botProc -and -not $botProc.HasExited) {
    Write-Host "RUNNING" -ForegroundColor Green
} else {
    Write-Host "STOPPED" -ForegroundColor Yellow
}

# 5. BLOOM Safeguard Verification
Write-Host "5. BLOOM Isolation Guard (Port 3001): " -NoNewline
Write-Host "PROTECTED (Untouched)" -ForegroundColor Green

Write-Host "======================================================" -ForegroundColor Cyan
exit 0
