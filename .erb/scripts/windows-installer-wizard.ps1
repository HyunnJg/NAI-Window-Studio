# Exercise the visible upgrade on the disposable runner with Windows PowerShell's UI Automation assemblies.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$InstallDirectory)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires a disposable Windows runner' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$process = Start-Process -FilePath $Setup -ArgumentList '/currentuser' -PassThru
$deadline = [datetime]::UtcNow.AddMinutes(4)
$sawDirectory = $false
$sawFinish = $false
try {
    while (!$process.HasExited -and [datetime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 300
        $process.Refresh()
        if ($process.HasExited -or $process.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $advance = $null
        foreach ($control in $controls) {
            if ($control.Current.IsOffscreen -or !$control.Current.IsEnabled) { continue }
            $name = $control.Current.Name.Replace('&', '').Trim()
            switch ($control.Current.ControlType.ProgrammaticName) {
                'ControlType.Edit' {
                    $value = $control.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
                    if ($value.TrimEnd('\') -eq $InstallDirectory.TrimEnd('\')) { $sawDirectory = $true }
                }
                'ControlType.CheckBox' {
                    if ($name -match '^Run ') {
                        $toggle = $control.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
                        if ($toggle.Current.ToggleState -eq 'On') { $toggle.Toggle() }
                    }
                }
                'ControlType.Button' {
                    if ($name -match '^(Next\s*>?|Install|Finish)$') { $advance = $control }
                }
            }
        }
        if (!$advance) { continue }
        $step = $advance.Current.Name.Replace('&', '').Trim()
        if ($step -eq 'Install' -and !$sawDirectory) { throw 'Install offered before displaying the existing installation path' }
        if ($step -eq 'Finish') { $sawFinish = $true }
        $advance.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        if ($sawFinish) { break }
    }
    if (!$sawDirectory -or !$sawFinish) { throw "Wizard incomplete: directory=$sawDirectory finish=$sawFinish" }
    if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0) { throw 'Installer did not exit successfully after Finish' }
    Write-Output 'Verified the existing destination field and the completed installation page.'
} finally {
    if (!$process.HasExited) { $process.Kill() }
}
