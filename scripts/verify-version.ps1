#requires -Version 7.2
# Exercise the public build entry in a disposable project, even after the real app moves on.
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
. "$PSScriptRoot/version.ps1"

function Assert-VersionTest([bool]$Ok, [string]$Message) {
    if (!$Ok) { throw $Message }
}

function Assert-VersionFailure([scriptblock]$Action, [string]$Pattern) {
    try { $null = & $Action }
    catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected failure matching $Pattern."
}

function Assert-VersionFiles($Expected) {
    foreach ($file in $Expected.Keys) {
        $actual = [IO.File]::ReadAllText("$fixture/$file")
        Assert-VersionTest ($actual.Equals($Expected[$file])) "Unexpected change in $file"
    }
    Assert-VersionTest (!(Test-Path "$fixture/build/work")) 'Version check initialized the build workspace.'
}

$cases = [ordered]@{
    '0.3b9'='0.3.0-beta.9'; '0.3b10'='0.3.0-beta.10'; '0.3rc1'='0.3.0-rc.1'
    '0.3rc10'='0.3.0-rc.10'; '0.3'='0.3.0'; '0.3.1'='0.3.1'; '0.3.2b1'='0.3.2-beta.1'
    '0.3.2rc2'='0.3.2-rc.2'; '0.10'='0.10.0'; '1.0b1'='1.0.0-beta.1'
}
$previous = $null
foreach ($inputVersion in $cases.Keys) {
    $parsed = ConvertTo-DewdropVersion $inputVersion
    Assert-VersionTest ($parsed.Rust -ceq $cases[$inputVersion]) "Bad mapping for $inputVersion"
    if ($previous) { Assert-VersionTest ((Compare-DewdropVersion $parsed $previous) -gt 0) "Bad ordering for $inputVersion" }
    $previous = $parsed
}
foreach ($invalid in 'v0.3','0.03','01.0','1.0.00','0.3b0','0.3rc01','0.3B1','0.3-beta.2','0.3b','0.3 ','1','0.3.1.2') {
    Assert-VersionFailure { ConvertTo-DewdropVersion $invalid } 'Invalid version'
}

$tests = [IO.Directory]::CreateDirectory("$project/build/tests").FullName
$fixture = [IO.Directory]::CreateDirectory("$tests/version-$([guid]::NewGuid().ToString('N'))")
foreach ($dir in 'typescript','rust/storage/src','scripts') { [IO.Directory]::CreateDirectory("$fixture/$dir") | Out-Null }
Copy-Item -LiteralPath "$project/build.ps1" -Destination "$fixture/build.ps1"
Copy-Item -LiteralPath "$project/scripts/version.ps1" -Destination "$fixture/scripts/version.ps1"
Copy-Item -LiteralPath "$project/rust/storage/src/lib.rs" -Destination "$fixture/rust/storage/src/lib.rs"
$run = "$fixture/build.ps1"
$app = 'typescript/nsh.json'
$toml = 'rust/storage/Cargo.toml'
$cargoLock = 'rust/storage/Cargo.lock'
$nshLock = 'typescript/nsh.lock'
$baseline = @{
    $app = '{"id":"com.example.test","name":"dewdrop","version":"0.3b2","build":3,"dependencies":{"dewdrop-storage":{"path":"../rust/storage","version":"=0.3.0-beta.2"}},"extra":{"version":"0.3b2","build":3}}'
    $toml = "[package]`r`nname = `"dewdrop-storage`"`r`nversion = `"0.3.0-beta.2`" # release`r`nedition = `"2024`"`r`n[workspace]`r`n"
    $nshLock = '{"version":2,"packages":[{"name":"dewdrop-storage","version":"0.3.0-beta.2","path":"../rust/storage","module":"dewdrop-storage"}]}'
}
foreach ($file in $baseline.Keys) { [IO.File]::WriteAllText("$fixture/$file", $baseline[$file]) }
& cargo generate-lockfile --offline --manifest-path "$fixture/$toml"
if ($LASTEXITCODE) { throw 'Could not prepare Cargo fixture.' }
$baseline[$cargoLock] = [IO.File]::ReadAllText("$fixture/$cargoLock")

$oldPath = $env:PATH
if (Test-Path "$project/build/tools/nsh/bin/nsh.exe") { $env:PATH = "$project/build/tools/nsh/bin;$oldPath" }
try {
    $null = & $run Version
    $preview = & $run Version -Set 0.3b3 -WhatIf
    Assert-VersionTest ([bool]($preview -match 'build  3 -> 4')) 'Missing preview.'
    Assert-VersionFailure { & $run Version -Set 0.3b1 } 'downgrade'
    Assert-VersionFailure { & $run Version -Set 'v0.3' } 'Invalid version'
    Assert-VersionFailure { & $run Version -Set 0.3b3 -Sync } 'either'
    Assert-VersionFailure { & $run Test -Sync } 'Only Version'
    Assert-VersionFailure { & $run All -Set 0.3b3 } 'Only Version'
    $busy = [IO.File]::Open("$fixture/build/build.lock",'Open','ReadWrite','None')
    try { Assert-VersionFailure { & $run Version -Set 0.3b3 } 'Cannot lock' }
    finally { $busy.Dispose() }
    Assert-VersionFiles $baseline

    $null = & $run Version -Set 0.3b3 -Offline
    $upgraded = @{}
    foreach ($file in $baseline.Keys) { $upgraded[$file] = $baseline[$file].Replace('0.3.0-beta.2','0.3.0-beta.3') }
    $upgraded[$app] = $upgraded[$app].Replace('"name":"dewdrop","version":"0.3b2","build":3','"name":"dewdrop","version":"0.3b3","build":4')
    Assert-VersionFiles $upgraded
    $null = & $run Version -Set 0.3b3
    $null = & $run Version -Sync
    Assert-VersionFiles $upgraded

    $broken = @{}
    foreach ($file in $upgraded.Keys) {
        $broken[$file] = $upgraded[$file].Replace('0.3.0-beta.3','bad-version')
        [IO.File]::WriteAllText("$fixture/$file", $broken[$file])
        Assert-VersionFailure { & $run Version } ([regex]::Escape($file) + ' .*expected .*actual .*bad-version')
    }
    foreach ($taskName in 'All','Check','Test','Windows','Android','Verify') {
        Assert-VersionFailure { & $run $taskName } 'expected .*actual'
    }
    Assert-VersionFailure { & $run Version -Set 0.3b3 } 'expected .*actual'
    $null = & $run Version -Sync -WhatIf
    Assert-VersionFiles $broken
    $null = & $run Version -Sync -Offline
    Assert-VersionFiles $upgraded

    foreach ($bad in '"build":"4"','"build":0','"build":4.5','"build":3,"build":4','"build":4,"version":"0.4"') {
        $text = $upgraded[$app].Replace('"build":4', $bad)
        [IO.File]::WriteAllText("$fixture/$app", $text)
        Assert-VersionFailure { & $run Version -Sync } 'nsh.json'
        Assert-VersionTest ([IO.File]::ReadAllText("$fixture/$app").Equals($text)) 'Damaged manifest was overwritten.'
    }
    [IO.File]::WriteAllText("$fixture/$app", $upgraded[$app])
    & {
        function cargo { throw 'Simulated lock refresh failure' }
        Assert-VersionFailure { & $run Version -Set 0.3 -Offline } 'Simulated lock refresh failure'
    }
    Assert-VersionFiles $upgraded
    $extra = $upgraded[$cargoLock] + "`n[[package]]`nname = `"unrelated`"`nversion = `"1.0.0`"`n"
    [IO.File]::WriteAllText("$fixture/$cargoLock", $extra)
    Assert-VersionFailure { & $run Version -Set 0.3 -Offline } 'Unexpected changes to rust/storage/Cargo.lock'
    Assert-VersionTest ([IO.File]::ReadAllText("$fixture/$cargoLock").Equals($extra)) 'Unrelated package changed.'
    [IO.File]::WriteAllText("$fixture/$cargoLock", $upgraded[$cargoLock])
    if ($IsWindows) {
        # Deny replacement of the last file so the first three must be restored.
        $busy = [IO.File]::OpenRead("$fixture/$nshLock")
        try { Assert-VersionFailure { & $run Version -Set 0.3 -Offline } 'Replace' }
        finally { $busy.Dispose() }
    }
    Assert-VersionFiles $upgraded
    $null = & $run Version -Set 0.3 -Offline
    Assert-VersionFailure { & $run Version -Set 0.3.0 } 'Equivalent'
    Assert-VersionFailure { & $run Version -Set 0.3rc2 } 'downgrade'
    $final = Get-DewdropRelease $fixture.FullName
    Assert-VersionTest ($final.Manifest.build -eq 5 -and $final.Current.Rust -ceq '0.3.0') 'Bad release after retry.'
    Write-Output 'Version checks, preview, upgrade, sync, lock failures and retry OK'
} finally { $env:PATH = $oldPath }

if ($fixture.Parent.FullName -eq $tests -and $fixture.Name -match '^version-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $fixture.FullName -Recurse -Force
}
