# Loaded by build.ps1. All reads and writes run under build/build.lock.
function ConvertTo-DewdropVersion([string]$Value) {
    $number = '(0|[1-9][0-9]*)'
    if ($Value -cnotmatch "\A$number\.$number(?:\.$number)?(?:(b|rc)([1-9][0-9]*))?\z") {
        throw "Invalid version '$Value'. Use major.minor[.patch][bN|rcN], without v or leading zeros. N starts at 1."
    }
    try {
        $major, $minor, $patch = [uint64]$Matches[1], [uint64]$Matches[2], [uint64]$Matches[3]
    } catch { throw "Version component out of range in '$Value'." }
    $phase = switch ($Matches[4]) { 'b' { 'beta' } 'rc' { 'rc' } default { '' } }
    $rust = "$major.$minor.$patch"
    if ($phase) { $rust += "-$phase.$($Matches[5])" }
    [pscustomobject]@{
        App = $Value
        Rust = $rust
        Order = @($major, $minor, $patch, @('beta','rc','').IndexOf($phase), [bigint]$Matches[5])
    }
}

function Compare-DewdropVersion($Left, $Right) {
    for ($i = 0; $i -lt $Left.Order.Count; $i++) {
        $result = $Left.Order[$i].CompareTo($Right.Order[$i])
        if ($result) { return $result }
    }
    return 0
}

function Read-DewdropJson([string]$Text, [string]$File) {
    $json = $Text.TrimStart([char]0xfeff)
    try {
        # Require standard JSON and reject duplicate keys before resolving field positions.
        [System.Text.Json.JsonDocument]::Parse($json).Dispose()
        $options = [Newtonsoft.Json.Linq.JsonLoadSettings]::new()
        $options.DuplicatePropertyNameHandling = 'Error'
        return ,([Newtonsoft.Json.Linq.JObject]::Parse($json, $options))
    } catch { throw "Invalid JSON in $File. $_" }
}

function Get-DewdropJsonField($Files, $File, $Document, $Path, $Type = 'String') {
    $token = $Document.SelectToken($Path)
    if ($null -eq $token -or $token.Type -ne $Type) { throw "$File $Path must be a JSON $Type." }
    # JSON.NET records the position just after the property colon and the end of the value.
    # Use these offsets so unrelated fields, formatting and repeated strings are untouched.
    $text = $Files[$File]
    $positions = foreach ($item in @($token.Parent, $token)) {
        $line = [Newtonsoft.Json.IJsonLineInfo].GetProperty('LineNumber').GetValue($item)
        $offset = [int]$text.StartsWith([char]0xfeff)
        for ($i = 1; $i -lt $line; $i++) { $offset = $text.IndexOf("`n", $offset) + 1 }
        $offset + [Newtonsoft.Json.IJsonLineInfo].GetProperty('LinePosition').GetValue($item)
    }
    $start = $positions[0]
    while ([char]::IsWhiteSpace($text[$start])) { $start++ }
    [pscustomobject]@{
        File=$File; Name=$Path; Value=$token.Value; Start=$start; Length=$positions[1]-$start
        Quote=if ($Type -eq 'String') { '"' } else { '' }
    }
}

function Get-DewdropCargoField($Files, $File) {
    # Match only the local crate in [package] or [[package]], never the lock format
    # or another crate that happens to share the same version.
    $header = if ($File.EndsWith('.lock')) { '\[\[package\]\]' } else { '\[package\]' }
    $sections = @([regex]::Matches($Files[$File], "(?ms)^[ \t]*$header[ \t]*(?:#[^\n]*)?\r?\n.*?(?=^[ \t]*\[|\z)") |
        Where-Object { $_.Value -cmatch '(?m)^[ \t]*name[ \t]*=[ \t]*["'']dewdrop-storage["''][ \t]*(?:#.*)?\r?$' })
    if ($sections.Count -ne 1) { throw "$File must contain exactly one dewdrop-storage package." }
    $versions = [regex]::Matches($sections[0].Value, '(?m)^[ \t]*version[ \t]*=[ \t]*(["''])([^"''\r\n]*)\1[ \t]*(?:#.*)?\r?$')
    if ($versions.Count -ne 1) { throw "$File dewdrop-storage must have one string version." }
    $value = $versions[0].Groups[2]
    [pscustomobject]@{
        File=$File; Name='dewdrop-storage.version'; Value=$value.Value
        Start=$sections[0].Index+$value.Index; Length=$value.Length; Quote=''
    }
}

function Get-DewdropRelease([string]$Directory) {
    $files = [ordered]@{}
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    foreach ($file in 'typescript/nsh.json','rust/storage/Cargo.toml','rust/storage/Cargo.lock','typescript/nsh.lock') {
        try { $files[$file] = $utf8.GetString([IO.File]::ReadAllBytes("$Directory/$file")) }
        catch { throw "Cannot read $file. $_" }
    }
    $app = 'typescript/nsh.json'
    $lock = 'typescript/nsh.lock'
    $manifest = Read-DewdropJson $files[$app] $app
    $version = Get-DewdropJsonField $files $app $manifest 'version'
    $buildNumber = Get-DewdropJsonField $files $app $manifest 'build' Integer
    try { $current = ConvertTo-DewdropVersion $version.Value } catch { throw "$app version. $_" }
    if ($buildNumber.Value -lt 1 -or $buildNumber.Value -gt [int]::MaxValue) {
        throw "$app build must be a positive 32-bit integer."
    }
    if ($manifest.SelectToken('id').Type -ne 'String' -or [string]::IsNullOrWhiteSpace($manifest.SelectToken('id').Value)) {
        throw "$app id must be a nonempty string."
    }
    if ($manifest.SelectToken('dependencies.dewdrop-storage.path').Value -cne '../rust/storage') {
        throw "$app dependencies.dewdrop-storage.path must be ../rust/storage."
    }
    $packages = Read-DewdropJson $files[$lock] $lock
    $storage = @($packages.SelectTokens('packages[?(@.name == ''dewdrop-storage'')]'))
    if ($storage.Count -ne 1 -or $storage[0].SelectToken('path').Value -cne '../rust/storage') {
        throw "$lock must contain exactly one dewdrop-storage package at ../rust/storage."
    }
    $fields = @(
        $version
        $buildNumber
        Get-DewdropJsonField $files $app $manifest 'dependencies.dewdrop-storage.version'
        Get-DewdropCargoField $files 'rust/storage/Cargo.toml'
        Get-DewdropCargoField $files 'rust/storage/Cargo.lock'
        Get-DewdropJsonField $files $lock $packages ($storage[0].get_Path() + '.version')
    )
    [pscustomobject]@{
        Files=$files; Fields=$fields; Current=$current
        Manifest=[pscustomobject]@{ id=$manifest.SelectToken('id').Value; version=$current.App; build=$buildNumber.Value }
    }
}

function Get-DewdropChanges($Release, $Version, $BuildNumber) {
    foreach ($field in $Release.Fields) {
        $expected = switch ($field.Name) {
            'version' { $Version.App }
            'build' { $BuildNumber }
            'dependencies.dewdrop-storage.version' { '=' + $Version.Rust }
            default { $Version.Rust }
        }
        if ($field.Value -cne $expected) {
            [pscustomobject]@{ Field=$field; Expected=$expected }
        }
    }
}

function Assert-DewdropRelease($Release) {
    $errors = foreach ($change in Get-DewdropChanges $Release $Release.Current $Release.Manifest.build) {
        $field = $change.Field
        "$($field.File) $($field.Name) expected '$($change.Expected)', actual '$($field.Value)'"
    }
    if ($errors) { throw (($errors -join "`n") + "`nReview the differences and run ./build.ps1 Version -Sync to repair.") }
}

function Update-DewdropLocks([string]$Stage, $Expected) {
    Push-Location "$Stage/typescript"
    try {
        Invoke-DewdropCommand cargo @('update','--workspace','--manifest-path','../rust/storage/Cargo.toml')
        Invoke-DewdropCommand nsh @('update','dewdrop-storage')
    } finally { Pop-Location }

    # Compare against the exact scoped edits. Never import incidental dependency upgrades
    # or a reformatted lock file from a tool into the source tree.
    foreach ($file in $Expected.Keys) {
        $actual = [IO.File]::ReadAllText("$Stage/$file").ReplaceLineEndings("`n")
        $wanted = $Expected[$file].TrimStart([char]0xfeff).ReplaceLineEndings("`n")
        if ($file -eq 'typescript/nsh.lock') {
            if ([Newtonsoft.Json.Linq.JToken]::DeepEquals((Read-DewdropJson $actual $file), (Read-DewdropJson $wanted $file))) { continue }
        } elseif ($actual.Equals($wanted)) { continue }
        $diff = Compare-Object ($wanted -split "`n") ($actual -split "`n") -CaseSensitive -SyncWindow 3 |
            Select-Object -First 20 | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }
        throw "Unexpected changes to $file after lock refresh (<= expected, => actual).`n$($diff -join "`n")"
    }
}

function Save-DewdropRelease($Release, $Changes, [switch]$Sync) {
    Assert-DewdropToolchain
    $stage = [IO.Directory]::CreateDirectory("$build/version-$([guid]::NewGuid().ToString('N'))")
    $expected = [ordered]@{}
    $replaced = [Collections.Generic.Stack[string]]::new()
    $keep = $false
    try {
        foreach ($file in $Release.Files.Keys) {
            $before = $Release.Files[$file]
            $text = $before
            # Work backwards so changing the length of one value never shifts another.
            foreach ($change in $Changes | Where-Object { $_.Field.File -eq $file } | Sort-Object { $_.Field.Start } -Descending) {
                $field = $change.Field
                $replacement = $field.Quote + $change.Expected + $field.Quote
                $text = $text.Remove($field.Start, $field.Length).Insert($field.Start, $replacement)
            }
            $expected[$file] = $text
            $path = Join-Path $stage.FullName $file
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
            # Cargo cannot open a corrupt semver. Repair the local entry before refresh on Sync.
            if ($file.EndsWith('.lock') -and !($Sync -and $file -eq 'rust/storage/Cargo.lock')) { $text = $before }
            [IO.File]::WriteAllText($path, $text)
        }
        Copy-Item -LiteralPath "$root/rust/storage/src" -Destination "$stage/rust/storage/src" -Recurse
        Update-DewdropLocks $stage.FullName $expected
        foreach ($file in $expected.Keys) {
            [IO.File]::WriteAllText("$stage/$file", $expected[$file])
        }
        $candidate = Get-DewdropRelease $stage.FullName
        Assert-DewdropRelease $candidate

        foreach ($file in $expected.Keys) {
            $path = "$root/$file"
            $original = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($path))
            if (!$original.Equals($Release.Files[$file])) { throw "$file changed during version preparation. Retry." }
            if ($original.Equals($expected[$file])) { continue }
            [IO.File]::Replace("$stage/$file", $path, "$stage/$file.original")
            $replaced.Push($file)
        }
        $result = Get-DewdropRelease $root
        Assert-DewdropRelease $result
        foreach ($file in $expected.Keys) {
            if (!$result.Files[$file].Equals($expected[$file])) { throw "$file failed verification after replacement." }
        }
    } catch {
        $failure = $_
        $errors = while ($replaced.Count) {
            $file = $replaced.Pop()
            try { [IO.File]::Move("$stage/$file.original", "$root/$file", $true) }
            catch { "$file rollback failed. $_" }
        }
        if ($errors) {
            $keep = $true
            throw "$failure`n$($errors -join "`n")`nBackups retained in $stage"
        }
        throw
    } finally {
        if (!$keep -and $stage.Parent.FullName -eq $build -and $stage.Name -match '^version-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $stage.FullName -Recurse -Force
        }
    }
}

function Invoke-DewdropVersion($Release, [string]$Target, [switch]$Sync, [switch]$Preview) {
    $current = $Release.Current
    $next = $current
    $number = $Release.Manifest.build
    Write-Output "Dewdrop $($current.App)  build $number  dewdrop-storage $($current.Rust)"
    if (!$Sync) { Assert-DewdropRelease $Release }
    if ($Target -and $Target -cne $current.App) {
        $next = ConvertTo-DewdropVersion $Target
        $comparison = Compare-DewdropVersion $next $current
        if ($comparison -eq 0) { throw "Equivalent versions cannot be renamed. Keep $($current.App)." }
        if ($comparison -lt 0) { throw "Cannot downgrade $($current.App) to $Target." }
        if ($number -eq [int]::MaxValue) { throw 'Build number overflow.' }
        $number++
    }
    $changes = @(Get-DewdropChanges $Release $next $number)
    if (!$changes.Count) { Write-Output 'All release fields match. No changes.'; return }
    if ($Preview) { Write-Output 'WhatIf. No files written.' }
    else { Save-DewdropRelease $Release $changes -Sync:$Sync }
    foreach ($change in $changes) {
        $field = $change.Field
        Write-Output "$($field.File) $($field.Name)  $($field.Value) -> $($change.Expected)"
    }
}
