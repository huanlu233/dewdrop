# Run on an interactive Windows desktop. Only extracted copies with isolated IDs are launched.
param(
    [switch]$Standard,
    [ValidateSet('pkg-desktop','pkg-mobile-preview')]
    [string[]]$Packages = @('pkg-desktop','pkg-mobile-preview')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Find-DewdropControl($window, [string]$label) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $label)
    $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
}

function Wait-DewdropWindow($process) {
    $deadline = [datetime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 100
        $process.Refresh()
        if ($process.HasExited) { throw "Process exited during startup ($($process.ExitCode))" }
        if ($process.MainWindowHandle -eq 0) { continue }
        $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        if ($window -and (Find-DewdropControl $window '新建对话')) { return $window }
    } while ([datetime]::UtcNow -lt $deadline)
    throw "No usable main window for process $($process.Id)"
}

function Wait-DewdropExit($process, [string]$action) {
    if (!$process.WaitForExit(10000)) { throw "$action left process $($process.Id) running" }
    if ($process.ExitCode -ne 0) { throw "$action failed with exit code $($process.ExitCode)" }
}

function Wait-DewdropWindowState($pattern, [Windows.Automation.WindowVisualState]$state) {
    $deadline = [datetime]::UtcNow.AddSeconds(10)
    while ($pattern.Current.WindowVisualState -ne $state) {
        if ([datetime]::UtcNow -ge $deadline) { throw "Window did not become $state" }
        Start-Sleep -Milliseconds 100
    }
}

function Test-DewdropReopen($window, $launch) {
    $pattern = $window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern)
    $initial = $pattern.Current.WindowVisualState
    $button = Find-DewdropControl $window '最小化'
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    Wait-DewdropWindowState $pattern Minimized
    $second = Start-Process @launch
    try {
        Wait-DewdropExit $second 'Second launch'
        Wait-DewdropWindowState $pattern $initial
    } finally {
        if (!$second.HasExited) { $second.Kill(); $second.WaitForExit() }
    }
}

$project = Split-Path -Parent $PSScriptRoot
$work = New-Item -ItemType Directory -Path (Join-Path $project ('target/verify-' + [guid]::NewGuid().ToString('N')))
foreach ($name in $Packages) {
    $suffix = if ($Standard) { '' } else { '-rehearsal' }
    $zip = Join-Path $project "target/$name$suffix/dewdrop.zip"
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    $required = @('dewdrop/dewdrop.exe','dewdrop/nsh/app.json','dewdrop/nsh/capabilities.json',
        'dewdrop/nsh/icon.ico','dewdrop/nsh/bundle.nshc')
    try {
        foreach ($entry in $archive.Entries) {
            $file = $entry.FullName.Replace('\','/')
            if ($file -notmatch '^dewdrop/(dewdrop\.exe|nsh/(app\.json|capabilities\.json|icon\.ico|bundle\.nshc|assets/(assets/)?icons/[a-zA-Z0-9_-]+\.svg))$' -and
                !$file.EndsWith('/')) { throw "Unexpected ZIP entry $file" }
            if ($file -in $required -and $entry.Length -gt 0) { $required = @($required | Where-Object { $_ -ne $file }) }
        }
        if ($required.Count) { throw "Missing package contents $required" }
    } finally { $archive.Dispose() }
    $dir = Join-Path $work.FullName $name
    Expand-Archive -LiteralPath $zip -DestinationPath $dir
    $app = Join-Path $dir 'dewdrop'
    $exe = Join-Path $app 'dewdrop.exe'
    $db = Join-Path $app 'dewdrop.sqlite3'
    $sidecar = Join-Path $app 'dewdrop-data.json'
    $backup = Join-Path $app 'dewdrop.recovery.json'
    $info = Get-Content "$app/nsh/app.json" -Raw | ConvertFrom-Json
    $expectedId = 'com.example.dewdrop'
    if ($name -eq 'pkg-mobile-preview') { $expectedId += '.mobilepreview' }
    if (!$Standard) { $expectedId += '.rehearsal' }
    if ($info.id -cne $expectedId) { throw "Unexpected package ID for $name" }
    if ((Get-FileHash $exe).Hash -ne (Get-FileHash "$project/../rust/windows/target/release/dewdrop.exe").Hash) {
        throw 'Wrong native host'
    }
    # Never forward a test launch to the user's running instance. Preserve the migration switch.
    $info.id = 'com.example.dewdrop.test' + [guid]::NewGuid().ToString('N')
    if (!$Standard) { $info.id += '.rehearsal' }
    [IO.File]::WriteAllText("$app/nsh/app.json", ($info | ConvertTo-Json -Compress))
    $launch = @{ FilePath=$exe; WorkingDirectory=$work.FullName; PassThru=$true; WindowStyle='Normal' }
    $data = @{ version=1; cards=@(); conversations=@(@{
        id='chat'; title='测试'; titleMode='manual'; createdAt='2026-01-01'; updatedAt='2026-01-01'
        messages=@(); cardSnapshots=@(); draft="草稿1'？`n草稿2"; archived=$true
    }) } | ConvertTo-Json -Compress -Depth 8
    $raw = @{ 'dewdrop.storage.v1'=$data; 'dewdrop.welcome.v1'='done' } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($sidecar, $raw)
    foreach ($pass in 1,2) {
        $process = Start-Process @launch
        try {
            $window = Wait-DewdropWindow $process
            if ($pass -eq 1) {
                Test-DewdropReopen $window $launch
                $close = Find-DewdropControl $window '关闭'
                $close.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            } elseif (!$process.CloseMainWindow()) {
                throw 'System close request failed'
            }
            Wait-DewdropExit $process "Close on pass $pass"
        } finally {
            # Only clean up failed runs. A forced termination must never count as a pass.
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
        }
        if (Test-Path (Join-Path $work.FullName 'dewdrop.sqlite3')) { throw 'Database in working directory' }
        if ($Standard) {
            if ((Test-Path $db) -or (Test-Path "$app/dewdrop.active")) { throw 'Unexpected migration' }
            if ([IO.File]::ReadAllText($sidecar) -cne $raw) { throw 'Restart changed the portable data' }
            continue
        }
        if (!(Test-Path $db) -or !(Test-Path "$app/dewdrop.active")) { throw "Migration failed in $app" }
        if ([IO.File]::ReadAllText($backup) -cne $raw) { throw 'Recovery copy differs from original' }
        if ($pass -eq 1) {
            if ([IO.File]::ReadAllText($sidecar) -cne $raw) { throw 'Source changed' }
            $hash = (Get-FileHash $db).Hash
            [IO.File]::WriteAllText($sidecar, '{invalid legacy source')
            # Simulate a crash between publishing the database and writing its marker.
            # A new marker proves that the second process actually reopened and checked the database.
            Rename-Item -LiteralPath "$app/dewdrop.active" -NewName 'first-pass.active'
        } elseif ((Get-FileHash $db).Hash -ne $hash) { throw 'Restart modified database' }
    }
    Write-Output "$name$suffix ZIP, storage, single-instance restore, close and restart OK in $app"
}
