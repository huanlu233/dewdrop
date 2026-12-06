param([switch]$DebugBuild)

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $buildArgs = @('build', '--locked', '--bin', 'dewdrop', '--message-format=json-render-diagnostics')
    if (-not $DebugBuild) { $buildArgs += '--release' }
    $executable = $null
    & cargo @buildArgs | ForEach-Object {
        $event = $_ | ConvertFrom-Json
        if ($event.reason -eq 'compiler-artifact' -and $event.target.name -eq 'dewdrop' -and $event.executable) {
            $executable = $event.executable
        }
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if (-not $executable) { throw 'Cargo did not report a dewdrop executable.' }

    $destination = Join-Path $env:USERPROFILE 'Desktop\dewdrop'
    [void][IO.Directory]::CreateDirectory($destination)
    $destinationExe = Join-Path $destination 'dewdrop.exe'
    Copy-Item -LiteralPath $executable -Destination $destinationExe -Force
    Write-Host "Copied to $destinationExe"
} finally {
    Pop-Location
}
