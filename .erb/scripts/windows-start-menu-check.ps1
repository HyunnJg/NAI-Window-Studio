param(
    [Parameter(Mandatory)][string]$Executable,
    [ValidateSet('InstalledIco', 'Executable')][string]$ShortcutIcon = 'InstalledIco'
)
$ErrorActionPreference = 'Stop'
$build = (Get-Content -LiteralPath 'package.json' -Encoding UTF8 -Raw | ConvertFrom-Json).build
$installedIcon = Join-Path (Split-Path -Parent $Executable) 'resources/assets/icon.ico'
$expectedLocation = if ($ShortcutIcon -eq 'Executable') { $Executable } else { $installedIcon }
if ((Get-FileHash -LiteralPath $installedIcon).Hash -ne (Get-FileHash -LiteralPath 'assets/icon.ico').Hash) { throw 'Installed window icon differs from the app icon' }
$startMenu = [Environment]::GetFolderPath('Programs')
$shell = New-Object -ComObject Shell.Application
$shortcuts = New-Object -ComObject WScript.Shell
$links = @(Get-ChildItem -LiteralPath $startMenu -Recurse -File -Filter ($build.productName + '.lnk') | Where-Object {
    $link = $shell.Namespace($_.DirectoryName).ParseName($_.Name)
    $shortcut = $shortcuts.CreateShortcut($_.FullName)
    $shortcut.TargetPath -eq $Executable -and
        ($shortcut.IconLocation -replace ',\s*0$','').Trim('"') -eq $expectedLocation -and
        $link.ExtendedProperty('System.AppUserModel.ID') -eq $build.appId
})
if ($links.Count -ne 1) { throw "Expected one current-user Studio shortcut with the installed EXE, app ID and $ShortcutIcon icon at index 0; found $($links.Count)" }
$shortcutPath = $links[0].FullName

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class StudioShellIcon {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct FileInfo {
        public IntPtr icon;
        public int iconIndex;
        public uint attributes;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string type;
    }
    [DllImport("shell32", CharSet = CharSet.Unicode, EntryPoint = "SHGetFileInfoW", ExactSpelling = true)]
    public static extern IntPtr GetInfo(string path, uint attributes, out FileInfo info, uint size, uint flags);
    [DllImport("user32", CharSet = CharSet.Unicode, EntryPoint = "LoadImageW", ExactSpelling = true)]
    public static extern IntPtr LoadImage(IntPtr instance, string file, uint type, int width, int height, uint flags);
    [DllImport("user32", SetLastError = true)]
    public static extern bool DestroyIcon(IntPtr icon);
}
'@
foreach ($sizeFlag in @(0,1)) {
    $info = New-Object StudioShellIcon+FileInfo
    $length = [Runtime.InteropServices.Marshal]::SizeOf($info)
    $handle = [StudioShellIcon]::GetInfo($shortcutPath, 0, [ref]$info, $length, (0x100 -bor $sizeFlag))
    if ($handle -eq [IntPtr]::Zero -or $info.icon -eq [IntPtr]::Zero) { throw 'Windows Shell returned no shortcut icon' }
    $actual = $expected = $null
    $expectedHandle = [IntPtr]::Zero
    try {
        $actual = [Drawing.Icon]::FromHandle($info.icon).ToBitmap()
        # Load the matching frame through Windows. .NET Framework's Icon.ToBitmap()
        # can misread the PNG-compressed frames from a multi-size ICO on PowerShell 5.1.
        $expectedHandle = [StudioShellIcon]::LoadImage([IntPtr]::Zero, $installedIcon, 1, $actual.Width, $actual.Height, 0x10) # IMAGE_ICON, LR_LOADFROMFILE
        if ($expectedHandle -eq [IntPtr]::Zero) { throw "Could not load the product ICO at $($actual.Width) pixels" }
        $expected = [Drawing.Icon]::FromHandle($expectedHandle).ToBitmap()
        $equal = 0
        $compared = 0
        for ($y = 0; $y -lt $actual.Height; $y++) {
            for ($x = 0; $x -lt $actual.Width; $x++) {
                # The Windows shortcut arrow can cover the lower-left corner.
                if ($x -lt $actual.Width/2 -and $y -ge $actual.Height/2) { continue }
                $a = $actual.GetPixel($x,$y)
                $b = $expected.GetPixel($x,$y)
                if ($a.A -eq 0 -and $b.A -eq 0) { continue }
                $compared++
                # HICON conversion premultiplies alpha. Allow rounding at soft edges.
                $delta = [Math]::Abs([int]$a.A - [int]$b.A)
                foreach ($channel in @('R','G','B')) {
                    $channelDelta = [Math]::Abs(($a.$channel * $a.A - $b.$channel * $b.A) / 255.0)
                    $delta = [Math]::Max([double]$delta, $channelDelta)
                }
                if ($delta -le 4) { $equal++ }
            }
        }
        if ($compared -eq 0 -or $equal / $compared -lt 0.98) {
            throw "Windows Shell returned a different icon at $($actual.Width) pixels ($equal/$compared match)"
        }
        Write-Output "Verified $($actual.Width)px Shell shortcut icon ($equal/$compared pixels match the product ICO)."
    } finally {
        if ($actual) { $actual.Dispose() }
        if ($expected) { $expected.Dispose() }
        if ($expectedHandle -ne [IntPtr]::Zero) { [void][StudioShellIcon]::DestroyIcon($expectedHandle) }
        [void][StudioShellIcon]::DestroyIcon($info.icon)
    }
}
