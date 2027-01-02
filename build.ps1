#requires -Version 7.2
[CmdletBinding()]
param(
    [ValidateSet('All','Run','Check','Test','Windows','Android','Verify','Version')]
    [string]$Task = 'All',
    [switch]$Rehearsal,
    [switch]$DesktopOnly,
    [ValidateSet('arm64-v8a','x86_64')]
    [string]$Abi = 'arm64-v8a',
    [switch]$Offline,
    [ValidateNotNullOrEmpty()]
    [string]$Set,
    [switch]$Sync,
    [switch]$WhatIf,
    [switch]$Headless
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$build = Join-Path $root 'build'
$work = Join-Path $build 'work'
$source = Join-Path $root 'typescript'
$tools = Join-Path $build 'tools'
. "$root/scripts/version.ps1"
if ($DesktopOnly -and $Task -ne 'Windows') { throw 'Only Windows accepts -DesktopOnly.' }
if ($Headless -and $Task -ne 'Run') { throw 'Only Run accepts -Headless.' }
if ($Task -ne 'Version' -and ($Set -or $Sync -or $WhatIf)) { throw 'Only Version accepts -Set, -Sync or -WhatIf.' }
if ($Set -and $Sync) { throw 'Use either -Set or -Sync.' }
if ($WhatIf -and !$Set -and !$Sync) { throw '-WhatIf requires -Set or -Sync.' }
if ($Task -eq 'Version' -and ($Rehearsal -or $PSBoundParameters.ContainsKey('Abi'))) {
    throw 'Version does not accept package options.'
}

function Assert-DewdropToolchain {
    if ((nsh --version) -notmatch '^nsh 0\.12\.0\b') { throw 'Install NSH 0.12.0 on PATH or in build/tools/nsh.' }
}

function Invoke-DewdropCommand([string]$program, [string[]]$arguments) {
    if ($Offline -and $program -eq 'nsh') { $arguments += '--offline' }
    & $program @arguments
    if ($LASTEXITCODE) { throw "$program $arguments failed with code $LASTEXITCODE" }
}

function Initialize-DewdropWork {
    # NSH creates .nsh and target beside its entry. Mirror only build inputs there.
    $inputs = @{}
    foreach ($name in 'assets','shared','desktop','mobile','tests') {
        foreach ($file in Get-ChildItem -LiteralPath "$source/$name" -Recurse -File) {
            $relative = [IO.Path]::GetRelativePath($source, $file.FullName)
            if ($file.Extension -notin '.ts','.tsx','.svg' -or $relative -match '[\\/](\.nsh|target)[\\/]') { continue }
            $inputs[$relative] = $true
            $dest = Join-Path $work $relative
            [IO.Directory]::CreateDirectory((Split-Path -Parent $dest)) | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $dest -Force
        }
        foreach ($file in Get-ChildItem -LiteralPath "$work/$name" -Recurse -File) {
            if ($file.Extension -in '.ts','.tsx','.svg' -and !$inputs.ContainsKey([IO.Path]::GetRelativePath($work, $file.FullName))) {
                Remove-Item -LiteralPath $file.FullName
            }
        }
    }
    foreach ($file in 'App.tsx','MobilePreview.tsx') { Copy-Item -LiteralPath "$source/$file" -Destination $work -Force }
    # Keep the probe in the same NSH project so it links the real native module.
    [IO.File]::WriteAllText("$work/DeviceProbe.tsx", 'import "./tests/DeviceProbe";')
    [IO.File]::WriteAllText("$work/tests/expectedVersion.ts", ('export const expectedVersion = "{0}";' -f $manifest.version))
    foreach ($file in 'nsh.json','nsh.lock') {
        $json = [IO.File]::ReadAllText("$source/$file").Replace('../rust/storage','../../rust/storage')
        [IO.File]::WriteAllText("$work/$file", $json)
    }
    $config = [IO.File]::ReadAllText("$source/tsconfig.json").Replace('../build/work/', './')
    [IO.File]::WriteAllText("$work/tsconfig.json", $config)
}

function Build-DewdropWindows([bool]$trial) {
    $output = if ($trial) { "$build/output/rehearsal" } else { "$build/output" }
    $apps = [ordered]@{desktop='App.tsx'}
    if (!$DesktopOnly) { $apps['mobile-preview'] = 'MobilePreview.tsx' }
    foreach ($name in $apps.Keys) {
        $id = $manifest.id
        if ($name -eq 'mobile-preview') { $id += '.mobilepreview' }
        if ($trial) { $id += '.rehearsal' }
        $stage = "$build/stage/$name"
        Invoke-DewdropCommand nsh @('package',$apps[$name],'--target','windows','--id',$id,'--out',$stage)
        $bundle = "$stage/dewdrop"
        $info = Get-Content "$bundle/nsh/app.json" -Raw | ConvertFrom-Json
        if ($info.id -cne $id -or $info.version -cne $manifest.version -or !$info.singleInstance) {
            throw "Unexpected NSH metadata for $name"
        }
        # Keep the official runner and ZIP intact. Never zip a directory containing user data.
        $live = [IO.Directory]::CreateDirectory("$output/$name").FullName
        Copy-Item -LiteralPath "$bundle/dewdrop.exe" -Destination $live -Force
        Copy-Item -LiteralPath "$bundle/nsh" -Destination $live -Recurse -Force
        Copy-Item -LiteralPath "$stage/dewdrop.zip" -Destination "$output/$name.zip" -Force
        Write-Output "$live/dewdrop.exe"
    }
}

function Build-DewdropAndroid {
    if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT }
    if (!$env:ANDROID_HOME -and (Test-Path "$tools/android")) { $env:ANDROID_HOME = Join-Path $tools 'android' }
    if (!$env:ANDROID_NDK_HOME -and (Test-Path "$env:ANDROID_HOME/android-ndk-r28c")) {
        $env:ANDROID_NDK_HOME = Join-Path $env:ANDROID_HOME 'android-ndk-r28c'
    }
    if (!$env:LIBCLANG_PATH -and (Test-Path "$tools/llvm/clang/native/libclang.dll")) {
        $env:LIBCLANG_PATH = Join-Path $tools 'llvm/clang/native'
    }
    if ($IsWindows -and $env:ANDROID_NDK_HOME) {
        $llvm = Join-Path $env:ANDROID_NDK_HOME 'toolchains/llvm/prebuilt/windows-x86_64'
        $headers = Get-ChildItem "$llvm/lib/clang/*/include" -Directory | Sort-Object FullName -Descending | Select-Object -First 1
        if (!$headers) { throw "Missing NDK headers under $llvm" }
        $arch = if ($Abi -eq 'arm64-v8a') { 'aarch64' } else { 'x86_64' }
        $argsName = "BINDGEN_EXTRA_CLANG_ARGS_${arch}_linux_android"
        if (!(Test-Path "Env:$argsName")) {
            $flags = '--target={0}-linux-android26 --sysroot="{1}" -isystem "{2}"' -f $arch,(Join-Path $llvm 'sysroot'),$headers.FullName
            Set-Item -Path "Env:$argsName" -Value $flags
        }
    }
    $id = $manifest.id
    $output = "$build/output/android"
    if ($Rehearsal) { $id += '.rehearsal'; $output = "$build/output/rehearsal/android" }
    $stage = "$build/stage/android"
    Invoke-DewdropCommand nsh @('package','App.tsx','--target','android','--abi',$Abi,'--id',$id,'--out',$stage)
    $apk = [IO.Compression.ZipFile]::OpenRead("$stage/dewdrop.apk")
    try {
        foreach ($file in 'AndroidManifest.xml','classes.dex',"lib/$Abi/libnsh.so",'assets/nsh/bundle.nshc','assets/nsh/app.json') {
            if (!$apk.GetEntry($file).Length) { throw "Missing APK content: $file" }
        }
        $reader = [IO.StreamReader]::new($apk.GetEntry('assets/nsh/app.json').Open())
        try { $info = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($info.id -cne $id) { throw "Unexpected Android application ID: $($info.id)" }
    } finally { $apk.Dispose() }
    # NSH's assets/nsh/app.json only contains the ID. Check the compiled manifest too.
    $aaptName = if ($IsWindows) { 'aapt.exe' } else { 'aapt' }
    $aapt = Get-ChildItem "$env:ANDROID_HOME/build-tools/*/$aaptName" -File -ErrorAction SilentlyContinue |
        Sort-Object { $_.Directory.Name -as [version] } -Descending | Select-Object -First 1
    if (!$aapt) { $aapt = Get-Command $aaptName -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 }
    if (!$aapt) { throw "Cannot verify APK. Install Android SDK Build Tools and set ANDROID_HOME or add $aaptName to PATH." }
    $badging = @(& $aapt dump badging "$stage/dewdrop.apk")
    if ($LASTEXITCODE -or $badging[0] -cnotmatch "^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'") {
        throw 'Cannot read AndroidManifest.xml package and version from APK.'
    }
    if ($Matches[1] -cne $id -or $Matches[2] -cne [string]$manifest.build -or $Matches[3] -cne $manifest.version) {
        throw "Expected $id versionCode=$($manifest.build) versionName=$($manifest.version), got $($badging[0])"
    }
    [IO.Directory]::CreateDirectory($output) | Out-Null
    Copy-Item -LiteralPath "$stage/dewdrop.apk" -Destination "$output/dewdrop-$Abi.apk" -Force
    Write-Output "$output/dewdrop-$Abi.apk"
}

$lock = $null
$saved = @{}
foreach ($key in 'PATH','CARGO_NET_OFFLINE','CARGO_TARGET_DIR','ANDROID_HOME','ANDROID_NDK_HOME','LIBCLANG_PATH',
    'BINDGEN_EXTRA_CLANG_ARGS_aarch64_linux_android','BINDGEN_EXTRA_CLANG_ARGS_x86_64_linux_android') {
    $saved[$key] = [Environment]::GetEnvironmentVariable($key)
}
Push-Location $root
try {
    [IO.Directory]::CreateDirectory($build) | Out-Null
    try { $lock = [IO.File]::Open("$build/build.lock",'OpenOrCreate','ReadWrite','None') }
    catch [IO.IOException] { throw "Cannot lock $build/build.lock. Check for another running build. $_" }
    if (Test-Path "$tools/nsh/bin/nsh.exe") { $env:PATH = (Join-Path $tools 'nsh/bin') + [IO.Path]::PathSeparator + $env:PATH }
    if ($Offline) { $env:CARGO_NET_OFFLINE = 'true' }
    $release = Get-DewdropRelease $root
    if ($Task -eq 'Version') {
        Invoke-DewdropVersion $release -Target $Set -Sync:$Sync -Preview:$WhatIf
        return
    }
    Assert-DewdropRelease $release
    $manifest = $release.Manifest
    Assert-DewdropToolchain
    if ($Task -eq 'Run') {
        # Follow the root nsh.json into the live sources so edits trigger hot reload.
        $env:CARGO_TARGET_DIR = "$work/target"
        $runArgs = @('run')
        if ($Headless) { $runArgs += '--headless' }
        Invoke-DewdropCommand nsh $runArgs
        return
    }
    [IO.Directory]::CreateDirectory($work) | Out-Null
    Initialize-DewdropWork
    if ($Task -in 'All','Test','Verify','Check') {
        $env:CARGO_TARGET_DIR = "$build/cargo"
        $crate = @('--manifest-path','rust/storage/Cargo.toml')
        Invoke-DewdropCommand cargo (@('fmt') + $crate + @('--check'))
        Invoke-DewdropCommand cargo (@('clippy') + $crate + @('--locked','--all-targets','--','-D','warnings'))
        if ($Task -ne 'Check') {
            Invoke-DewdropCommand cargo (@('test') + $crate + @('--locked'))
            & "$root/scripts/verify-version.ps1"
        }
    }
    Set-Location $work
    $env:CARGO_TARGET_DIR = "$work/target"
    if ($Task -in 'All','Test','Verify','Check') {
        Invoke-DewdropCommand nsh @('check')
        if ($Task -ne 'Check') { Invoke-DewdropCommand nsh @('test','--coverage') }
    }
    if ($Task -in 'All','Windows') { Build-DewdropWindows $Rehearsal.IsPresent }
    if ($Task -in 'All','Android') { Build-DewdropAndroid }
    if ($Task -eq 'Verify') {
        Build-DewdropWindows $false
        Build-DewdropWindows $true
        $probe = "$build/stage/probe"
        Invoke-DewdropCommand nsh @('package','DeviceProbe.tsx','--target','windows','--id',($manifest.id + '.storageprobe'),'--out',$probe)
        & "$root/scripts/verify-packages.ps1" -Standard
        & "$root/scripts/verify-packages.ps1"
        & "$root/scripts/verify-probe.ps1"
    }
} finally {
    if ($lock) { $lock.Dispose() }
    foreach ($key in $saved.Keys) {
        if ($null -eq $saved[$key]) { Remove-Item "Env:$key" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
    }
    Pop-Location
}
