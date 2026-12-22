$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-SonoraRoot
Push-Location $root
try {
    Assert-SonoraPrerequisites
    Write-Host "[SONORA] Running test suite..." -ForegroundColor Cyan
    & pnpm test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[SONORA] All tests passed." -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
