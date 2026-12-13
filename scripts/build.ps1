param([switch]$SkipFrontend, [string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $root
try {
    & (Join-Path $PSScriptRoot 'create-icon.ps1')
    if (-not $SkipFrontend) {
        & pnpm check
        if ($LASTEXITCODE -ne 0) { throw 'Application checks failed.' }
        & pnpm build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend production build failed.' }
    }
    & (Join-Path $PSScriptRoot 'build-native.ps1')
    & (Join-Path $PSScriptRoot 'test.ps1')
    & (Join-Path $PSScriptRoot 'test-worker-connection.ps1')
    & node (Join-Path $PSScriptRoot 'test-bridge.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Electron hardware bridge integration failed.' }
    & node (Join-Path $PSScriptRoot 'build-window-frame.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Native Windows frame build failed.' }
    & node (Join-Path $PSScriptRoot 'ensure-electron.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Electron runtime restoration failed.' }
    & node (Join-Path $PSScriptRoot 'package-directory.mjs') $OutputDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Electron application packaging failed.' }
} finally {
    Pop-Location
}
