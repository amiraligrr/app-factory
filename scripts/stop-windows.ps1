#requires -Version 5.1
<#
.SYNOPSIS
  Stop AppFactory AI processes started in native Windows mode.
#>
$ErrorActionPreference = 'SilentlyContinue'
$UserHome = $env:USERPROFILE
$ConfigDir = Join-Path $UserHome '.config\appfactory'
$pidsFile = Join-Path $ConfigDir 'native-pids.json'

Write-Host '[AppFactory] Stopping native Windows services...'

if (Test-Path $pidsFile) {
  try {
    $items = Get-Content $pidsFile -Raw | ConvertFrom-Json
    foreach ($item in @($items)) {
      if ($item.pid) {
        try {
          Stop-Process -Id ([int]$item.pid) -Force -ErrorAction SilentlyContinue
          Write-Host "  stopped $($item.name) (pid $($item.pid))"
        } catch { }
      }
    }
  } catch { }
  Remove-Item -Force $pidsFile -ErrorAction SilentlyContinue
}

# Fallback: stop processes whose command line points to this AppFactory install.
$rootMarker = (Split-Path -Parent $PSScriptRoot)
Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and (
    ($_.CommandLine -like '*backend\dist\index.js*') -or
    ($_.CommandLine -like '*docker\web-server.mjs*') -or
    ($_.CommandLine -like '*scripts\build-runner.mjs*')
  )
} | ForEach-Object {
  try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host "  stopped pid $($_.ProcessId)" } catch { }
}

# Stop leftover Gradle/Kotlin daemons and the AppFactory OpenCode service (best effort).
Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and (
    ($_.CommandLine -like '*GradleDaemon*') -or
    ($_.CommandLine -like '*KotlinCompileDaemon*')
  )
} | ForEach-Object {
  try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch { }
}

try {
  $listeners = Get-NetTCPConnection -LocalPort 12483 -State Listen -ErrorAction SilentlyContinue
  foreach ($listener in $listeners) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($proc -and $proc.CommandLine -and ($proc.CommandLine -like '*opencode*')) {
      Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue
      Write-Host "  stopped OpenCode service (pid $($listener.OwningProcess))"
    }
  }
} catch { }

Write-Host '[AppFactory] Stopped. Research data and configuration were preserved.' -ForegroundColor Green
