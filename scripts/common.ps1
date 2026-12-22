Set-StrictMode -Version Latest

function Get-SonoraRoot {
    return (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
}

function Assert-SonoraPrerequisites {
    param(
        [switch]$RequireJava
    )

    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        Write-Error "Node.js is not installed or not on PATH. Install Node.js 24 LTS from https://nodejs.org"
    }

    $nodeVersionRaw = (& node -v).Trim()
    $major = [int]($nodeVersionRaw.TrimStart('v').Split('.')[0])
    if ($major -lt 24) {
        Write-Error "Node.js 24 or newer is required (found $nodeVersionRaw). Please upgrade Node.js."
    }

    $pnpmCmd = Get-Command pnpm -ErrorAction SilentlyContinue
    if (-not $pnpmCmd) {
        Write-Error "pnpm is not available on PATH. Run 'corepack enable' or 'npm install -g pnpm' and retry."
    }

    $pnpmVersion = (& pnpm -v).Trim()
    Write-Host "[Teaa~] Node $nodeVersionRaw | pnpm $pnpmVersion" -ForegroundColor Cyan

    if ($RequireJava) {
        $javaCmd = Get-Command java -ErrorAction SilentlyContinue
        if (-not $javaCmd) {
            Write-Warning "Java 17+ was not found. Lavalink audio engine requires Java 17 or newer."
        } else {
            Write-Host "[Teaa~] Java detected: $($(cmd /c 'java -version 2>&1') -join ' ')" -ForegroundColor Cyan
        }
    }
}

function Ensure-SonoraEnvFile {
    param([string]$Root)
    $envFile = Join-Path $Root ".env"
    $exampleFile = Join-Path $Root ".env.example"
    if (-not (Test-Path $envFile)) {
        if (-not (Test-Path $exampleFile)) {
            Write-Error "Missing .env.example at $exampleFile"
        }
        Copy-Item $exampleFile $envFile
        Write-Host "[Teaa~] Created .env from .env.example. Review .env before running." -ForegroundColor Yellow
    }
}

function Get-SonoraEnvValue {
    param(
        [string]$Root,
        [string]$Key
    )
    $envFile = Join-Path $Root ".env"
    if (-not (Test-Path $envFile)) { return "" }
    foreach ($line in @(Get-Content $envFile)) {
        $trimmed = $line.Trim()
        if ($trimmed.StartsWith("#") -or -not $trimmed.Contains("=")) { continue }
        $idx = $trimmed.IndexOf("=")
        $name = $trimmed.Substring(0, $idx).Trim()
        if ($name -eq $Key) {
            return $trimmed.Substring($idx + 1).Trim()
        }
    }
    return ""
}

function Test-TeaaProcessOwnership {
    param(
        [int]$ProcessId,
        [string]$ExpectedServiceName = ""
    )

    if ($ProcessId -le 0) { return $false }

    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }

    $validNames = @("node", "powershell", "pwsh", "java", "cmd")
    if ($validNames -notcontains $proc.ProcessName.ToLower()) {
        return $false
    }

    $wmiProc = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if (-not $wmiProc) { return $false }

    $cmdLine = if ($wmiProc.CommandLine) { $wmiProc.CommandLine } else { "" }
    $execPath = if ($wmiProc.ExecutablePath) { $wmiProc.ExecutablePath } else { "" }

    if (-not $cmdLine -and -not $execPath) {
        # Conservative refusal: Metadata inaccessible
        return $false
    }

    $root = Get-SonoraRoot
    $rootEscaped = [regex]::Escape($root)

    # 1. Direct path match against project root
    if ($cmdLine -match $rootEscaped -or $execPath -match $rootEscaped) {
        return $true
    }

    # 2. Known Teaa~ entrypoint / package signatures
    if ($cmdLine -match "apps\\api" -or $cmdLine -match "apps\\bot" -or $cmdLine -match "apps\\dashboard" -or $cmdLine -match "@sonora/" -or $cmdLine -match "sonora-dev-ps1") {
        return $true
    }

    # 3. Lavalink Java process inside project scope
    if ($proc.ProcessName.ToLower() -eq "java" -and ($cmdLine -match "lavalink\.jar" -or $cmdLine -match "Lavalink\.jar")) {
        return $true
    }

    return $false
}

function Get-TeaaServiceProcess {
    param(
        [string]$PidFilePath,
        [string]$ServiceName = ""
    )

    if (-not (Test-Path $PidFilePath)) {
        return $null
    }

    $raw = (Get-Content $PidFilePath -Raw -ErrorAction SilentlyContinue)
    if (-not $raw) { return $null }

    $targetPid = 0
    if ([int]::TryParse($raw.Trim(), [ref]$targetPid) -and $targetPid -gt 0) {
        $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
        if ($proc) {
            if (Test-TeaaProcessOwnership -ProcessId $targetPid -ExpectedServiceName $ServiceName) {
                return $proc
            } else {
                # PID reused by unrelated process! Do NOT kill unrelated process. Clean stale PID file only.
                Write-Warning "[Teaa~] PID file $PidFilePath points to PID $targetPid ($($proc.ProcessName)) which is NOT owned by Teaa~. Cleaning stale PID file."
                Remove-Item $PidFilePath -Force -ErrorAction SilentlyContinue
                return $null
            }
        } else {
            # Process is dead. Remove stale PID file.
            Remove-Item $PidFilePath -Force -ErrorAction SilentlyContinue
            return $null
        }
    }

    return $null
}

function Get-SonoraPortListeners {
    param([int]$Port)
    if ($Port -eq 3001) {
        # Strict protection: Port 3001 belongs to BLOOM. Never touch or inspect BLOOM.
        return @()
    }

    $conns = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    $results = @()
    if (@($conns).Count -eq 0) {
        return @()
    }

    $ownerPids = @($conns | Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($ownerPid in $ownerPids) {
        $proc = Get-Process -Id ([int]$ownerPid) -ErrorAction SilentlyContinue
        if ($proc) {
            $results += [PSCustomObject]@{
                Port = $Port
                Pid = [int]$ownerPid
                ProcessName = $proc.ProcessName
                IsTeaaOwned = Test-TeaaProcessOwnership -ProcessId ([int]$ownerPid)
            }
        }
    }
    return @($results)
}

function Assert-SonoraPortsAvailable {
    param([int[]]$Ports)
    $conflicts = @()
    foreach ($port in @($Ports)) {
        if ($port -eq 3001) { continue } # Skip BLOOM port 3001
        $listeners = @(Get-SonoraPortListeners -Port $port)
        foreach ($l in $listeners) {
            $conflicts += "Port $($l.Port) is already in use by $($l.ProcessName) (PID $($l.Pid)) [TeaaOwned=$($l.IsTeaaOwned)]"
        }
    }
    if (@($conflicts).Count -gt 0) {
        $msg = ($conflicts -join "`n") + "`nStop any previous Teaa~ process or run .\scripts\stop.ps1 before launching."
        Write-Error $msg
    }
}

function Test-SonoraLavalinkReady {
    param([string]$Root)
    $llHost = Get-SonoraEnvValue -Root $Root -Key "LAVALINK_HOST"
    if (-not $llHost) { $llHost = "127.0.0.1" }
    $llPort = Get-SonoraEnvValue -Root $Root -Key "LAVALINK_PORT"
    if (-not $llPort) { $llPort = "2333" }
    $llPass = Get-SonoraEnvValue -Root $Root -Key "LAVALINK_PASSWORD"
    if (-not $llPass) { $llPass = "CHANGE_ME" }
    $llSecure = (Get-SonoraEnvValue -Root $Root -Key "LAVALINK_SECURE").ToLower() -eq "true"
    $scheme = if ($llSecure) { "https" } else { "http" }
    $uri = "${scheme}://${llHost}:${llPort}/v4/info"

    try {
        $res = Invoke-RestMethod -Uri $uri -Headers @{ Authorization = $llPass } -TimeoutSec 2
        $ver = "4.x"
        if ($res -and $res.PSObject.Properties["version"] -and $res.version -and $res.version.PSObject.Properties["semver"]) {
            $ver = $res.version.semver
        }
        $sources = "none"
        if ($res -and $res.PSObject.Properties["sourceManagers"] -and $res.sourceManagers) {
            $sources = (@($res.sourceManagers) -join ", ")
        }
        return [PSCustomObject]@{
            Ready = $true
            Status = "online"
            Message = "Lavalink v$ver ready at $uri (sources: $sources)"
        }
    } catch {
        $statusCode = $null
        if ($_.Exception -and $_.Exception.PSObject.Properties["Response"] -and $_.Exception.Response -and $_.Exception.Response.PSObject.Properties["StatusCode"]) {
            $statusCode = [int]$_.Exception.Response.StatusCode
        }
        if ($statusCode -eq 401 -or $statusCode -eq 403) {
            return [PSCustomObject]@{
                Ready = $false
                Status = "auth_error"
                Message = "Lavalink at $uri rejected LAVALINK_PASSWORD (HTTP $statusCode). Check .env."
            }
        }
        return [PSCustomObject]@{
            Ready = $false
            Status = "offline"
            Message = "Lavalink not reachable at $uri yet."
        }
    }
}

function Test-SonoraApiReady {
    param([string]$Root)
    $apiHost = Get-SonoraEnvValue -Root $Root -Key "API_HOST"
    if (-not $apiHost) { $apiHost = "127.0.0.1" }
    $apiPort = Get-SonoraEnvValue -Root $Root -Key "API_PORT"
    if (-not $apiPort) { $apiPort = "3101" }
    $uri = "http://${apiHost}:${apiPort}/api/health"

    try {
        $res = Invoke-RestMethod -Uri $uri -TimeoutSec 2 -ErrorAction Stop
        if ($res -and $res.PSObject.Properties["status"] -and $res.status -eq "healthy") {
            return [PSCustomObject]@{
                Ready = $true
                Status = "online"
                Version = if ($res.PSObject.Properties["version"]) { $res.version } else { "1.0.0" }
                Message = "Teaa~ API healthy at $uri (DB: v$($res.database.migrationVersion))"
            }
        }
    } catch {
        # Waiting for socket bind
    }
    return [PSCustomObject]@{
        Ready = $false
        Status = "offline"
        Message = "Teaa~ API not reachable at $uri yet."
    }
}

function Test-SonoraDashboardReady {
    param([string]$Root)
    $appPort = Get-SonoraEnvValue -Root $Root -Key "APP_PORT"
    if (-not $appPort) { $appPort = "3002" }
    $uri = "http://127.0.0.1:${appPort}/"

    try {
        $res = Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        if ($res.StatusCode -eq 200) {
            return [PSCustomObject]@{
                Ready = $true
                Status = "online"
                Message = "Teaa~ Dashboard ready at $uri (HTTP 200)"
            }
        }
    } catch {
        # Fall through
    }
    return [PSCustomObject]@{
        Ready = $false
        Status = "offline"
        Message = "Teaa~ Dashboard not reachable at $uri yet."
    }
}

function Stop-SonoraProcessTree {
    param(
        [int]$RootPid,
        [switch]$SkipOwnershipCheck
    )
    if ($RootPid -le 0) { return }

    if (-not $SkipOwnershipCheck) {
        if (-not (Test-TeaaProcessOwnership -ProcessId $RootPid)) {
            Write-Warning "[Teaa~] Process PID $RootPid does NOT belong to Teaa~. Refusing to terminate."
            return
        }
    }

    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $RootPid" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
        $childId = [int]$child.ProcessId
        if (Test-TeaaProcessOwnership -ProcessId $childId) {
            Stop-SonoraProcessTree -RootPid $childId -SkipOwnershipCheck
        }
    }

    $proc = Get-Process -Id $RootPid -ErrorAction SilentlyContinue
    if ($proc) {
        $proc.CloseMainWindow() | Out-Null
        $proc.WaitForExit(3000) | Out-Null
        if (-not $proc.HasExited) {
            Stop-Process -Id $RootPid -Force -ErrorAction SilentlyContinue
        }
    }
}
