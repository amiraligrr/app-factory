#requires -Version 5.1
<#
.SYNOPSIS
  AppFactory AI - Windows installer (native mode, no Docker required).
.DESCRIPTION
  Checks and installs the required tools on Windows 10/11:
    - Git, Node.js LTS (>= 22.5), OpenJDK 21 (winget if available)
    - Android SDK command-line tools + platform-tools/platform/build-tools
    - OpenCode CLI and Playwright Chromium
    - Node dependencies, backend and web panel builds
  Then writes local folders and can start AppFactory in native Windows mode.
.PARAMETER SkipWinget
  Do not run winget installs (tools must already be installed).
.PARAMETER SkipAndroidSdk
  Do not download/install the Android SDK (it must already exist).
.PARAMETER NoStart
  Do not launch AppFactory after installation.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
#>
param(
  [switch]$SkipWinget,
  [switch]$SkipAndroidSdk,
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$UserHome = $env:USERPROFILE
$LogDir = Join-Path $UserHome '.local\share\appfactory\logs'
$ConfigDir = Join-Path $UserHome '.config\appfactory'

function Write-Step([string]$Text) { Write-Host "`n[AppFactory] $Text" -ForegroundColor Magenta }
function Write-Ok([string]$Text) { Write-Host "  [ok] $Text" -ForegroundColor Green }
function Write-Warn([string]$Text) { Write-Host "  [warn] $Text" -ForegroundColor Yellow }

function Test-Command([string]$Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ';'
}

function Ensure-WingetPackage([string]$Id, [string]$CommandToCheck) {
  if ($CommandToCheck -and (Test-Command $CommandToCheck)) {
    Write-Ok "$Id already installed ($CommandToCheck found)"
    return
  }
  if ($SkipWinget) {
    Write-Warn "$Id missing and -SkipWinget was specified"
    return
  }
  if (-not (Test-Command 'winget')) {
    Write-Warn "winget not available; install $Id manually"
    return
  }
  Write-Host "  Installing $Id via winget..."
  & winget install --id $Id -e --accept-source-agreements --accept-package-agreements --silent
  if ($LASTEXITCODE -ne 0) { Write-Warn "winget returned $LASTEXITCODE for $Id" }
  Refresh-Path
}

Write-Host @"
==========================================================
  AppFactory AI - Windows installer
  Autonomous Android App Factory - Powered by ARION
==========================================================
"@ -ForegroundColor Cyan

Write-Step 'Installing / checking core tools (Git, Node.js, OpenJDK 21, Python 3)'
Ensure-WingetPackage 'OpenJS.NodeJS.LTS' 'node'
Ensure-WingetPackage 'Git.Git' 'git'
Ensure-WingetPackage 'Microsoft.OpenJDK.21' 'java'
Ensure-WingetPackage 'Python.Python.3.12' 'python'
Refresh-Path
if (Test-Command 'node') { Write-Ok "node $(node --version)" }

# Verify Node version (>= 22.5)
if (Test-Command 'node') {
  $nodeVersion = (& node -v).Trim()
  $nodeMajor = [int]($nodeVersion.TrimStart('v').Split('.')[0])
  if ($nodeMajor -lt 22) { Write-Warn "Node.js 22+ required (found $nodeVersion). Install Node.js LTS and reopen PowerShell." }
  Write-Ok "Node.js $nodeVersion"
} else {
  Write-Warn 'Node.js is not available on PATH. Install Node.js 22+ then rerun this script.'
  exit 1
}

Write-Step 'Checking Git and Print/Helper tools'
if (-not (Test-Command 'git')) { Write-Warn 'git not found; install Git and re-run.' } else { Write-Ok "git $(git --version)" }

# Android SDK
Write-Step 'Checking Android SDK'
$sdkCandidates = @(
  $env:APPFACTORY_ANDROID_SDK,
  $env:ANDROID_HOME,
  $env:ANDROID_SDK_ROOT,
  (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
  (Join-Path $UserHome 'Android\Sdk'),
  'C:\Android\Sdk'
) | Where-Object { $_ }

$SdkRoot = $sdkCandidates | Where-Object {
  Test-Path (Join-Path $_ 'platform-tools\adb.exe')
} | Select-Object -First 1
$HasAdb = $false
if ($SdkRoot) { $HasAdb = $true }
else { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }

if (-not $HasAdb -and -not $SkipAndroidSdk) {
  Write-Host "  Android SDK not found. Preparing $SdkRoot ..."
  New-Item -ItemType Directory -Force -Path $SdkRoot | Out-Null
  $sdkManager = Get-ChildItem -Path $SdkRoot -Recurse -Filter 'sdkmanager.bat' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $sdkManager) {
    $urls = @(
      'https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip',
      'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip'
    )
    $zipPath = Join-Path $env:TEMP 'appfactory-commandlinetools.zip'
    $downloaded = $false
    foreach ($url in $urls) {
      try {
        Write-Host "  Downloading Android command-line tools from $url ..."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing -TimeoutSec 180
        if ((Test-Path $zipPath) -and ((Get-Item $zipPath).Length -gt 1000000)) { $downloaded = $true; break }
      } catch { Write-Warn "Download failed: $($_.Exception.Message)" }
    }
    if (-not $downloaded) {
      Write-Warn 'Could not download Android command-line tools automatically.'
      Write-Warn 'Install Android Studio or the Android SDK manually, then set APPFACTORY_ANDROID_SDK.'
      Write-Warn 'Download page: https://developer.android.com/studio#command-line-tools-only'
    } else {
      $extract = Join-Path $env:TEMP ('appfactory-cmdline-' + [Guid]::NewGuid().ToString('N'))
      Expand-Archive -Path $zipPath -DestinationPath $extract -Force
      $cmdlineSrc = Join-Path $extract 'cmdline-tools'
      $cmdlineDst = Join-Path $SdkRoot 'cmdline-tools'
      New-Item -ItemType Directory -Force -Path $cmdlineDst | Out-Null
      $latest = Join-Path $cmdlineDst 'latest'
      if (Test-Path $latest) { Remove-Item -Recurse -Force $latest }
      Move-Item -Path $cmdlineSrc -Destination $latest
      Remove-Item -Recurse -Force $extract -ErrorAction SilentlyContinue
      $sdkManager = Get-ChildItem -Path $latest -Recurse -Filter 'sdkmanager.bat' | Select-Object -First 1
    }
  } else {
    Write-Ok "sdkmanager found: $($sdkManager.FullName)"
  }

  if ($sdkManager) {
    Write-Step 'Installing Android SDK packages (platform-tools, platform-36, build-tools)'
    try {
      $licenseInput = ("y`n" * 30)
      $licenseInput | & $sdkManager.FullName "--sdk_root=$SdkRoot" '--licenses' | Out-Null
    } catch { Write-Warn "License acceptance step: $($_.Exception.Message)" }
    & $sdkManager.FullName "--sdk_root=$SdkRoot" 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 'platforms;android-35' 'build-tools;35.0.0'
    if ($LASTEXITCODE -ne 0) {
      Write-Warn 'sdkmanager exited with an error. You can retry manually:'
      Write-Warn "`"$($sdkManager.FullName)`" `"--sdk_root=$SdkRoot`" platform-tools platforms;android-36 build-tools;36.0.0"
    }
  }
} elseif ($HasAdb) {
  Write-Ok "Android SDK found: $SdkRoot"
} else {
  Write-Warn 'Android SDK not installed and -SkipAndroidSdk was specified'
}

$env:APPFACTORY_ANDROID_SDK = $SdkRoot
$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot
if (Test-Path (Join-Path $SdkRoot 'platform-tools')) {
  $env:Path = "$(Join-Path $SdkRoot 'platform-tools');$env:Path"
}

Write-Step 'Installing / checking OpenCode CLI'
if (-not (Test-Command 'opencode')) {
  Write-Host '  Installing opencode-ai via npm...'
  & npm install -g opencode-ai
  Refresh-Path
}
if (Test-Command 'opencode') { Write-Ok 'OpenCode CLI available' }
else { Write-Warn 'OpenCode CLI not found. Install it with: npm install -g opencode-ai' }

Write-Step 'Installing Python image libraries (Pillow + NumPy)'
if (Test-Command 'python') {
  & python -m pip install --user --quiet pillow numpy
  if ($LASTEXITCODE -eq 0) { Write-Ok 'Python Pillow + NumPy ready' } else { Write-Warn 'pip install pillow numpy returned an error; retry manually if icon generation fails.' }
} else {
  Write-Warn 'python not found; install Python 3 and Pillow + NumPy for the local icon generator.'
}

Write-Step 'Installing Playwright and Chromium'
try {
  $pw = & node -e "try{require.resolve('playwright');console.log('ok')}catch{console.log('missing')}" 2>$null
  if ($pw -ne 'ok') { & npm install -g playwright | Out-Null }
  & npx --yes playwright install chromium
  Write-Ok 'Playwright Chromium ready'
} catch { Write-Warn "Playwright install warning: $($_.Exception.Message)" }

Write-Step 'Installing Node dependencies and building backend + web panel'
Push-Location $Root
try {
  if (-not (Test-Path (Join-Path $Root 'backend\node_modules'))) {
    Write-Host '  backend: npm ci'
    Push-Location (Join-Path $Root 'backend'); & npm ci --no-audit --no-fund; Pop-Location
  }
  Push-Location (Join-Path $Root 'backend'); & npm run build; Pop-Location

  if (-not (Test-Path (Join-Path $Root 'desktop\node_modules'))) {
    Write-Host '  desktop: npm ci'
    Push-Location (Join-Path $Root 'desktop'); & npm ci --no-audit --no-fund; Pop-Location
  }
  $env:VITE_APPFACTORY_WEB = '1'
  Push-Location (Join-Path $Root 'desktop'); & npm run build; Pop-Location
} finally { Pop-Location }

Write-Step 'Preparing local folders and hardware profile'
$DesktopDir = [Environment]::GetFolderPath('Desktop')
if (-not $DesktopDir) { $DesktopDir = Join-Path $UserHome 'Desktop' }
New-Item -ItemType Directory -Force -Path $ConfigDir, $LogDir, (Join-Path $UserHome 'AppFactoryBuilds'), (Join-Path $DesktopDir 'AppFactoryApps') | Out-Null

$sysProfile = & node (Join-Path $Root 'scripts\system-profile-lib.mjs') --json | ConvertFrom-Json
Write-Host "  OS: $($sysProfile.osName) $($sysProfile.arch) | CPU threads: $($sysProfile.cpuThreads) | RAM: $([math]::Round($sysProfile.totalMemMb / 1024, 1)) GB"
Write-Host "  Recommended concurrent build agents: $($sysProfile.recommendedAgents)" -ForegroundColor Green

# Persist helpful user environment variables for future PowerShell sessions.
try {
  [Environment]::SetEnvironmentVariable('APPFACTORY_ANDROID_SDK', $SdkRoot, 'User')
  [Environment]::SetEnvironmentVariable('ANDROID_HOME', $SdkRoot, 'User')
  [Environment]::SetEnvironmentVariable('ANDROID_SDK_ROOT', $SdkRoot, 'User')
  [Environment]::SetEnvironmentVariable('APPFACTORY_MAX_AGENTS', [string]$sysProfile.recommendedAgents, 'User')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $extraPaths = @((Join-Path $SdkRoot 'platform-tools'), (Join-Path $env:APPDATA 'npm')) | Where-Object { $_ -and (Test-Path $_) }
  foreach ($p in $extraPaths) { if ($userPath -notlike "*$p*") { $userPath = "$p;$userPath" } }
  [Environment]::SetEnvironmentVariable('Path', $userPath, 'User')
  Write-Ok 'User environment variables updated (SDK, ADB, max agents)'
} catch { Write-Warn "Could not save user environment variables: $($_.Exception.Message)" }

if (-not (Test-Path (Join-Path $env:ProgramFiles 'Genymobile\Genymotion\gmtool.exe')) -and -not (Test-Path 'C:\Program Files\Genymotion\gmtool.exe')) {
  Write-Warn 'Genymotion Desktop was not detected.'
  Write-Warn 'Download it from https://www.genymotion.com/download/ and create a device named "Genymotion Phone" (or connect an Android phone with USB debugging enabled).'
}

Write-Warn 'OpenCode model login: run "opencode auth login" once and select your OpenCode Go credentials if AppFactory shows OpenCode offline.'

if (-not $NoStart) {
  Write-Step 'Starting AppFactory on Windows'
  & (Join-Path $PSScriptRoot 'start-windows.ps1')
} else {
  Write-Host 'Installation complete. Run .\scripts\start-windows.ps1 to start AppFactory.' -ForegroundColor Green
}
