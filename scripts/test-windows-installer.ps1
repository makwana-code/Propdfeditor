param(
  [Parameter(Mandatory=$true)][string]$PackageDirectory
)
$ErrorActionPreference = 'Stop'
$packageRoot = (Resolve-Path -LiteralPath $PackageDirectory).Path
$manifest = Join-Path $packageRoot 'SHA256SUMS.txt'
if (!(Test-Path -LiteralPath $manifest)) { throw "Missing artifact checksum manifest." }
$packages = @(Get-ChildItem -LiteralPath $packageRoot -File -Filter '*.exe')
if ($packages.Count -lt 2) { throw "Expected installer and portable packages." }
$verified = @{}
foreach ($line in Get-Content -LiteralPath $manifest) {
  if ($line -notmatch '^([0-9a-fA-F]{64})  ([^\\/]+\.exe)$') { throw "Invalid checksum entry: $line" }
  $expected = $Matches[1].ToLowerInvariant()
  $name = $Matches[2]
  $file = Join-Path $packageRoot $name
  if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing package: $name" }
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw "Hash mismatch: $name" }
  $verified[$name] = $expected
}
foreach ($package in $packages) {
  if (!$verified.ContainsKey($package.Name)) { throw "Executable not listed in checksum manifest: $($package.Name)" }
}
$setup = @($packages | Where-Object Name -Match '(?i)setup')
if ($setup.Count -ne 1) { throw "Could not identify exactly one NSIS setup executable." }
$root = Join-Path $env:RUNNER_TEMP ('propdf-install-' + [guid]::NewGuid().ToString('N'))
$installDir = Join-Path $root 'app'
$appExe = Join-Path $installDir 'ProPDF Studio Offline.exe'
$native = Join-Path $installDir 'resources/app.asar.unpacked/native/bin/propdf-native.exe'
$startupTest = (Resolve-Path 'desktop/electron-startup.test.cjs').Path
$smokeTest = (Resolve-Path 'desktop/native/smoke-test.cjs').Path
New-Item -ItemType Directory -Path $root | Out-Null
$results = [ordered]@{ installer=$setup[0].Name;sha256=$verified[$setup[0].Name];windows=[Environment]::OSVersion.VersionString;freshInstall=$false;rendererStartup=$false;nativeSmoke=$false;reinstall=$false;relaunch=$false;uninstall=$false }
function Install-Package {
  # NSIS requires /D to be the last argument and unquoted.
  $process = Start-Process -FilePath $setup[0].FullName -ArgumentList "/S /D=$installDir" -PassThru
  if (!$process.WaitForExit(180000)) { Stop-Process -Id $process.Id -Force; throw "Installer timed out." }
  if ($process.ExitCode -ne 0) { throw "Installer returned exit code $($process.ExitCode)." }
  if (!(Test-Path -LiteralPath $appExe -PathType Leaf)) { throw "Installed executable not found." }
  if (!(Test-Path -LiteralPath $native -PathType Leaf)) { throw "Installed native engine not found." }
}
function Test-InstalledStartup {
  $env:PROPDF_PACKAGED_EXE = $appExe
  node --test $startupTest
  if ($LASTEXITCODE -ne 0) { throw "Installed application startup failed." }
}
function Uninstall-Package {
  $uninstallers = @(Get-ChildItem -LiteralPath $installDir -File -Filter 'Uninstall*.exe' -ErrorAction SilentlyContinue)
  if ($uninstallers.Count -ne 1) { throw "Expected exactly one installed uninstaller." }
  $process = Start-Process -FilePath $uninstallers[0].FullName -ArgumentList '/S' -PassThru
  if (!$process.WaitForExit(180000)) { Stop-Process -Id $process.Id -Force; throw "Uninstaller timed out." }
  if ($process.ExitCode -ne 0) { throw "Uninstaller returned exit code $($process.ExitCode)." }
  $deadline = (Get-Date).AddSeconds(30)
  while ((Test-Path -LiteralPath $appExe) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  if ((Test-Path -LiteralPath $appExe) -or (Test-Path -LiteralPath $native)) { throw "Application binaries remained after uninstall." }
}
try {
  Install-Package
  $results.freshInstall=$true
  Test-InstalledStartup
  $results.rendererStartup=$true
  $env:PROPDF_NATIVE_EXE=$native
  node $smokeTest
  if ($LASTEXITCODE -ne 0) { throw "Installed native engine regression failed." }
  $results.nativeSmoke=$true
  Install-Package
  $results.reinstall=$true
  Test-InstalledStartup
  $results.relaunch=$true
  Uninstall-Package
  $results.uninstall=$true
} finally {
  # Do not delete the install path to mask an uninstaller failure.
  # On failure, leave the isolated hosted-runner directory for diagnostics.
  $results | ConvertTo-Json | Set-Content -LiteralPath 'installer-acceptance-result.json' -Encoding utf8
  Get-Content -LiteralPath 'installer-acceptance-result.json'
  Remove-Item Env:PROPDF_PACKAGED_EXE -ErrorAction SilentlyContinue
  Remove-Item Env:PROPDF_NATIVE_EXE -ErrorAction SilentlyContinue
}
