param([string]$CompilerPath=$env:INNOSETUP_ISCC,[Alias('InstallerQaRoot')][string]$QaRoot,[string]$OutputFile,[switch]$PackageOnly,[switch]$CandidateOnly)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$version=(Get-Content -LiteralPath (Join-Path $root 'version.json') -Raw | ConvertFrom-Json).version
$payload=& (Join-Path $PSScriptRoot 'package.ps1')
if($QaRoot){
  if(-not $OutputFile){$OutputFile=Join-Path $QaRoot 'FanController-inno-qa.exe'}
  & (Join-Path $root 'installer\inno\build.ps1') -PayloadDirectory $payload -Version $version -OutputFile $OutputFile -CompilerPath $CompilerPath -QaRoot $QaRoot
  return
}
if($OutputFile){throw 'Production installers use installers/; use PackageOnly to skip the local upgrade.'}
$context=& node (Join-Path $PSScriptRoot 'cinna-delivery.mjs') prepare --root $root --payload $payload | ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Source snapshot failed.'}
& (Join-Path $root 'installer\inno\build.ps1') -PayloadDirectory $payload -Version $version -OutputFile $context.installer -RecordDirectory (Split-Path -Parent $context.contextFile) -CompilerPath $CompilerPath
if($CandidateOnly){Write-Output $context.contextFile;return}
& (Join-Path $PSScriptRoot 'complete-delivery.ps1') -ContextFile $context.contextFile -PackageOnly:$PackageOnly
