param()
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:ZIG) { $env:ZIG } elseif ($env:CINNA_ZIG) { $env:CINNA_ZIG } else { (Get-Command zig -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source) }
if (-not $compiler) {
    $cache = Join-Path $root '.deps\zig-x86_64-windows-0.15.2'
    $compiler = Join-Path $cache 'zig.exe'
    if (-not (Test-Path -LiteralPath $compiler)) {
        $archive = Join-Path $root '.deps\zig-x86_64-windows-0.15.2.zip'
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $archive) | Out-Null
        if (-not (Test-Path -LiteralPath $archive)) {
            Invoke-WebRequest -Uri 'https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip' -OutFile $archive
        }
        if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne '3a0ed1e8799a2f8ce2a6e6290a9ff22e6906f8227865911fb7ddedc3cc14cb0c') { throw 'Zig compiler checksum mismatch.' }
        Expand-Archive -LiteralPath $archive -DestinationPath (Split-Path -Parent $cache) -Force
    }
}
if ((& $compiler version | Out-String).Trim() -ne '0.15.2') { throw 'Use Zig 0.15.2 for the Windows frame module.' }
Write-Output $compiler
