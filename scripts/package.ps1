param([switch]$Portable, [string]$OutputFile)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$latestFile = Join-Path $root '.packaging\latest-application.json'
$version = (Get-Content -LiteralPath (Join-Path $root 'version.json') -Raw | ConvertFrom-Json).version
$latest = if (Test-Path -LiteralPath $latestFile) { Get-Content -LiteralPath $latestFile -Raw | ConvertFrom-Json } else { $null }
$frontend = & node (Join-Path $PSScriptRoot 'cinna-build-inputs.mjs') read $root frontend | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Frontend source check failed.' }
$native = & node (Join-Path $PSScriptRoot 'cinna-build-inputs.mjs') read $root native | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Native source check failed.' }
if (-not $latest -or $latest.version -ne $version -or $latest.frontend -ne $frontend.digest -or $latest.native -ne $native.digest -or -not (Test-Path -LiteralPath $latest.payload)) {
    & (Join-Path $PSScriptRoot 'build.ps1') | Write-Host
    $latest = Get-Content -LiteralPath $latestFile -Raw | ConvertFrom-Json
}
$stage = Join-Path $root ('.packaging\payload\' + $version + '-' + [Guid]::NewGuid().ToString('N'))
Copy-Item -LiteralPath $latest.payload -Destination $stage -Recurse
if ($Portable) {
    $archive = if ($OutputFile) { [IO.Path]::GetFullPath($OutputFile) } else { Join-Path $root ('installers\FanController-' + $version + '-windows-x64-portable.zip') }
    if (Test-Path -LiteralPath $archive) { throw 'Do not overwrite a delivered portable version.' }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $archive) | Out-Null
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $archive -CompressionLevel Optimal
    Write-Output $archive
} else {
    Write-Output $stage
}
