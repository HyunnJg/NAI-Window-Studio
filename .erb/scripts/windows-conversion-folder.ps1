# Drive only the folder picker belonging to this installed app.
param([Parameter(Mandatory)][int]$AppProcessId, [Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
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
    [DllImport("user32")] private static extern bool EnumWindows(Visit callback, IntPtr arg);
    [DllImport("user32")] private static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32")] private static extern bool EnumThreadWindows(uint threadId, Visit callback, IntPtr arg);
    public static IntPtr Find(uint pid) {
        IntPtr found = IntPtr.Zero;
        Visit visit = (h, unused) => {
            var kind = new StringBuilder(64);
            GetClassName(h, kind, kind.Capacity);
            if (kind.ToString() != "#32770") return true;
            for (var owner = h; owner != IntPtr.Zero; owner = GetWindow(owner, 4)) {
                uint processId; GetWindowThreadProcessId(owner, out processId);
                if (processId != pid) continue;
                if (Control(h, 1152, "Edit") != IntPtr.Zero && Control(h, 1, "Button") != IntPtr.Zero) {
                    found = h; return false;
                }
                break;
            }
            return true;
        };
        foreach (System.Diagnostics.ProcessThread thread in System.Diagnostics.Process.GetProcessById((int)pid).Threads) {
            EnumThreadWindows((uint)thread.Id, visit, IntPtr.Zero);
            if (found != IntPtr.Zero) return found;
        }
        EnumWindows(visit, IntPtr.Zero);
        return found;
    }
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
$deadline = [DateTime]::UtcNow.AddSeconds(35)
do {
    $handle = [FolderPicker]::Find($AppProcessId)
    if ($handle -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 200
} until ([DateTime]::UtcNow -gt $deadline)
if ($handle -eq [IntPtr]::Zero) { throw "Folder picker missing for installed app pid $AppProcessId" }
$edit = [FolderPicker]::Control($handle, 1152, 'Edit')
$select = [FolderPicker]::Control($handle, 1, 'Button')
# WM_SETTEXT and BM_CLICK on the process-owned dialog, independent of focus and OS language.
if ([FolderPicker]::SendMessage($edit, 0x000c, 0, (Resolve-Path -LiteralPath $Destination).Path) -eq [IntPtr]::Zero) { throw 'Could not enter the folder' }
if (![FolderPicker]::PostMessage($select, 0x00f5, 0, 0)) { throw 'Could not confirm the folder' }
