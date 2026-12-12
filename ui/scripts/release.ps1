# Build the release exe and pack the portable zip: Mimir.exe plus an empty
# data/ beside it, so the library and caches stay in the unpacked folder.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

npx tauri build --no-bundle
if ($LASTEXITCODE) { exit $LASTEXITCODE }

$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "src-tauri\target" }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$name = "Mimir-$version"

if (Test-Path release) { Remove-Item -Recurse -Force release }
New-Item -ItemType Directory -Force "release\$name\data" | Out-Null
Copy-Item (Join-Path $target "release\Mimir.exe") "release\$name\"
# Windows' own tar writes a real zip and keeps the empty data/ folder
# (Compress-Archive drops it; Git's GNU tar on the PATH writes a tar instead).
& "$env:SystemRoot\System32\tar.exe" -a -cf "release\$name-windows-x64.zip" -C release $name
if ($LASTEXITCODE) { exit $LASTEXITCODE }

Get-Item "release\$name\Mimir.exe", "release\$name-windows-x64.zip" | Format-Table Name, @{ n = "MB"; e = { "{0:N1}" -f ($_.Length / 1MB) } }
