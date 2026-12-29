# Builds dist\Happy-Newyear.exe. Needs internet, npm and Inno Setup 6 on this PC only; the setup itself installs offline.
param([string]$NodeVersion = '24.14.0')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$work = Join-Path $root 'build'
$stage = Join-Path $work 'stage'
$cache = Join-Path $work 'cache'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage, $cache, (Join-Path $root 'dist') | Out-Null
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'

$node = Join-Path $cache "node-$NodeVersion.exe"
$site = "https://nodejs.org/dist/v$NodeVersion"
if (-not (Test-Path $node)) { & curl.exe -fsSL "$site/win-x64/node.exe" -o $node; if ($LASTEXITCODE) { throw 'node download failed' } }
$sums = & curl.exe -fsSL "$site/SHASUMS256.txt"
$want = (($sums | Where-Object { $_ -match ' win-x64/node\.exe$' }) -split '\s+')[0]
if (-not $want -or (Get-FileHash $node -Algorithm SHA256).Hash -ne $want) { Remove-Item $node; throw 'node.exe checksum mismatch' }
New-Item -ItemType Directory -Force "$stage\node", "$stage\installer" | Out-Null
Copy-Item $node "$stage\node\node.exe"
& curl.exe -fsSL "https://raw.githubusercontent.com/nodejs/node/v$NodeVersion/LICENSE" -o "$stage\node\LICENSE"
if ($LASTEXITCODE) { throw 'license download failed' }

foreach ($f in 'server', 'public', 'package.json', 'package-lock.json', 'README.md') { Copy-Item (Join-Path $root $f) $stage -Recurse }
Copy-Item "$PSScriptRoot\service.js", "$PSScriptRoot\task.ps1", "$PSScriptRoot\icon.ico" "$stage\installer"
Push-Location $stage
try { & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm ci failed' } } finally { Pop-Location }

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /codepage:65001 /target:winexe /optimize "/win32icon:$PSScriptRoot\icon.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$stage\HappyNewyearApp.exe" "$PSScriptRoot\launcher.cs"
if ($LASTEXITCODE) { throw 'launcher build failed' }

$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
$version = (Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
& $iscc /Q "/DAppVersion=$version" "$PSScriptRoot\setup.iss"
if ($LASTEXITCODE) { throw 'setup build failed' }
Get-Item (Join-Path $root 'dist\Happy-Newyear.exe') | Select-Object FullName, Length
