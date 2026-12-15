param([Parameter(Mandatory=$true)][string]$Config)
$ErrorActionPreference = 'Stop'
$c = Get-Content -LiteralPath $Config -Raw | ConvertFrom-Json
$si = [System.Diagnostics.ProcessStartInfo]::new()
$si.FileName = [string]$c.exe
$si.UseShellExecute = $false
$si.RedirectStandardOutput = $true
$si.RedirectStandardError = $true
$si.CreateNoWindow = $true
foreach ($arg in $c.args) { $si.ArgumentList.Add([string]$arg) }
$p = [System.Diagnostics.Process]::new()
$p.StartInfo = $si
$clock = [System.Diagnostics.Stopwatch]::StartNew()
[long]$peak = 0
[long]$privatePeak = 0
[int]$samples = 0
try {
  if (!$p.Start()) { throw 'Failed to start native editor.' }
  $stdout = $p.StandardOutput.ReadToEndAsync()
  $stderr = $p.StandardError.ReadToEndAsync()
  while (!$p.HasExited) {
    if ($clock.ElapsedMilliseconds -gt [long]$c.timeoutMs) {
      $p.Kill($true)
      $p.WaitForExit()
      throw 'Native edit timeout.'
    }
    try {
      $p.Refresh()
      $peak = [Math]::Max($peak,[long]$p.PeakWorkingSet64)
      $privatePeak = [Math]::Max($privatePeak,[long]$p.PrivateMemorySize64)
      $samples++
    } catch {
      if (!$p.HasExited) { throw }
    }
    Start-Sleep -Milliseconds 250
  }
  $p.WaitForExit()
  @{exitCode=$p.ExitCode;stdout=$stdout.GetAwaiter().GetResult();stderr=$stderr.GetAwaiter().GetResult();elapsedMs=$clock.ElapsedMilliseconds;peakWorkingSetBytes=$peak;peakPrivateBytesSampled=$privatePeak;samples=$samples} | ConvertTo-Json -Compress
} finally {
  $p.Dispose()
}
