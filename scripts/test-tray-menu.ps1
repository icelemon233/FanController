param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $root
try {
    & node --test tests/desktop/tray-layout.test.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Electron tray layout checks failed.' }
} finally { Pop-Location }
