# Interact only with controls belonging to the candidate NSIS installer on a disposable runner.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$InstallDirectory)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires a disposable Windows runner' }
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Wizard {
    private delegate bool Callback(IntPtr handle, IntPtr parameter);
    [DllImport("user32")] private static extern bool EnumChildWindows(IntPtr parent, Callback callback, IntPtr parameter);
    [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32")] public static extern bool IsWindowEnabled(IntPtr handle);
    [DllImport("user32")] public static extern int GetDlgCtrlID(IntPtr handle);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static IntPtr[] Controls(IntPtr parent) {
        var list = new List<IntPtr>();
        EnumChildWindows(parent, (handle, unused) => { if (IsWindowVisible(handle)) list.Add(handle); return true; }, IntPtr.Zero);
        return list.ToArray();
    }
    public static string Text(IntPtr handle) {
        var value = new StringBuilder(1024);
        IntPtr result;
        SendMessageTimeout(handle, 0x000d, (IntPtr)value.Capacity, value, 2, 1500, out result);
        return value.ToString();
    }
}
'@
$process = Start-Process -FilePath $Setup -ArgumentList '/currentuser' -PassThru
$deadline = [datetime]::UtcNow.AddMinutes(4)
$sawDirectory = $false
$sawFinish = $false
try {
    while (!$process.HasExited -and [datetime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 300
        $process.Refresh()
        if ($process.HasExited -or $process.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $advance = [IntPtr]::Zero
        foreach ($control in [Wizard]::Controls($process.MainWindowHandle)) {
            if (![Wizard]::IsWindowEnabled($control)) { continue }
            $id = [Wizard]::GetDlgCtrlID($control)
            if ($id -eq 1019 -and [Wizard]::Text($control).TrimEnd('\') -eq $InstallDirectory.TrimEnd('\')) { $sawDirectory = $true }
            if ($id -eq 1) { $advance = $control }
            if ([Wizard]::Text($control).Replace('&','') -match '^(Run |.*실행\s*$)') {
                # BM_GETCHECK, BM_CLICK: leave the app closed until the project upgrade probe opens it.
                if ([Wizard]::SendMessage($control, 0xf0, 0, 0).ToInt32() -eq 1) {
                    [void][Wizard]::SendMessage($control, 0xf5, 0, 0)
                }
            }
        }
        if ($advance -eq [IntPtr]::Zero) { continue }
        $step = [Wizard]::Text($advance).Replace('&', '').Trim()
        if ($step -notmatch '^(Next\s*>?|Install|Finish|다음\s*>?|설치|마침)$') { continue }
        if ($step -match '^(Install|설치)$' -and !$sawDirectory) { throw 'Install offered before displaying the existing installation path' }
        $sawFinish = $step -match '^(Finish|마침)$'
        [void][Wizard]::PostMessage($advance, 0xf5, 0, 0)
        if ($sawFinish) { break }
    }
    if (!$sawDirectory -or !$sawFinish) { throw "Wizard incomplete: directory=$sawDirectory finish=$sawFinish" }
    if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0) { throw 'Installer did not exit successfully after Finish' }
    Write-Output 'Verified the existing destination field and the completed installation page.'
} finally {
    if (!$process.HasExited) { $process.Kill() }
}
