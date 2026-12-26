param([switch]$ReuseHost, [switch]$Rehearsal)
$ErrorActionPreference = 'Stop'
$packageLock = $null
Push-Location $PSScriptRoot
try {
    # All Windows builds in this checkout share NSH's generated icon and runner.
    $target = New-Item -ItemType Directory -Force -Path 'target'
    try {
        $packageLock = [IO.File]::Open((Join-Path $target.FullName 'package-windows.lock'),
            [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch [IO.IOException] {
        throw "Cannot lock target/package-windows.lock. Finish any running Windows package build first. $($_.Exception.Message)"
    }
    if ((nsh --version) -notmatch '^nsh 0\.11\.0\b') { throw 'Dewdrop requires nsh 0.11.0 on PATH.' }
    $launcher = '../rust/windows/target/release/dewdrop.exe'
    if ($ReuseHost) {
        if (!(Test-Path -LiteralPath $launcher -PathType Leaf)) { throw 'Build the Windows host first.' }
    } else {
        $rc = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\rc.exe" |
            Sort-Object FullName -Descending | Select-Object -First 1
        if (!$rc) { throw 'Install Windows SDK (rc.exe).' }
    }
    $stage = Join-Path $PWD ('target/build/' + [guid]::NewGuid().ToString('N'))
    $manifest = '../rust/windows/Cargo.toml'
    $apps = [ordered]@{'pkg-desktop' = 'App.tsx'; 'pkg-mobile-preview' = 'MobilePreview.tsx'}
    foreach ($name in $apps.Keys) {
        $out = Join-Path $stage $name
        $id = 'com.example.dewdrop'
        if ($name -eq 'pkg-mobile-preview') { $id += '.mobilepreview' }
        if ($Rehearsal) { $id += '.rehearsal' }
        nsh package $apps[$name] --target windows --out $out --id $id
        if ($LASTEXITCODE) { throw "NSH packaging failed for $name" }
        $app = Join-Path $out 'dewdrop'
        if ($name -eq 'pkg-desktop' -and !$ReuseHost) {
            # Embed the same icon that NSH loads for the running window.
            Push-Location $out
            try {
                '1 ICON "dewdrop/nsh/icon.ico"' | Set-Content icon.rc -Encoding ascii
                & $rc.FullName /nologo /fo icon.res icon.rc
                if ($LASTEXITCODE) { throw 'Icon compilation failed' }
            } finally { Pop-Location }
            cargo rustc --release --locked --manifest-path $manifest --target-dir ../rust/windows/target -- -C "link-arg=$out\icon.res"
            if ($LASTEXITCODE) { throw 'Windows host build failed' }
        }
        Copy-Item -LiteralPath $launcher -Destination $app -Force
        # Zip a clean package, never the directory that holds the user's data.
        if ($Rehearsal) { $name += "-rehearsal" }
        $dest = New-Item -ItemType Directory -Force -Path "target/$name"
        Compress-Archive -LiteralPath $app -DestinationPath "$dest/dewdrop.zip" -Force
        $live = New-Item -ItemType Directory -Force -Path "$dest/dewdrop"
        $liveExe = Join-Path $live.FullName 'dewdrop.exe'
        if (!(Test-Path -LiteralPath $liveExe) -or
            (Get-FileHash -LiteralPath $liveExe).Hash -ne (Get-FileHash -LiteralPath $launcher).Hash) {
            Copy-Item -LiteralPath "$app/dewdrop.exe" -Destination $live.FullName -Force
        }
        Copy-Item -LiteralPath "$app/nsh" -Destination $live.FullName -Recurse -Force
    }
} finally {
    if ($packageLock) { $packageLock.Dispose() }
    Pop-Location
}
