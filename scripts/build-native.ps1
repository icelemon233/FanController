param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$nativeRoot = Join-Path $projectRoot 'native'
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $nativeRoot 'publish' }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
if (-not $OutputDirectory.StartsWith($projectRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Native output must remain in the project.' }
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$version = (Get-Content -LiteralPath (Join-Path $projectRoot 'version.json') -Raw | ConvertFrom-Json).version
& (Join-Path $PSScriptRoot 'restore-dependencies.ps1') -OutputDirectory $OutputDirectory
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw '.NET Framework 4.8 is required to build the hardware worker.' }
$before = & node (Join-Path $PSScriptRoot 'cinna-build-inputs.mjs') read $projectRoot native | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Native input capture failed.' }
$versionSource = Join-Path $OutputDirectory 'AppVersion.cs'
[IO.File]::WriteAllText($versionSource, ('[assembly:System.Reflection.AssemblyVersion("' + $version + '.0")][assembly:System.Reflection.AssemblyFileVersion("' + $version + '.0")]'))
$common = @('Core.cs', 'Adlx.cs', 'DriverCurve.cs', 'Hardware.cs', 'FanEngine.cs', 'CoolingPlanner.cs', 'CoreTests.cs', 'PlannerTests.cs', 'RecoveryTests.cs', 'Wire.cs') | ForEach-Object { Join-Path $nativeRoot $_ }
$manifest = Join-Path $OutputDirectory 'FanController.manifest'
$xml = [xml](Get-Content -LiteralPath (Join-Path $nativeRoot 'app.manifest') -Raw)
$xml.assembly.assemblyIdentity.version = "$version.0"
$xml.Save($manifest)
$arguments = @('/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/r:System.Core.dll', '/r:System.Management.dll', '/r:System.Runtime.Serialization.dll', ('/r:' + (Join-Path $OutputDirectory 'LibreHardwareMonitorLib.dll')), ('/win32manifest:' + $manifest), ('/win32icon:' + (Join-Path $projectRoot 'assets\app.ico')))
& $compiler @arguments /target:winexe /main:CinnaFanCon.WorkerProgram ('/out:' + (Join-Path $OutputDirectory 'FanController - 主板风扇控制.exe')) @common $versionSource (Join-Path $nativeRoot 'WorkerProgram.cs')
if ($LASTEXITCODE -ne 0) { throw 'Hardware worker compilation failed.' }
$workerInfo = (Get-Item -LiteralPath (Join-Path $OutputDirectory 'FanController - 主板风扇控制.exe')).VersionInfo
if ($workerInfo.FileDescription -ne 'FanController - 主板风扇控制' -or $workerInfo.ProductName -ne 'FanController') {
    throw 'Fan control helper name and file description must identify the product and action.'
}
& $compiler @arguments /target:exe /main:CinnaFanCon.BridgeProgram ('/out:' + (Join-Path $OutputDirectory 'FanController.Bridge.exe')) @common $versionSource (Join-Path $nativeRoot 'WorkerClient.cs') (Join-Path $nativeRoot 'BridgeProgram.cs')
if ($LASTEXITCODE -ne 0) { throw 'Electron hardware bridge compilation failed.' }
foreach ($name in @('FanController.Bridge.exe.config', 'FanController - 主板风扇控制.exe.config')) {
    Copy-Item -LiteralPath (Join-Path $nativeRoot 'cinna-fanCon.exe.config') -Destination (Join-Path $OutputDirectory $name) -Force
}
$after = & node (Join-Path $PSScriptRoot 'cinna-build-inputs.mjs') read $projectRoot native | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $after.digest -ne $before.digest) { throw 'Native sources changed during compilation.' }
$outputs = [ordered]@{}
foreach ($name in @('FanController.Bridge.exe', 'FanController - 主板风扇控制.exe')) {
    $file = Join-Path $OutputDirectory $name
    $outputs[[IO.Path]::GetRelativePath($projectRoot, $file).Replace('\', '/')] = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
}
@{ inputs = $before; outputs = $outputs } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'build-inputs.json') -Encoding utf8NoBOM
Write-Output $OutputDirectory
