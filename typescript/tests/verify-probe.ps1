# For the isolated DeviceProbe package. The process under test owns both dialogs.
param([string]$Package = (Join-Path $PSScriptRoot '../target/probe-windows/tests'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$testDir = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot ('../target/probe-' + [guid]::NewGuid().ToString('N')))
$dir = New-Item -ItemType Directory -Path (Join-Path $testDir.FullName 'app')
Copy-Item -LiteralPath "$Package/nsh" -Destination $dir.FullName -Recurse
Copy-Item -LiteralPath "$PSScriptRoot/../../rust/windows/target/release/dewdrop.exe" -Destination $dir.FullName
$info = Get-Content "$dir/nsh/app.json" -Raw | ConvertFrom-Json
if (!$info.id.EndsWith('.storageprobe')) { throw 'Only the storage probe may run this test.' }
$selected = Join-Path $testDir.FullName 'sample.dewdrop'
$report = Join-Path $dir.FullName 'probe.txt'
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
        $controls = $dialog.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
        $edit = $controls | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $_.Current.AutomationId -in '1148','1001' } | Select-Object -Last 1
        $button = $controls | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.AutomationId -eq '1' } | Select-Object -First 1
        if ($edit -and $button) {
            $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($file)
            $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            return $true
        }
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
        $deadline = [datetime]::UtcNow.AddSeconds(60)
        do {
            Start-Sleep -Milliseconds 350
            $observed = if (Test-Path $report) { [IO.File]::ReadAllText($report) } else { '' }
            $process.Refresh()
            if ($process.HasExited -or "$observed".StartsWith('FAILED')) { break }
            if ($observed -eq $expected -and $process.MainWindowHandle -ne 0) { break }
            if (!$submitted -and $options.ArgumentList) {
                $submitted = Submit-DewdropFileDialog $process.Id $selected
            }
        } while ([datetime]::UtcNow -lt $deadline)
        if ($observed -ne $expected) { throw "Expected $expected, observed $observed for process $($process.Id)" }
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
