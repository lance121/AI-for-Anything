param(
    [ValidateRange(1, 65535)][int]$Port = 3210,
    [switch]$NoBrowser,
    [switch]$Stop
)
$ErrorActionPreference = 'Stop'
$workspace = [System.IO.Path]::GetFullPath($PSScriptRoot)
$serverPath = Join-Path $workspace 'server.js'
$dataPath = Join-Path $workspace 'data'
$pidPath = Join-Path $dataPath ("server-{0}.json" -f $Port)
$baseUrl = "http://127.0.0.1:$Port"
$mutex = New-Object System.Threading.Mutex($false, ("Local\LocalLeadStudio-{0}" -f $Port))
$locked = $false
function Get-LeadStudioHealth {
    try {
        $status = Invoke-RestMethod -Uri "$baseUrl/api/health" -Method Get -TimeoutSec 2
        if ($status.app -eq 'local-lead-studio' -and $status.workspace -and [System.IO.Path]::GetFullPath([string]$status.workspace) -eq $workspace) { return $status }
    } catch { }
    return $null
}
function Test-LocalPort {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $pending = $client.ConnectAsync('127.0.0.1', $Port)
        if ($pending.Wait(500) -and $client.Connected) { return $true }
    } catch { }
    finally { $client.Dispose() }
    return $false
}
try {
    Set-Location -LiteralPath $workspace
    $locked = $mutex.WaitOne(10000)
    if (-not $locked) { throw 'Another launcher is busy. Try again shortly.' }
    if ($Stop) {
        if (-not (Test-Path -LiteralPath $pidPath)) { Write-Host 'No application started by this launcher was found.'; exit 0 }
        $record = Get-Content -LiteralPath $pidPath -Raw | ConvertFrom-Json
        $process = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId={0}" -f [int]$record.pid)
        if (-not $process) { Remove-Item -LiteralPath $pidPath; Write-Host 'Application is already stopped.'; exit 0 }
        if ($record.workspace -ne $workspace -or $process.ExecutablePath -ne $record.executable -or -not $process.CommandLine -or $process.CommandLine.IndexOf($serverPath, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
            throw 'The saved process identity no longer matches. No process was stopped.'
        }
        Stop-Process -Id ([int]$record.pid)
        Remove-Item -LiteralPath $pidPath
        Write-Host 'Local Lead Studio stopped. Completed results remain in the data directory.'
        exit 0
    }
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $node) { throw 'Node.js was not found. Install Node.js 24 LTS, then run start.cmd again.' }
    $major = [int](& $node.Source -p "process.versions.node.split('.')[0]")
    if ($major -lt 22) { throw 'Node.js 22 or later is required. Node.js 24 LTS is recommended.' }
    if (-not (Test-Path -LiteralPath $serverPath)) { throw 'server.js is missing. Keep the project files together.' }
    $health = Get-LeadStudioHealth
    if ($health) {
        Write-Host "Application is already running at $baseUrl"
        if (-not $NoBrowser) { Start-Process -FilePath $baseUrl }
        exit 0
    }
    if (Test-LocalPort) { throw "Port $Port is used by another application. Nothing was opened. Run start.ps1 -Port 3211 to choose a different port." }
    $dependencyFiles = @('node_modules\express\package.json', 'node_modules\fflate\package.json', 'node_modules\cheerio\package.json')
    $missing = @($dependencyFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $workspace $_)) })
    if ($missing.Count -gt 0) {
        $npm = Get-Command npm.cmd -ErrorAction Stop
        Write-Host 'Installing project dependencies from package-lock.json...'
        & $npm.Source ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check the npm output and network connection.' }
    }
    New-Item -ItemType Directory -Path $dataPath -Force | Out-Null
    $outLog = Join-Path $dataPath ("server-{0}.stdout.log" -f $Port)
    $errLog = Join-Path $dataPath ("server-{0}.stderr.log" -f $Port)
    $previousPort = $env:PORT
    $previousDataDir = $env:DATA_DIR
    try {
        $env:PORT = [string]$Port
        $env:DATA_DIR = $dataPath
        $child = Start-Process -FilePath $node.Source -ArgumentList @(('"{0}"' -f $serverPath)) -WorkingDirectory $workspace -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
    } finally { $env:PORT = $previousPort; $env:DATA_DIR = $previousDataDir }
    @{pid=$child.Id;workspace=$workspace;executable=$node.Source} | ConvertTo-Json | Set-Content -LiteralPath $pidPath -Encoding UTF8
    $ready = $false
    for ($attempt=0; $attempt -lt 60; $attempt++) {
        $child.Refresh()
        if ($child.HasExited) {
            $details = if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Raw } else { '' }
            throw "Application exited during startup. $details"
        }
        if (Get-LeadStudioHealth) { $ready = $true; break }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) { throw "Application did not become ready. Review $errLog and $outLog. Nothing was opened." }
    Write-Host "Local Lead Studio is ready at $baseUrl"
    Write-Host 'The service runs in the background. Run start.ps1 -Stop to stop this instance.'
    if (-not $NoBrowser) { Start-Process -FilePath $baseUrl }
} catch {
    Write-Error $_ -ErrorAction Continue
    exit 1
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

