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

function Get-ReleaseInstaller([string]$version, [string]$sha256) {
    $asset = "SDStudio-Setup-$version-win-x64.exe"
    $setup = Join-Path $env:RUNNER_TEMP $asset
    Invoke-WebRequest -Uri "https://github.com/HyunnJg/SDStudio/releases/download/v$version/$asset" -OutFile $setup
    if ((Get-FileHash -LiteralPath $setup).Hash -ne $sha256) { throw "Published $version installer checksum mismatch" }
    return $setup
}

$migrationVersion = '3.1.12-rc.5'
$baselineVersion = '3.1.15'
$candidateVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
if ($candidateVersion -eq $baselineVersion) { throw 'The candidate must have a different version from the published baseline' }
$env:SDSTUDIO_TEST_RELEASE_VERSION = $baselineVersion
$migration = Get-ReleaseInstaller $migrationVersion '69a1a5ad28df18a1b2d57ef159c331258122009f1eb554c358c868ee88b86662'
$bridge = Get-ReleaseInstaller '3.1.12-rc.6' '379360e773e2b4f69b1791b152b49a9d2db8cc8377e77dd65e849e76b93ec0ed'
$baseline = Get-ReleaseInstaller $baselineVersion '084d922b1cb7c35d975ddf0457d46170adcd896018792d44324c824642d7d176'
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
if ((Install-PerUser $baseline) -ne $before) { throw "Published $baselineVersion installation path changed" }
node .erb/scripts/installed-update-probe.cjs $before copy-release
& ./.erb/scripts/windows-installer-wizard.ps1 -Setup $candidate[0].FullName -InstallDirectory (Split-Path -Parent $before)
$after = Join-Path (Split-Path -Parent $before) ($build.win.executableName + '.exe')
if (!(Test-Path -LiteralPath $after)) { throw 'Renamed executable missing from the existing installation directory' }
$setupInfo = $candidate[0].VersionInfo
$appInfo = (Get-Item -LiteralPath $after).VersionInfo
$description = (Get-Content -Raw -LiteralPath 'release/app/package.json' | ConvertFrom-Json).description
if ($setupInfo.FileDescription -ne $description -or $setupInfo.ProductName -ne $build.productName -or
    $appInfo.ProductName -ne $build.productName -or $setupInfo.LegalCopyright -ne $build.copyright -or
    $appInfo.LegalCopyright -ne $build.copyright) { throw 'Windows file properties differ from the product metadata' }
$installedIcon = Join-Path (Split-Path -Parent $after) 'resources/assets/icon.ico'
if ((Get-FileHash -LiteralPath $installedIcon).Hash -ne (Get-FileHash -LiteralPath 'assets/icon.ico').Hash) { throw 'Installed window icon differs from the app icon' }
$startMenu = [Environment]::GetFolderPath('Programs')
$shell = New-Object -ComObject Shell.Application
$shortcuts = New-Object -ComObject WScript.Shell
$links = @(Get-ChildItem -LiteralPath $startMenu -Recurse -File -Filter ($build.productName + '.lnk') | Where-Object {
    $link = $shell.Namespace($_.DirectoryName).ParseName($_.Name)
    $shortcut = $shortcuts.CreateShortcut($_.FullName)
    $shortcut.TargetPath -eq $after -and
        ($shortcut.IconLocation -replace ',\s*0$','').Trim('"') -eq $installedIcon -and
        $link.ExtendedProperty('System.AppUserModel.ID') -eq 'io.github.hyunnjg.sdstudio'
})
if ($links.Count -lt 1) { throw 'Start menu shortcut does not identify the installed workspace' }
node .erb/scripts/installed-update-probe.cjs $after open-release
$env:SDSTUDIO_USER_DATA_DIR = Join-Path $env:RUNNER_TEMP 'fresh-restored-workspace'
node .erb/scripts/installed-update-probe.cjs $after restore-release
node .erb/scripts/smoke-package.cjs (Split-Path -Parent $after) generation-wildcard
foreach ($original in $originals) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $original.Path).Hash -ne $original.Hash) {
        throw "Legacy fixture changed during update: $($original.Path)"
    }
}
Write-Output 'Verified V3 session with prompt library, picked and unpicked PNGs, inpainting source and mask after updating and reopening the workspace.'
Write-Output "Verified installer SHA-256 $((Get-FileHash -LiteralPath $candidate[0].FullName).Hash)"
