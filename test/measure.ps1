# Started by npm run bench:native with its own loopback server and smoke binary.
param([string]$Binary = 'target\release\kiteway-lens.exe')
$ErrorActionPreference = 'Stop'
$report = Join-Path $PWD 'target\smoke.log'
$cores = [Environment]::ProcessorCount

function Read-LensLog {
    # The test process opens the log for append on each event. Let it keep
    # writing while the sampler checks for the next phase marker.
    $file = [IO.File]::Open($report, 'Open', 'Read', 'ReadWrite')
    try {
        $reader = [IO.StreamReader]::new($file)
        try { $reader.ReadToEnd() } finally { $reader.Dispose() }
    } finally { $file.Dispose() }
}

function Get-LensSample([int]$Root) {
    $rows = Get-CimInstance -ClassName Win32_PerfRawData_PerfProc_Process |
        Where-Object { $_.IDProcess -eq $Root -or $_.Name -like 'msedgewebview2*' }
    $ids = @($Root)
    do {
        $next = @($rows | Where-Object { $_.IDProcess -notin $ids -and $_.CreatingProcessID -in $ids })
        $ids += @($next | ForEach-Object { $_.IDProcess })
    } while ($next.Count -gt 0)
    @($rows | Where-Object { $_.IDProcess -in $ids })
}

function Measure-LensPhase([string]$Name, [int]$Root) {
    Start-Sleep -Milliseconds 2700
    $before = @(Get-LensSample $Root)
    Start-Sleep -Milliseconds 5500
    $after = @(Get-LensSample $Root)
    if ($Root -notin $before.IDProcess -or $Root -notin $after.IDProcess) { throw "Missing host process for $Name" }
    if ($Name -in 'home','stream' -and $after.Count -lt 2) { throw "Missing WebView2 process tree for $Name" }
    if ($Name -in 'tray','enabled','menu','after' -and $after.Count -ne 1) { throw "Unexpected live browser during $Name" }
    $cpu = 0.0
    foreach ($p in $after) {
        $old = $before | Where-Object { $_.IDProcess -eq $p.IDProcess }
        if ($old) { $cpu += ($p.PercentProcessorTime - $old.PercentProcessorTime) / ($p.Timestamp_Sys100NS - $old.Timestamp_Sys100NS) }
    }
    [pscustomobject]@{
        Phase = $Name
        Processes = $after.Count
        PrivateWorkingSetMiB = [Math]::Round(($after | Measure-Object -Property WorkingSetPrivate -Sum).Sum / 1MB, 1)
        PrivateCommitMiB = [Math]::Round(($after | Measure-Object -Property PrivateBytes -Sum).Sum / 1MB, 1)
        CPUPercent = [Math]::Round(100 * $cpu / $cores, 3)
        CorePercent = [Math]::Round(100 * $cpu, 2)
    }
}

$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = (Resolve-Path -LiteralPath $Binary).Path
$start.WorkingDirectory = $PWD.Path
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.EnvironmentVariables['LENS_BENCHMARK'] = '1'
[IO.File]::WriteAllText($report, '')
$child = [Diagnostics.Process]::Start($start)
$clock = [Diagnostics.Stopwatch]::StartNew()
foreach ($phase in 'home','tray','enabled','menu','after','stream','done') {
    while ((Read-LensLog) -notmatch "benchmark:$phase") {
        if ($child.HasExited -or $clock.Elapsed.TotalSeconds -gt 145) { throw "No $phase marker. Check target/smoke.log." }
        Start-Sleep -Milliseconds 60
    }
    if ($phase -ne 'done') { Measure-LensPhase $phase $child.Id }
}
if (!$child.WaitForExit(5000) -or $child.ExitCode -ne 0) { throw 'Benchmark did not exit cleanly.' }
$log = Get-Content -LiteralPath $report
$times = @{}
foreach ($item in 'panel ready','selection accepted','bar layout','menu click','menu menuSize','answer requested','native window painted','answer visible','quick reopen','quick display') {
    $match = $log | Where-Object { $_ -match "^[0-9]+ $item$" } | Select-Object -First 1
    if (!$match) { throw "Missing $item" }
    $times[$item] = [int]$match.Split(' ')[0]
}
Write-Host ("Window creation to panel ready (ms)  " + $times['panel ready'])
Write-Host ("Selection event to bar layout (ms)   " + ($times['bar layout'] - $times['selection accepted']))
Write-Host ("Menu click to layout (ms)            " + ($times['menu menuSize'] - $times['menu click']))
$switches = $log | Where-Object { $_ -match '^\d+ model switches 20 median_us (\d+) p95_us (\d+)$' } | Select-Object -First 1
if (!$switches) { throw "Missing model switching samples" }
Write-Host ("20 model switches median / p95 (ms)  " + ([int]$switches.Split(' ')[5] / 1000) + " / " + ([int]$switches.Split(' ')[7] / 1000))
Write-Host ("Warm reopen during stream (ms)       " + ($times['quick display'] - $times['quick reopen']))
Write-Host ("Cold resume to native preview (ms)   " + ($times['native window painted'] - $times['answer requested']))
Write-Host ("Cold resume to answer UI (ms)        " + ($times['answer visible'] - $times['answer requested']))
