# Run after package-windows.ps1 -Rehearsal. No user directory or live package is launched.
param(
    [switch]$Standard,
    [ValidateSet('pkg-desktop','pkg-mobile-preview')]
    [string[]]$Packages = @('pkg-desktop','pkg-mobile-preview')
)
$ErrorActionPreference = 'Stop'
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
    if ($Standard) { Write-Output "$name ZIP, ID and host OK"; continue }
    $data = @{ version=1; cards=@(); conversations=@(@{
        id='chat'; title='测试'; titleMode='manual'; createdAt='2026-01-01'; updatedAt='2026-01-01'
        messages=@(); cardSnapshots=@(); draft="草稿1'？`n草稿2"; archived=$true
    }) } | ConvertTo-Json -Compress -Depth 8
    $raw = @{ 'dewdrop.storage.v1'=$data; 'dewdrop.welcome.v1'='done' } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($sidecar, $raw)
    foreach ($pass in 1,2) {
        $process = Start-Process -FilePath $exe -WorkingDirectory $work.FullName -PassThru -WindowStyle Hidden
        try {
            $deadline = [datetime]::UtcNow.AddSeconds(45)
            while (!(Test-Path "$app/dewdrop.active") -and !$process.HasExited -and [datetime]::UtcNow -lt $deadline) {
                Start-Sleep -Milliseconds 250
            }
            Start-Sleep -Seconds 2
            if ($process.HasExited -or !(Test-Path $db) -or !(Test-Path "$app/dewdrop.active") -or
                (Test-Path (Join-Path $work.FullName 'dewdrop.sqlite3'))) { throw "Startup failed in $app" }
            if ([IO.File]::ReadAllText($backup) -cne $raw) { throw 'Recovery copy differs from original' }
            if ($pass -eq 1) {
                if ([IO.File]::ReadAllText($sidecar) -cne $raw) { throw 'Source changed' }
                $hash = (Get-FileHash $db).Hash
            } elseif ((Get-FileHash $db).Hash -ne $hash) { throw 'Restart modified database' }
        } finally {
            if (!$process.HasExited) {
                if (!$process.CloseMainWindow() -or !$process.WaitForExit(5000)) { $process.Kill(); $process.WaitForExit() }
            }
        }
        if ($pass -eq 1) {
            [IO.File]::WriteAllText($sidecar, '{invalid legacy source')
            # Simulate a crash between publishing the database and writing its marker.
            # A new marker proves that the second process actually reopened and checked the database.
            Rename-Item -LiteralPath "$app/dewdrop.active" -NewName 'first-pass.active'
        }
    }
    Write-Output "$name ZIP, migration and restart OK in $app"
}
