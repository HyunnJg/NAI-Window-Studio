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

$baselineVersion = '3.1.12-rc.3'
$candidateVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
if ($candidateVersion -eq $baselineVersion) { throw 'The candidate must have a different version from the published baseline' }
$env:SDSTUDIO_TEST_RELEASE_VERSION = $baselineVersion
$assetName = "SDStudio-Setup-$baselineVersion-win-x64.exe"
$baseline = Join-Path $env:RUNNER_TEMP $assetName
Invoke-WebRequest -Uri "https://github.com/HyunnJg/SDStudio/releases/download/v$baselineVersion/$assetName" -OutFile $baseline
if ((Get-FileHash -LiteralPath $baseline).Hash -ne '041c50b71c9ed800e7e4b8178c036e856b9a2f0d6c4fe30ed7b2edeed617f387') {
    throw "Published $baselineVersion installer checksum mismatch"
}
$candidate = @(Get-ChildItem -LiteralPath 'release/build/candidate' -Filter '* Setup *.exe' -File)
if ($candidate.Count -ne 1) { throw 'Expected one candidate installer' }
$before = Install-PerUser $baseline
node .erb/scripts/installed-update-probe.cjs $before seed-release
$after = Install-PerUser $candidate[0].FullName
if ($after -ne $before) { throw 'Candidate installed in a different directory' }
node .erb/scripts/installed-update-probe.cjs $after open-release
Write-Output "Verified installer SHA-256 $((Get-FileHash -LiteralPath $candidate[0].FullName).Hash)"
