$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
$lavalinkDir = Join-Path $root "infrastructure\lavalink"
$jarPath = Join-Path $lavalinkDir "Lavalink.jar"
$configPath = Join-Path $lavalinkDir "application.yml"

Push-Location $lavalinkDir
try {
    Write-Host "=== SONORA Lavalink v4 Launcher ===" -ForegroundColor Magenta

    $javaCmd = Get-Command java -ErrorAction SilentlyContinue
    if (-not $javaCmd) {
        Write-Error "Java 17+ is required to run Lavalink. Install Java 21 LTS (Eclipse Temurin / Oracle) and reopen your terminal."
    }

    $versionOutput = (cmd /c "java -version 2>&1") -join " "
    if ($versionOutput -match 'version "(\d+)') {
        $javaMajor = [int]$Matches[1]
        if ($javaMajor -lt 17) {
            Write-Error "Lavalink v4 requires Java 17 or newer (found Java $javaMajor)."
        }
        Write-Host "[SONORA] Java $javaMajor verified." -ForegroundColor Cyan
    }

    if (-not (Test-Path $jarPath)) {
        Write-Error "Missing $jarPath. Follow infrastructure/lavalink/README.md to download and verify the official Lavalink v4 release."
    }

    if (-not (Test-Path $configPath)) {
        Write-Error "Missing $configPath. Copy application.yml.example to application.yml and set your LAVALINK_PASSWORD."
    }

    $ymlRaw = Get-Content $configPath -Raw
    if ($ymlRaw -match 'password:\s*"?CHANGE_ME"?') {
        Write-Warning "application.yml still uses password 'CHANGE_ME'. Update both application.yml and .env (LAVALINK_PASSWORD) with a private password."
    }

    Write-Host "[SONORA] Launching Lavalink v4 from $lavalinkDir with G1GC 20ms pause tuning & 1GB heap allocation..." -ForegroundColor Green
    & java -Xms512m -Xmx1024m -XX:+UseG1GC -XX:MaxGCPauseMillis=20 -XX:+UnlockExperimentalVMOptions -XX:+AlwaysPreTouch -jar $jarPath
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
