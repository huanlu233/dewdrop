# For the isolated DeviceProbe package. The process under test owns both dialogs.
param([string]$Package = (Join-Path $PSScriptRoot '../build/stage/probe/dewdrop'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
# Load standard Win32 control providers before inspecting the first NSH window.
Add-Type -AssemblyName UIAutomationClientSideProviders
$providers = [UIAutomationClientsideProviders.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
try { [Windows.Automation.ClientSettings]::RegisterClientSideProviders($providers) }
catch [NullReferenceException] {
    # PowerShell 7.7 can fail while loading the default UIA proxies on first use.
    [Windows.Automation.ClientSettings]::RegisterClientSideProviders($providers)
}
$tests = [IO.Directory]::CreateDirectory("$PSScriptRoot/../build/tests").FullName
$testDir = New-Item -ItemType Directory -Path (Join-Path $tests ('probe-' + [guid]::NewGuid().ToString('N')))
$dir = New-Item -ItemType Directory -Path (Join-Path $testDir.FullName 'app')
Copy-Item -LiteralPath "$Package/nsh" -Destination $dir.FullName -Recurse
Copy-Item -LiteralPath "$Package/dewdrop.exe" -Destination $dir.FullName
$info = Get-Content "$dir/nsh/app.json" -Raw | ConvertFrom-Json
if (!$info.id.EndsWith('.storageprobe')) { throw 'Only the storage probe may run this test.' }
$info.id = "com.example.dewdrop.test$([guid]::NewGuid().ToString('N')).storageprobe"
[IO.File]::WriteAllText("$dir/nsh/app.json", ($info | ConvertTo-Json -Compress))
$selected = Join-Path $testDir.FullName 'sample.dewdrop'
# Read the rendered result instead of granting the app arbitrary filesystem access.
function Get-DewdropResult($process) {
    $handle = $process.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return '' }
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    if (!$window -or $window.Current.ProcessId -ne $process.Id) { return '' }
    $controls = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    foreach ($control in $controls) {
        $value = $control.Current.Name
        if ($value -cmatch '^(ROLLBACK_OK|REOPEN_OK|TURN_OK|SAVE_OK|READ_OK|READ_FAILED|CANCELLED|FAILED .*)$') { return $value }
    }
    return ''
}
Write-Output $dir.FullName
function Submit-DewdropFileDialog([int]$processId, [string]$file) {
    $root = [Windows.Automation.AutomationElement]::RootElement
    $byProcess = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$processId)
    $windows = $root.FindAll([Windows.Automation.TreeScope]::Children,$byProcess)
    # UI Automation can expose an owned dialog under the now-visible probe window.
    $byClass = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty,'#32770')
    foreach ($window in $windows) {
        $dialog = $window.FindFirst([Windows.Automation.TreeScope]::Subtree,$byClass)
        if (!$dialog -or $dialog.Current.ProcessId -ne $processId) { continue }
        $controls = $dialog.FindAll([Windows.Automation.TreeScope]::Descendants, $byProcess)
        $edit = $button = $null
        foreach ($control in $controls) {
            $item = $control.Current
            if ($item.ControlType -eq [Windows.Automation.ControlType]::Edit -and $item.AutomationId -in '1148','1001') {
                $edit = $control
            }
            if ($item.ControlType -eq [Windows.Automation.ControlType]::Button -and $item.AutomationId -eq '1') {
                $button = $control
            }
        }
        if (!$edit -or !$button) { continue }
        $value = $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
        $value.SetValue($file)
        if ($value.Current.Value -cne $file) { throw 'Unexpected file dialog selection' }
        $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        return $true
    }
    return $false
}

foreach ($expected in 'ROLLBACK_OK','REOPEN_OK','TURN_OK','SAVE_OK','READ_OK') {
    $options = @{ FilePath="$dir/dewdrop.exe"; WorkingDirectory=$testDir.FullName; PassThru=$true; WindowStyle='Normal' }
    if ($expected -eq 'SAVE_OK') { $options.ArgumentList='--save' }
    if ($expected -eq 'READ_OK') { $options.ArgumentList='--read' }
    $submitted = $false
    $process = Start-Process @options
    try {
        $deadline = [datetime]::UtcNow.AddSeconds(45)
        do {
            Start-Sleep -Milliseconds 350
            $process.Refresh()
            if ($process.HasExited) { throw "Probe exited early ($($process.ExitCode))" }
            if (!$submitted -and $options.ArgumentList) {
                $submitted = Submit-DewdropFileDialog $process.Id $selected
                if ($submitted) { continue }
            }
            $observed = Get-DewdropResult $process
            if ($observed -match 'FAILED|CANCELLED') { break }
            if ($observed -eq $expected -and $process.MainWindowHandle -ne 0) { break }
        } while ([datetime]::UtcNow -lt $deadline)
        if ($observed -ne $expected) { throw "Expected $expected, observed $observed for process $($process.Id) (dialog submitted: $submitted)" }
        if ($process.HasExited) { throw "Probe exited early ($($process.ExitCode))" }
        if (!$process.CloseMainWindow()) { throw "No closable probe window after $observed" }
        if (!$process.WaitForExit(10000)) { throw "Probe still running after closing $observed" }
        if ($process.ExitCode -ne 0) { throw "Probe exited with $($process.ExitCode) after $observed" }
        Write-Output $observed
    } finally {
        if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    }
}
if (!(Test-Path $selected) -or !(Test-Path "$dir/dewdrop.sqlite3") -or (Test-Path "$testDir/dewdrop.sqlite3")) {
    throw "Unexpected file locations"
}
if ($testDir.Parent.FullName -eq $tests -and $testDir.Name -match '^probe-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $testDir.FullName -Recurse -Force
}
