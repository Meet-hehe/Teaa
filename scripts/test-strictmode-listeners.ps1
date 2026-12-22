Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot "common.ps1")

Write-Host "=== Testing PowerShell Set-StrictMode Array Coercion ===" -ForegroundColor Cyan

# Test 1: Port with 0 listeners (Port 23399)
$zero = @(Get-SonoraPortListeners -Port 23399)
Write-Host "0 Listeners .Count: $($zero.Count) [Expected: 0]"
if ($zero.Count -ne 0) { throw "Test 1 failed" }

# Test 2: Port 3001 (Protected BLOOM port returns @())
$bloom = @(Get-SonoraPortListeners -Port 3001)
Write-Host "BLOOM 3001 .Count: $($bloom.Count) [Expected: 0]"
if ($bloom.Count -ne 0) { throw "Test 2 failed" }

# Test 3: Port with 1 listener (Port 3101 - API)
$one = @(Get-SonoraPortListeners -Port 3101)
Write-Host "1 Listener .Count: $($one.Count) [Expected >= 1]"
if ($one.Count -lt 1) { throw "Test 3 failed" }

# Test 4: Single PSCustomObject coerced with @()
$singleObj = [PSCustomObject]@{ Id = 1; Name = "Test" }
$coercedSingle = @($singleObj)
Write-Host "Coerced Single Object .Count: $($coercedSingle.Count) [Expected: 1]"
if ($coercedSingle.Count -ne 1) { throw "Test 4 failed" }

Write-Host "=== All PowerShell StrictMode Array Coercion Tests Passed ===" -ForegroundColor Green
exit 0
