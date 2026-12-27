#requires -Version 5.1
<#
.SYNOPSIS
  Start AppFactory AI in native Windows mode (core + web panel + host runner).
#>
param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$UserHome = $env:USERPROFILE
$ConfigDir = Join-Path $UserHome '.config\appfactory'
$DataDir = Join-Path $UserHome '.local\share\appfactory'
$LogDir = Join-Path $DataDir 'logs'
$ScriptsDir = $PSScriptRoot

function Test-Command([string]$Name) { return [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

if (-not (Test-Command 'node')) {
  Write-Host '[AppFactory] Node.js 22+ is required. Run scripts\install-windows.ps1 first.' -ForegroundColor Red
  exit 1
}

# Detect paths
$sdkCandidates = @(
  $env:APPFACTORY_ANDROID_SDK,
  $env:ANDROID_HOME,
  $env:ANDROID_SDK_ROOT,
  (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
  (Join-Path $UserHome 'Android\Sdk'),
  'C:\Android\Sdk'
) | Where-Object { $_ }
$SdkRoot = $sdkCandidates | Where-Object { Test-Path (Join-Path $_ 'platform-tools\adb.exe') } | Select-Object -First 1
if (-not $SdkRoot) { $SdkRoot = $sdkCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not $SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }

$DesktopDir = [Environment]::GetFolderPath('Desktop')
if (-not $DesktopDir) { $DesktopDir = Join-Path $UserHome 'Desktop' }

New-Item -ItemType Directory -Force -Path $ConfigDir, $LogDir, (Join-Path $UserHome 'AppFactoryBuilds'), (Join-Path $DesktopDir 'AppFactoryApps') | Out-Null

$sysProfile = & node (Join-Path $ScriptsDir 'system-profile-lib.mjs') --json | ConvertFrom-Json
$env:APPFACTORY_ANDROID_SDK = $SdkRoot
$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot
$env:APPFACTORY_BUILDS_DIR = Join-Path $UserHome 'AppFactoryBuilds'
$env:APPFACTORY_EXPORTS_DIR = Join-Path $DesktopDir 'AppFactoryApps'
$env:APPFACTORY_CONFIG_DIR = $ConfigDir
$env:APPFACTORY_DATA_DIR = $DataDir
$env:APPFACTORY_MAX_AGENTS = [string]$sysProfile.recommendedAgents
$env:WEB_ROOT = Join-Path $Root 'desktop\dist'
$env:WEB_HOST = '127.0.0.1'
$env:WEB_PORT = '8088'
$env:APPFACTORY_PORT = '4781'
if (Test-Path (Join-Path $SdkRoot 'platform-tools')) { $env:Path = "$(Join-Path $SdkRoot 'platform-tools');$env:Path" }
if (Test-Command 'java') { Write-Host "[AppFactory] Java found: $((& java -version 2>&1 | Select-Object -First 1))" -ForegroundColor DarkGray }
else { Write-Host '[AppFactory] WARNING: Java 21 not found on PATH. Gradle builds need Java 21.' -ForegroundColor Yellow }

# Already running?
try {
  $health = Invoke-WebRequest -Uri 'http://127.0.0.1:8088/-/health' -UseBasicParsing -TimeoutSec 2
  if ($health.StatusCode -eq 200) {
    Write-Host '[AppFactory] Already running at http://127.0.0.1:8088' -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:8088' }
    exit 0
  }
} catch { }

# Ensure builds exist
if (-not (Test-Path (Join-Path $Root 'backend\dist\index.js')) -or -not (Test-Path (Join-Path $Root 'desktop\dist\index.html'))) {
  Write-Host '[AppFactory] Building backend and web panel (first time)...'
  Push-Location $Root
  try {
    if (-not (Test-Path (Join-Path $Root 'backend\node_modules'))) { Push-Location (Join-Path $Root 'backend'); & npm ci --no-audit --no-fund; Pop-Location }
    Push-Location (Join-Path $Root 'backend'); & npm run build; Pop-Location
    if (-not (Test-Path (Join-Path $Root 'desktop\node_modules'))) { Push-Location (Join-Path $Root 'desktop'); & npm ci --no-audit --no-fund; Pop-Location }
    $env:VITE_APPFACTORY_WEB = '1'
    Push-Location (Join-Path $Root 'desktop'); & npm run build; Pop-Location
  } finally { Pop-Location }
}

$started = @()
function Start-AppFactoryProcess([string]$Name, [string]$ScriptPath, [string]$WorkingDirectory) {
  $out = Join-Path $LogDir "$Name-windows.log"
  $err = Join-Path $LogDir "$Name-windows.err.log"
  $proc = Start-Process -FilePath (Get-Command node).Source -ArgumentList "`"$ScriptPath`"" -WorkingDirectory $WorkingDirectory -RedirectStandardOutput $out -RedirectStandardError $err -WindowStyle Hidden -PassThru
  $script:started += [pscustomobject]@{ name = $Name; pid = $proc.Id }
  Write-Host "  started $Name (pid $($proc.Id))"
}

Write-Host '[AppFactory] Starting core, web panel and host build runner...'
Start-AppFactoryProcess 'core' (Join-Path $Root 'backend\dist\index.js') (Join-Path $Root 'backend')
Start-AppFactoryProcess 'web' (Join-Path $Root 'docker\web-server.mjs') $Root
Start-AppFactoryProcess 'runner' (Join-Path $Root 'scripts\build-runner.mjs') $Root

$pidsFile = Join-Path $ConfigDir 'native-pids.json'
$started | ConvertTo-Json -Depth 3 | Set-Content -Path $pidsFile -Encoding UTF8

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  try {
    $r1 = Invoke-WebRequest -Uri 'http://127.0.0.1:8088/-/health' -UseBasicParsing -TimeoutSec 2
    if ($r1.StatusCode -ne 200) { continue }
    $r2 = Invoke-WebRequest -Uri 'http://127.0.0.1:4790/health' -UseBasicParsing -TimeoutSec 2
    if ($r2.StatusCode -eq 200) { $ready = $true; break }
  } catch { }
}

if (-not $ready) {
  Write-Host '[AppFactory] Services did not become healthy in time. Check logs in:' -ForegroundColor Yellow
  Write-Host "  $LogDir" -ForegroundColor Yellow
  exit 1
}

Write-Host ''
Write-Host '===========================================================' -ForegroundColor Green
Write-Host ' AppFactory AI is running on Windows' -ForegroundColor Green
Write-Host ' Open: http://127.0.0.1:8088' -ForegroundColor Green
Write-Host " System: $($sysProfile.osName) $($sysProfile.arch) | CPU $($sysProfile.cpuThreads) threads | RAM $([math]::Round($sysProfile.totalMemMb / 1024, 1)) GB" -ForegroundColor Green
Write-Host " Adaptive build agents: $($sysProfile.recommendedAgents) concurrent builds ($($sysProfile.reasoning))" -ForegroundColor Green
Write-Host ' Core: 127.0.0.1:4781 | Runner: 127.0.0.1:4790 | Panel: 127.0.0.1:8088' -ForegroundColor Green
Write-Host ' Stop with: scripts\stop-windows.ps1' -ForegroundColor Green
Write-Host '===========================================================' -ForegroundColor Green

if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:8088' }
