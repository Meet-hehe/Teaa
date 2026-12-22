$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
Push-Location $root
try {
    Write-Host "=== SONORA Setup ===" -ForegroundColor Magenta
    Assert-SonoraPrerequisites -RequireJava
    Ensure-SonoraEnvFile -Root $root

    New-Item -ItemType Directory -Force -Path (Join-Path $root "data") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $root "backups") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $root "logs") | Out-Null

    Write-Host "[SONORA] Installing workspace dependencies..." -ForegroundColor Cyan
    & pnpm install --frozen-lockfile 2>$null
    if ($LASTEXITCODE -ne 0) {
        & pnpm install
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    Write-Host "[SONORA] Building packages and apps..." -ForegroundColor Cyan
    & pnpm build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[SONORA] Setup complete. Run '.\scripts\dev.ps1' to launch API and Dashboard." -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
