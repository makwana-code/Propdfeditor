param(
  [Parameter(Mandatory=$true)][string]$PackageDirectory,
  [switch]$RequirePatchedRuntime,
  [switch]$RequireQpdf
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
$results = [ordered]@{ installer=$setup[0].Name;sha256=$verified[$setup[0].Name];windows=[Environment]::OSVersion.VersionString;freshInstall=$false;rendererStartup=$false;nativeSmoke=$false;reinstall=$false;relaunch=$false;uninstall=$false;patchedRuntimeRequired=[bool]$RequirePatchedRuntime;patchedRuntimeVerified=$false;runtimeSha256=$null;runtimeLicenseCount=0;qpdfRequired=[bool]$RequireQpdf;qpdfVerified=$false;qpdfVersion=$null }
function Test-InstalledRuntime {
  if (!$RequirePatchedRuntime) { return }
  $bin = Split-Path -Parent $native
  $manifestPath = Join-Path $packageRoot 'runtime-provenance.json'
  $installedPath = Join-Path $bin 'runtime-provenance.json'
  $expected = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $installed = Get-Content -LiteralPath $installedPath -Raw | ConvertFrom-Json
  if ($expected.validationRun -ne 49521763941 -or $expected.artifactId -ne 16870808158 -or $expected.dllSha256 -notmatch '^[0-9a-fA-F]{64}$') { throw "Unexpected runtime provenance." }
  if ((Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $installedPath -Algorithm SHA256).Hash) { throw "Installed runtime provenance differs from artifact." }
  $dll = Join-Path $bin 'pdfium.dll'
  $actual = (Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected.dllSha256.ToLowerInvariant() -or $actual -ne $installed.dllSha256.ToLowerInvariant()) { throw "Installed PDFium checksum mismatch." }
  $licenseDir = Join-Path $bin 'licenses'
  foreach ($name in @('pdfium.txt','brotli.txt')) {
    $license = Join-Path $licenseDir $name
    if (!(Test-Path -LiteralPath $license -PathType Leaf) -or (Get-Item -LiteralPath $license).Length -le 0) { throw "Missing installed license: $name" }
  }
  $count = @(Get-ChildItem -LiteralPath $licenseDir -File).Count
  if ($count -lt 10) { throw "Incomplete installed runtime licenses." }
  $results.runtimeSha256 = $actual
  $results.runtimeLicenseCount = $count
  $results.patchedRuntimeVerified = $true
}
function Install-Package {
  # NSIS requires /D to be the last argument and unquoted.
  $process = Start-Process -FilePath $setup[0].FullName -ArgumentList "/S /D=$installDir" -PassThru
  if (!$process.WaitForExit(180000)) { Stop-Process -Id $process.Id -Force; throw "Installer timed out." }
  if ($process.ExitCode -ne 0) { throw "Installer returned exit code $($process.ExitCode)." }
  if (!(Test-Path -LiteralPath $appExe -PathType Leaf)) { throw "Installed executable not found." }
  if (!(Test-Path -LiteralPath $native -PathType Leaf)) { throw "Installed native engine not found." }
  Test-InstalledRuntime
  if ($RequireQpdf) {
    $qpdf = Join-Path (Split-Path -Parent $native) 'qpdf/bin/qpdf.exe'
    if (!(Test-Path -LiteralPath $qpdf -PathType Leaf)) { throw 'Installed encryption runtime missing.' }
    $version = (& $qpdf --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '(?m)^qpdf version 12\.4\.3\s*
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
) { throw 'Installed QPDF runtime version or launch mismatch.' }
    $results.qpdfVersion = ($version -split "`r?`n")[0]
    $results.qpdfVerified = $true
  }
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
