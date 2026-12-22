$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
Push-Location $root
try {
    Assert-SonoraPrerequisites
    Write-Host "[SONORA] Running typecheck..." -ForegroundColor Cyan
    & pnpm typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[SONORA] Building all packages and apps..." -ForegroundColor Cyan
    & pnpm build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[SONORA] Build succeeded." -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
