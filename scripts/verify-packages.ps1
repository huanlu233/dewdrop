# Run on an interactive Windows desktop. Only extracted copies with isolated IDs are launched.
param(
    [switch]$Standard,
    [ValidateSet('desktop','mobile-preview')]
    [string[]]$Packages = @('desktop','mobile-preview')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Find-DewdropControl($window, [string]$label) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $label)
    $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
}

function Wait-DewdropWindow($process, [string]$label = '新建对话') {
    $deadline = [datetime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 100
        $process.Refresh()
        if ($process.HasExited) { throw "Process exited during startup ($($process.ExitCode))" }
        if ($process.MainWindowHandle -eq 0) { continue }
        $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        if ($window -and (Find-DewdropControl $window $label)) { return $window }
    } while ([datetime]::UtcNow -lt $deadline)
    throw "Timed out waiting for '$label' in process $($process.Id)"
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
$manifest = Get-Content "$project/typescript/nsh.json" -Raw | ConvertFrom-Json
$output = if ($Standard) { "$project/build/output" } else { "$project/build/output/rehearsal" }
$tests = [IO.Directory]::CreateDirectory("$project/build/tests").FullName
$work = New-Item -ItemType Directory -Path (Join-Path $tests ('verify-' + [guid]::NewGuid().ToString('N')))
foreach ($name in $Packages) {
    $suffix = if ($Standard) { '' } else { '-rehearsal' }
    $zip = Join-Path $output "$name.zip"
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
    $expectedId = $manifest.id
    if ($name -eq 'mobile-preview') { $expectedId += '.mobilepreview' }
    if (!$Standard) { $expectedId += '.rehearsal' }
    if ($info.id -cne $expectedId -or $info.version -cne $manifest.version -or !$info.singleInstance) {
        throw "Unexpected package ID, version or single-instance setting for $name"
    }
    foreach ($file in Get-ChildItem -LiteralPath $app -Recurse -File) {
        $relative = [IO.Path]::GetRelativePath($app, $file.FullName)
        if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath "$output/$name/$relative").Hash) {
            throw "Installed $relative differs from the original NSH package"
        }
    }
    # Never forward a test launch to the user's running instance.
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
            } else {
                foreach ($label in '设置','关于 Dewdrop') {
                    $window = Wait-DewdropWindow $process $label
                    $button = Find-DewdropControl $window $label
                    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                }
                $null = Wait-DewdropWindow $process '当前版本'
                $null = Wait-DewdropWindow $process ("v" + $manifest.version)
                if (!$process.CloseMainWindow()) { throw 'System close request failed' }
            }
            Wait-DewdropExit $process "Close on pass $pass"
        } finally {
            # Only clean up failed runs. A forced termination must never count as a pass.
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
        }
        foreach ($location in $work.FullName, "$app/nsh") {
            if ((Test-Path "$location/dewdrop.sqlite3") -or (Test-Path "$location/dewdrop-data.json")) {
                throw "Portable data written to $location instead of the executable directory"
            }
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
    if ([IO.File]::ReadAllText($sidecar) -cne '{invalid legacy source') { throw 'Restart changed legacy data' }

    # Exercise first launch and a real write in a separate, empty installation.
    $fresh = Join-Path $work.FullName "$name-clean"
    Expand-Archive -LiteralPath $zip -DestinationPath $fresh
    $clean = Join-Path $fresh 'dewdrop'
    $info.id = 'com.example.dewdrop.test' + [guid]::NewGuid().ToString('N')
    [IO.File]::WriteAllText("$clean/nsh/app.json", ($info | ConvertTo-Json -Compress))
    $launch.FilePath = Join-Path $clean 'dewdrop.exe'
    foreach ($pass in 1,2) {
        $process = Start-Process @launch
        try {
            if ($pass -eq 1) {
                foreach ($step in '欢迎使用 Dewdrop','从仓库管理卡片','对话彼此独立','连接模型服务') {
                    $window = Wait-DewdropWindow $process $step
                    if (!(Test-Path "$clean/dewdrop.sqlite3")) { throw 'No database at startup' }
                    $label = if ($step -eq '连接模型服务') { '跳过模型配置' } else { '下一步' }
                    $button = Find-DewdropControl $window $label
                    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                }
            }
            $null = Wait-DewdropWindow $process
            if (!$process.CloseMainWindow()) { throw 'Closing welcome window failed' }
            Wait-DewdropExit $process 'Saving welcome state'
        } finally {
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
        }
        if ((Test-Path "$clean/dewdrop-data.json") -or (Test-Path "$clean/dewdrop.recovery.json")) {
            throw 'Unexpected JSON storage on clean install'
        }
    }
    Write-Output "$name$suffix ZIP, storage, single-instance restore, close and restart OK"
}
# Keep failed cases for diagnosis, clean only this run's successful test copy.
if ($work.Parent.FullName -eq $tests -and $work.Name -match '^verify-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
}
