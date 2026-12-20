param([switch]$ReuseHost)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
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
        nsh package $apps[$name] --target windows --out $out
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
        } elseif ($name -eq 'pkg-mobile-preview') {
            $info = Get-Content "$app/nsh/app.json" -Raw | ConvertFrom-Json
            $info.id += '.mobilepreview'
            [IO.File]::WriteAllText("$app/nsh/app.json", ($info | ConvertTo-Json -Compress))
        }
        Copy-Item -LiteralPath $launcher -Destination $app -Force
        # Zip a clean package, never the directory that holds the user's data.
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
} finally { Pop-Location }
