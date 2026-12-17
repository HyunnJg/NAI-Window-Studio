$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Run the installer check on a disposable Windows runner.'
}
if (Test-Path -LiteralPath (Join-Path $env:APPDATA 'SDStudio-HyunnJg')) {
    throw 'Expected a fresh application profile'
}

function Install-PerUser([string]$setup, [string]$executableName = 'sdstudio-hyunnjg.exe') {
    $process = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "Installer failed ($($process.ExitCode))" }
    $apps = @(Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs') -File -Recurse -Filter $executableName)
    if ($apps.Count -ne 1) { throw 'Expected one installed application' }
    return $apps[0].FullName
}

function Get-ReleaseInstaller([string]$version, [string]$sha256, [string]$product = 'SDStudio') {
    $asset = "$product-Setup-$version-win-x64.exe"
    $setup = Join-Path $env:RUNNER_TEMP $asset
    Invoke-WebRequest -Uri "https://github.com/HyunnJg/NAI-Window-Studio/releases/download/v$version/$asset" -OutFile $setup
    if ((Get-FileHash -LiteralPath $setup).Hash -ne $sha256) { throw "Published $version installer checksum mismatch" }
    return $setup
}

$migrationVersion = '3.1.12-rc.5'
$baselineVersion = '3.1.26'
$candidateVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
if ($candidateVersion -eq $baselineVersion) { throw 'The candidate must have a different version from the published baseline' }
$env:SDSTUDIO_TEST_RELEASE_VERSION = $baselineVersion
$migration = Get-ReleaseInstaller $migrationVersion '69a1a5ad28df18a1b2d57ef159c331258122009f1eb554c358c868ee88b86662'
$bridge = Get-ReleaseInstaller '3.1.12-rc.6' '379360e773e2b4f69b1791b152b49a9d2db8cc8377e77dd65e849e76b93ec0ed'
$baseline = Get-ReleaseInstaller $baselineVersion '403de6146154ad6ce61b70a1d99096ccfc83795c056377be4f8214c2d60ee282' 'NAI-Window-Studio'
$env:SDSTUDIO_TEST_MIGRATION_VERSION = $migrationVersion
$candidate = @(Get-ChildItem -LiteralPath 'release/build/candidate' -Filter '* Setup *.exe' -File)
if ($candidate.Count -ne 1) { throw 'Expected one candidate installer' }
$build = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).build
$defaultDirectory = Join-Path $env:LOCALAPPDATA 'Programs/sdstudio-hyunnjg'
if (Test-Path -LiteralPath $defaultDirectory) { throw 'First-install preview requires a clean installation directory' }
& ./.erb/scripts/windows-installer-wizard.ps1 -Setup $candidate[0].FullName -InstallDirectory $defaultDirectory -PreviewFirstInstall
$before = Install-PerUser $migration
node .erb/scripts/installed-update-probe.cjs $before seed-release
$legacyRoot = Join-Path $env:APPDATA 'SDStudio-HyunnJg/SDStudio'
$legacyFiles = @(
    (Join-Path $legacyRoot 'projects/ReleaseFixture.json')
    (Join-Path $legacyRoot 'outs/ReleaseFixture/기쁨/pick.png')
    (Join-Path $legacyRoot 'outs/ReleaseFixture/기쁨/unpicked.png')
    (Join-Path $legacyRoot 'outs/ReleaseFixture/저녁/dusk.png')
    (Join-Path $legacyRoot 'vibes/ReleaseFixture/source.png')
    (Join-Path $legacyRoot 'vibes/ReleaseFixture/mask.png')
)
$originals = Get-FileHash -Algorithm SHA256 -LiteralPath $legacyFiles
if ((Install-PerUser $bridge) -ne $before) { throw 'Published rc.6 installation path changed' }
$baselineExe = Install-PerUser $baseline 'NAI Window Studio.exe'
if ((Split-Path -Parent $baselineExe) -ne (Split-Path -Parent $before)) { throw "Published $baselineVersion installation directory changed" }
node .erb/scripts/installed-update-probe.cjs $baselineExe copy-release
function Test-ApprovedUpdate([string]$exe, [string]$installer, [string]$expectedVersion, [switch]$Forward) {
    $extra = @()
    if ($Forward) { $extra = @($expectedVersion) }
    node -r ts-node/register/transpile-only .erb/scripts/approved-update-probe.cjs $exe $installer @extra
    $deadline = [datetime]::UtcNow.AddMinutes(3)
    do {
        Start-Sleep -Milliseconds 750
        $restarted = @(Get-Process -Name 'NAI Window Studio' -ErrorAction SilentlyContinue | Where-Object {
            $_.Path -eq $exe -and $_.MainWindowHandle -ne [IntPtr]::Zero
        })
    } until ($restarted.Count -or [datetime]::UtcNow -ge $deadline)
    if ($restarted.Count -ne 1 -or (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -notin @($expectedVersion, ($expectedVersion + '.0'))) {
        throw 'Automatic update did not restart the expected candidate in the original directory'
    }
    Start-Sleep -Seconds 3
    if (!$restarted[0].CloseMainWindow() -or !$restarted[0].WaitForExit(30000)) { throw 'Updated window did not close' }
    Write-Output 'Verified the signed test update and restart in the existing per-user location.'
}

# Only test an in-app upgrade from an installation which trusts the same key.
$previousKey = (Get-Content -Raw -LiteralPath 'release/build/update-baseline/src/main/updatePublicKey.json' | ConvertFrom-Json).spki
$currentKey = (Get-Content -Raw -LiteralPath 'src/main/updatePublicKey.json' | ConvertFrom-Json).spki
if (!$previousKey -or !$currentKey) { throw 'Missing update public key' }
$rotation = $previousKey -cne $currentKey
if ($candidateVersion -eq '3.1.27' -and $rotation) { throw '3.1.27 must trust the 3.1.26 update key' }
if ($rotation) {
    & ./.erb/scripts/windows-installer-wizard.ps1 -Setup $candidate[0].FullName -InstallDirectory (Split-Path -Parent $before)
    Write-Output "Verified manual key transition from $baselineVersion to $candidateVersion."
} else {
    Test-ApprovedUpdate $baselineExe $candidate[0].FullName $candidateVersion
}
$after = Join-Path (Split-Path -Parent $before) ($build.win.executableName + '.exe')
if (!(Test-Path -LiteralPath $after)) { throw 'Renamed executable missing from the existing installation directory' }
if (!(Test-Path -LiteralPath (Join-Path (Split-Path -Parent $after) 'resources/StudioUpdate.exe'))) { throw 'Update helper missing from installed candidate' }
$setupInfo = $candidate[0].VersionInfo
$appInfo = (Get-Item -LiteralPath $after).VersionInfo
$description = (Get-Content -Raw -LiteralPath 'release/app/package.json' | ConvertFrom-Json).description
if ($setupInfo.FileDescription -ne $description -or $setupInfo.ProductName -ne $build.productName -or
    $appInfo.ProductName -ne $build.productName -or $setupInfo.LegalCopyright -ne $build.copyright -or
    $appInfo.LegalCopyright -ne $build.copyright) { throw 'Windows file properties differ from the product metadata' }
& ./.erb/scripts/windows-start-menu-check.ps1 -Executable $after
node .erb/scripts/installed-update-probe.cjs $after open-release
$env:SDSTUDIO_USER_DATA_DIR = Join-Path $env:RUNNER_TEMP 'fresh-restored-workspace'
node .erb/scripts/installed-update-probe.cjs $after restore-release
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation
if ($LASTEXITCODE -ne 0) { throw "Installed tag completion and generation smoke failed" }
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-trash
if ($LASTEXITCODE -ne 0) { throw "Installed cleanup and filtered ZIP verification failed" }
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-shot-preview
if ($LASTEXITCODE -ne 0) { throw "Offline shot preview verification failed" }
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-wildcard
if ($LASTEXITCODE -ne 0) { throw "Installed wildcard verification failed" }
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-card-batch
if ($LASTEXITCODE -ne 0) { throw "Installed card batch verification failed" }
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-mcp
if ($LASTEXITCODE -ne 0) { throw "Installed MCP verification failed" }
foreach ($language in 'ko','en','ja') {
    node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) "generation-skill-$language"
    if ($LASTEXITCODE -ne 0) { throw "Installed skill review failed for $language" }
}
# Keep synthetic Vibe keys, threads and failed-shot tests separate from the restored project.
$env:SDSTUDIO_VIBE_PROFILE = Join-Path $env:RUNNER_TEMP ('studio-vibe-' + [guid]::NewGuid())
foreach ($phase in 'recipe','recipe-reopen','errors') {
    node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) "generation-$phase"
    if ($LASTEXITCODE -ne 0) { throw "Installed $phase verification failed" }
}
Write-Output 'Verified Vibe review, original comparison, saved threads, unconfirmed response on restart and retry cancellation.'
$backups = @(Get-ChildItem -LiteralPath (Join-Path $env:RUNNER_TEMP 'installed-workspace-backup') -Directory)
if ($backups.Count -ne 1) { throw 'Expected one upgrade fixture backup' }
$env:SDSTUDIO_FLOW_BACKUP = $backups[0].FullName
$env:SDSTUDIO_FLOW_PROFILE = Join-Path $env:RUNNER_TEMP ('studio-flow-' + [guid]::NewGuid())
foreach ($phase in 'mask-assist','inpaint','release-flow','release-reopen') {
    node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) "generation-$phase"
    if ($LASTEXITCODE -ne 0) { throw "Installed $phase verification failed" }
}
Write-Output "Verified projects, saved recipes, preview and mask selection after upgrading from $baselineVersion to $candidateVersion."
if ($rotation) {
    # Build an unpublished higher patch on this disposable runner only. No upload step follows.
    $v = [version]$candidateVersion
    $next = "$($v.Major).$($v.Minor).$($v.Build + 1)"
    npm run build
    node node_modules/electron-builder/cli.js --win nsis --x64 --publish never "-c.extraMetadata.version=$next" "-c.directories.output=release/build/forward"
    $fixture = @(Get-ChildItem -LiteralPath 'release/build/forward' -File -Filter '* Setup *.exe')
    if ($fixture.Count -ne 1 -or $fixture[0].VersionInfo.ProductVersion -notin @($next, ($next + '.0'))) {
        throw 'Missing or incorrectly versioned forward test installer'
    }
    Test-ApprovedUpdate $after $fixture[0].FullName $next -Forward
} else {
    & ./.erb/scripts/windows-installer-wizard.ps1 -Setup $candidate[0].FullName -InstallDirectory (Split-Path -Parent $before)
}
foreach ($original in $originals) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $original.Path).Hash -ne $original.Hash) {
        throw "Legacy fixture changed during update: $($original.Path)"
    }
}
Write-Output 'Verified V3 session with prompt library, picked and unpicked PNGs, inpainting source and mask after updating and reopening the workspace.'
Write-Output "Verified installer SHA-256 $((Get-FileHash -LiteralPath $candidate[0].FullName).Hash)"
