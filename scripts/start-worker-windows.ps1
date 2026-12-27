#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$UserHome = $env:USERPROFILE
$ConfigDir = Join-Path $UserHome '.config\appfactory'
$LogDir = Join-Path $UserHome '.local\share\appfactory\logs'
$PidFile = Join-Path $ConfigDir 'worker-pid.json'
New-Item -ItemType Directory -Force -Path $LogDir, $ConfigDir | Out-Null

if (Test-Path $PidFile) {
  try {
    $existing = Get-Content $PidFile -Raw | ConvertFrom-Json
    if ($existing.pid) {
      $proc = Get-Process -Id ([int]$existing.pid) -ErrorAction SilentlyContinue
      if ($proc) { Write-Host "[AppFactory Worker] Already running (pid $($existing.pid))."; exit 0 }
    }
  } catch { }
}

# Ensure Android/Java environment variables exist for child build tools.
$sdk = $env:APPFACTORY_ANDROID_SDK
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$env:APPFACTORY_ANDROID_SDK = $sdk
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
if (Test-Path (Join-Path $sdk 'platform-tools')) { $env:Path = "$(Join-Path $sdk 'platform-tools');$env:Path" }

$log = Join-Path $LogDir 'worker-windows.log'
$err = Join-Path $LogDir 'worker-windows.err.log'
$proc = Start-Process -FilePath (Get-Command node).Source -ArgumentList "`"$(Join-Path $PSScriptRoot 'worker-agent.mjs')`"" -WorkingDirectory $Root -RedirectStandardOutput $log -RedirectStandardError $err -WindowStyle Hidden -PassThru
@{ pid = $proc.Id; startedAt = (Get-Date).ToString('o') } | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8
Write-Host "[AppFactory Worker] Started (pid $($proc.Id)). Log: $log" -ForegroundColor Green
