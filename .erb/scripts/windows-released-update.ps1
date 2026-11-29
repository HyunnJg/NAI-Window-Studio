$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Run the installer check on a disposable Windows runner.'
}
if (Test-Path -LiteralPath (Join-Path $env:APPDATA 'SDStudio-HyunnJg')) {
    throw 'Expected a fresh application profile'
}

function Install-PerUser([string]$setup) {
    $process = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "Installer failed ($($process.ExitCode))" }
    $apps = @(Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs') -File -Recurse -Filter 'sdstudio-hyunnjg.exe')
    if ($apps.Count -ne 1) { throw 'Expected one installed application' }
    return $apps[0].FullName
}

$baseline = Join-Path $env:RUNNER_TEMP 'SDStudio-Setup-3.1.12-rc.2-win-x64.exe'
Invoke-WebRequest -Uri 'https://github.com/HyunnJg/SDStudio/releases/download/v3.1.12-rc.2/SDStudio-Setup-3.1.12-rc.2-win-x64.exe' -OutFile $baseline
if ((Get-FileHash -LiteralPath $baseline).Hash -ne '6e7ec0c818491ac74a861db80a9955993ba02c941a090617aa6f6ee5add06abc') {
    throw 'Published rc.2 installer checksum mismatch'
}
$candidate = @(Get-ChildItem -LiteralPath 'release/build/candidate' -Filter '* Setup *.exe' -File)
if ($candidate.Count -ne 1) { throw 'Expected one candidate installer' }
$before = Install-PerUser $baseline
node .erb/scripts/installed-update-probe.cjs $before seed-release
$after = Install-PerUser $candidate[0].FullName
if ($after -ne $before) { throw 'Candidate installed in a different directory' }
node .erb/scripts/installed-update-probe.cjs $after open-release
Write-Output "Verified installer SHA-256 $((Get-FileHash -LiteralPath $candidate[0].FullName).Hash)"
