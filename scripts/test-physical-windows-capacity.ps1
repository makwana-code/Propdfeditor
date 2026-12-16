#Requires -Version 7.2
<#
.SYNOPSIS
  Opt-in native additive editing acceptance on a physical Windows computer.
  Uses an existing, non-confidential PDF fixture; never changes the source.
  Does not certify the GUI, all operations, or real-world document varieties.
  Requires the experimental incremental engine with native hard memory limits (build 360 or newer).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$NativeExe,
  [Parameter(Mandatory)][string]$PdfPath,
  [Parameter(Mandatory)][string]$ScratchDirectory,
  [ValidateRange(2,12)][int]$MemoryBudgetGiB = 12,
  [ValidateRange(1,90)][int]$TimeoutMinutes = 45,
  [switch]$KeepEditedPdf
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'This test requires Windows.' }
$native = (Resolve-Path -LiteralPath $NativeExe).Path
$source = (Resolve-Path -LiteralPath $PdfPath).Path
$scratch = (Resolve-Path -LiteralPath $ScratchDirectory).Path
if (!(Test-Path -LiteralPath $native -PathType Leaf) -or !(Test-Path -LiteralPath $source -PathType Leaf) -or !(Test-Path -LiteralPath $scratch -PathType Container)) { throw 'Choose an installed native executable, a local PDF and an existing scratch folder.' }
$sourceInfo = Get-Item -LiteralPath $source
$drive = (Get-Item -LiteralPath $scratch).PSDrive
if ($null -eq $drive.Free -or $drive.Free -lt (2 * $sourceInfo.Length + 1GB)) { throw 'Insufficient scratch space: reserve at least twice the source size plus 1 GiB.' }
$computer = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$budget = [long]$MemoryBudgetGiB * 1GB
if ($computer.TotalPhysicalMemory -lt ($budget + 2GB)) { throw 'Lower the native memory budget; reserve at least 2 GiB for Windows.' }
$root = Join-Path $scratch ('propdf-physical-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$out = Join-Path $root 'edited.pdf'
$reportPath = Join-Path $root 'physical-capacity-result.json'
$report = [ordered]@{
  passed=$false; combinedCapacityPassed=$false; physicalNativeTest=$true
  fullGuiCertified=$false; allOperationsCertified=$false
  windowsVersion=$os.Version; installedRamBytes=[long]$computer.TotalPhysicalMemory
  nativeSha256=(Get-FileHash -LiteralPath $native -Algorithm SHA256).Hash
  sourceSizeBytes=$sourceInfo.Length; memoryBudgetBytes=$budget
  pageCount=$null; editMetrics=$null; lastNativeMetrics=$null; sourceUnchanged=$false; stage='start'
}
function Invoke-Native([string[]]$Arguments) {
  $si = [System.Diagnostics.ProcessStartInfo]::new()
  $si.FileName=$native; $si.UseShellExecute=$false
  $si.RedirectStandardOutput=$true; $si.RedirectStandardError=$true; $si.CreateNoWindow=$true
  # Set the native Windows Job Object limit before PDFium initialization.
  $si.Environment['PROPDF_NATIVE_MEMORY_LIMIT_BYTES'] = $budget.ToString([System.Globalization.CultureInfo]::InvariantCulture)
  foreach ($argument in $Arguments) { $si.ArgumentList.Add($argument) }
  $p=[System.Diagnostics.Process]::new(); $p.StartInfo=$si
  $clock=[System.Diagnostics.Stopwatch]::StartNew()
  [long]$peakWorking=0; [long]$peakPrivate=0; [int]$samples=0
  $started=$false
  try {
    $started=$p.Start()
    if (!$started) { throw 'Native process failed to start.' }
    $stdout=$p.StandardOutput.ReadToEndAsync(); $stderr=$p.StandardError.ReadToEndAsync()
    while (!$p.HasExited) {
      try {
        $p.Refresh()
        $peakWorking=[Math]::Max($peakWorking,[long]$p.PeakWorkingSet64)
        $peakPrivate=[Math]::Max($peakPrivate,[long]$p.PrivateMemorySize64)
        $samples++
      } catch {
        if ($p.HasExited) { break }
        throw
      }
      if ($peakWorking -gt $budget -or $peakPrivate -gt $budget -or $clock.Elapsed.TotalMinutes -gt $TimeoutMinutes) {
        $p.Kill($true); $p.WaitForExit()
        throw ('Native process stopped: memory/time budget exceeded. Peak working set={0}; sampled private bytes={1}.' -f $peakWorking,$peakPrivate)
      }
      Start-Sleep -Milliseconds 200
    }
    $p.WaitForExit()
    if ($p.ExitCode -ne 0) { throw ('Native operation failed with exit code ' + $p.ExitCode) }
    # Do not include PDF text or filesystem paths in the saved report.
    return @{stdout=$stdout.GetAwaiter().GetResult();elapsedMs=$clock.ElapsedMilliseconds;peakWorkingSetBytes=$peakWorking;peakPrivateBytesSampled=$peakPrivate;samples=$samples}
  } finally {
    # Keep measurement evidence even if native editing fails. No document text or paths.
    $report.lastNativeMetrics=@{command=$Arguments[0];elapsedMs=$clock.ElapsedMilliseconds;peakWorkingSetBytes=$peakWorking;peakPrivateBytesSampled=$peakPrivate;samples=$samples}
    try {
      if ($started -and !$p.HasExited) { $p.Kill($true); $p.WaitForExit() }
    } finally { $p.Dispose() }
  }
}
try {
  $report.stage='inspect-source'
  $before=(Invoke-Native @('info',$source)).stdout | ConvertFrom-Json
  if ($before.pageCount -lt 1) { throw 'Empty or unsupported source PDF.' }
  $report.pageCount=[int]$before.pageCount
  $target=[string]($before.pageCount-1)
  $originalHash=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
  $targetText=(Invoke-Native @('text',$source,$target)).stdout
  $sampleIndices=@(0,[int][Math]::Floor(($before.pageCount-1)/2),($before.pageCount-2)) | Where-Object { $_ -ge 0 -and $_ -ne [int]$target } | Select-Object -Unique
  $sampleText=@{}; $sampleRender=@{}
  foreach ($i in $sampleIndices) {
    $sampleText[$i]=(Invoke-Native @('text',$source,[string]$i)).stdout
    $ppm=Join-Path $root ('sample-before-'+$i+'.ppm')
    $null=Invoke-Native @('render',$source,[string]$i,$ppm)
    $sampleRender[$i]=(Get-FileHash -LiteralPath $ppm -Algorithm SHA256).Hash
    Remove-Item -LiteralPath $ppm
  }
  $marker='PROPDF-PHYSICAL-ACCEPTANCE-'+[guid]::NewGuid().ToString('N')
  $report.stage='incremental-edit'
  $edit=Invoke-Native @('add-text-incremental',$source,$out,$target,'24','25','12',$marker)
  $report.editMetrics=@{elapsedMs=$edit.elapsedMs;peakWorkingSetBytes=$edit.peakWorkingSetBytes;peakPrivateBytesSampled=$edit.peakPrivateBytesSampled;samples=$edit.samples}
  if (($edit.stdout | ConvertFrom-Json).saved -ne $true -or $edit.samples -lt 1) { throw 'Save or memory evidence missing.' }
  $report.stage='verify-export'
  $after=(Invoke-Native @('info',$out)).stdout | ConvertFrom-Json
  if ($after.pageCount -ne $before.pageCount) { throw 'Export page count changed.' }
  $editedText=(Invoke-Native @('text',$out,$target)).stdout
  if (!$editedText.Contains($marker)) { throw 'Inserted marker missing.' }
  if ($targetText.Trim() -and !$editedText.Contains($targetText.Trim())) { throw 'Original target text was not preserved exactly.' }
  foreach ($i in $sampleIndices) {
    if ((Invoke-Native @('text',$out,[string]$i)).stdout -cne $sampleText[$i]) { throw 'Unedited sampled page text changed.' }
    $ppm=Join-Path $root ('sample-after-'+$i+'.ppm')
    $null=Invoke-Native @('render',$out,[string]$i,$ppm)
    if ((Get-FileHash -LiteralPath $ppm -Algorithm SHA256).Hash -ne $sampleRender[$i]) { throw 'Unedited sampled page rendering changed.' }
    Remove-Item -LiteralPath $ppm
  }
  $report.sourceUnchanged=((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -eq $originalHash)
  if (!$report.sourceUnchanged) { throw 'Source PDF changed.' }
  $report.passed=$true
  $report.combinedCapacityPassed=($sourceInfo.Length -ge 30GB -and $before.pageCount -eq 150000)
  $report.stage='complete'
} catch {
  $report.failure='Native acceptance did not finish or did not satisfy its correctness/memory gates.'
  throw
} finally {
  $report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $reportPath -Encoding utf8
  if (!$KeepEditedPdf -and (Test-Path -LiteralPath $out -PathType Leaf)) { Remove-Item -LiteralPath $out }
  Write-Host ('Acceptance report: ' + $reportPath)
}
