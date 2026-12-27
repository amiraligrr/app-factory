#requires -Version 5.1
<#
.SYNOPSIS
  AppFactory AI - Windows Worker Node installer.
.DESCRIPTION
  Installs the required Windows tools, registers this computer with the central
  AppFactory server using a one-time enrollment token, and configures a logon
  task that runs the Worker Agent in the background.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\install-worker-windows.ps1 -CentralUrl "http://192.168.1.20:8088" -EnrollmentToken "enr_..." -Name "Ali-PC"
#>
param(
  [Parameter(Mandatory = $true)][string]$CentralUrl,
  [Parameter(Mandatory = $true)][string]$EnrollmentToken,
  [string]$Name = $env:COMPUTERNAME,
  [string]$Model = "",
  [switch]$SkipDeps,
  [switch]$NoSchedule,
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$UserHome = $env:USERPROFILE
$ConfigDir = Join-Path $UserHome '.config\appfactory'

if (-not $SkipDeps) {
  Write-Host '[AppFactory Worker] Installing prerequisites (Node, JDK, Android SDK, OpenCode, Playwright)...' -ForegroundColor Magenta
  & (Join-Path $PSScriptRoot 'install-windows.ps1') -NoStart
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js is required. Install Node.js 22+ and rerun.' -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Force -Path $ConfigDir, (Join-Path $UserHome '.local\share\appfactory\logs') | Out-Null

$workerArgs = @(
  (Join-Path $PSScriptRoot 'worker-agent.mjs'),
  '--central', $CentralUrl,
  '--enroll', $EnrollmentToken,
  '--name', $Name,
  '--no-probe',
  '--once'
)
if ($Model) { $workerArgs += @('--model', $Model) }
Write-Host '[AppFactory Worker] Registering this computer with the central server...' -ForegroundColor Magenta
& node @workerArgs
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Registration failed. Check CentralUrl, the one-time enrollment token, and network access to the central server.' -ForegroundColor Red
  exit 1
}

# Update saved model if provided, preserving the device token file created above.
$workerConfigPath = Join-Path $ConfigDir 'worker.json'
if ($Model -and (Test-Path $workerConfigPath)) {
  $cfg = Get-Content $workerConfigPath -Raw | ConvertFrom-Json
  $cfg | Add-Member -NotePropertyName model -NotePropertyValue $Model -Force
  $cfg | ConvertTo-Json -Depth 8 | Set-Content -Path $workerConfigPath -Encoding UTF8
}

if (-not $NoSchedule) {
  Write-Host '[AppFactory Worker] Configuring automatic start at logon...' -ForegroundColor Magenta
  $startScript = Join-Path $PSScriptRoot 'start-worker-windows.ps1'
  try {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$startScript`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    Register-ScheduledTask -TaskName 'AppFactory Worker' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Write-Host '  Scheduled task "AppFactory Worker" created.' -ForegroundColor Green
  } catch {
    Write-Host "  Could not create scheduled task: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "  Start manually with: $startScript" -ForegroundColor Yellow
  }
}

if (-not $NoStart) {
  & (Join-Path $PSScriptRoot 'start-worker-windows.ps1')
}

Write-Host ''
Write-Host 'AppFactory Worker is installed. It will connect to the central dashboard and appear under Worker Network.' -ForegroundColor Green
Write-Host "Config: $workerConfigPath" -ForegroundColor DarkGray
Write-Host "Stop with: $(Join-Path $PSScriptRoot 'stop-worker-windows.ps1')" -ForegroundColor DarkGray
