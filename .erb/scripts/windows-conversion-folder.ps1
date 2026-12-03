# Drive only the folder picker belonging to this installed app.
param([Parameter(Mandatory)][int]$AppProcessId, [Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$automation = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$windowCondition = New-Object System.Windows.Automation.AndCondition(
    (New-Object System.Windows.Automation.PropertyCondition($automation::ProcessIdProperty, $AppProcessId)),
    (New-Object System.Windows.Automation.PropertyCondition($automation::NameProperty, '변환 이미지 저장 폴더')))
$deadline = [DateTime]::UtcNow.AddSeconds(30)
do {
    $picker = $automation::RootElement.FindFirst($scope::Children, $windowCondition)
    if (!$picker) { Start-Sleep -Milliseconds 200 }
} until ($picker -or [DateTime]::UtcNow -gt $deadline)
if (!$picker) { throw 'The installed app did not show the destination picker' }
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FolderPicker {
    private delegate bool Visit(IntPtr hwnd, IntPtr arg);
    [DllImport("user32")] private static extern bool EnumChildWindows(IntPtr parent, Visit callback, IntPtr arg);
    [DllImport("user32")] private static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder text, int size);
    [DllImport("user32", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr arg, string text);
    [DllImport("user32")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
    public static IntPtr Control(IntPtr parent, int id, string kind) {
        IntPtr found = IntPtr.Zero;
        EnumChildWindows(parent, (h, unused) => {
            if (GetDlgCtrlID(h) != id) return true;
            var text = new StringBuilder(64);
            GetClassName(h, text, text.Capacity);
            if (!String.Equals(text.ToString(), kind, StringComparison.OrdinalIgnoreCase)) return true;
            found = h; return false;
        }, IntPtr.Zero);
        return found;
    }
}
"@
$handle = [IntPtr]$picker.Current.NativeWindowHandle
do {
    $edit = [FolderPicker]::Control($handle, 1152, 'Edit')
    $select = [FolderPicker]::Control($handle, 1, 'Button')
    if ($edit -ne [IntPtr]::Zero -and $select -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 200
} until ([DateTime]::UtcNow -gt $deadline)
if ($edit -eq [IntPtr]::Zero -or $select -eq [IntPtr]::Zero) { throw 'Folder field or Select Folder button missing' }
# WM_SETTEXT and BM_CLICK on the process-owned dialog, independent of focus and OS language.
if ([FolderPicker]::SendMessage($edit, 0x000c, 0, (Resolve-Path -LiteralPath $Destination).Path) -eq [IntPtr]::Zero) { throw 'Could not enter the folder' }
if (![FolderPicker]::PostMessage($select, 0x00f5, 0, 0)) { throw 'Could not confirm the folder' }
