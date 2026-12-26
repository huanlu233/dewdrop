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
    foreach ($window in $windows) {
        if ($window.Current.ClassName -ne '#32770') { continue }
        $controls = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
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
    $options = @{ FilePath="$dir/dewdrop.exe"; WorkingDirectory=$testDir.FullName; PassThru=$true; WindowStyle='Hidden' }
    if ($expected -eq 'SAVE_OK') { $options.ArgumentList='--save' }
    if ($expected -eq 'READ_OK') { $options.ArgumentList='--read' }
    $submitted = $false
    $process = Start-Process @options
    try {
        $deadline = [datetime]::UtcNow.AddSeconds(60)
        do {
            Start-Sleep -Milliseconds 350
            $observed = if (Test-Path $report) { [IO.File]::ReadAllText($report) } else { '' }
            if ($observed -eq $expected -or "$observed".StartsWith('FAILED') -or $process.HasExited) { break }
            if (!$submitted -and $options.ArgumentList) {
                $submitted = Submit-DewdropFileDialog $process.Id $selected
            }
        } while ([datetime]::UtcNow -lt $deadline)
        if ($observed -ne $expected) { throw "Expected $expected, observed $observed for process $($process.Id)" }
        Write-Output $observed
    } finally {
        if (!$process.HasExited) {
            if (!$process.CloseMainWindow() -or !$process.WaitForExit(5000)) { $process.Kill(); $process.WaitForExit() }
        }
    }
}
if (!(Test-Path $selected) -or !(Test-Path "$dir/dewdrop.sqlite3") -or (Test-Path "$testDir/dewdrop.sqlite3")) {
    throw "Unexpected file locations"
}
