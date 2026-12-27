#requires -Version 5.1
$ErrorActionPreference = 'SilentlyContinue'
$ConfigDir = Join-Path $env:USERPROFILE '.config\appfactory'
$PidFile = Join-Path $ConfigDir 'worker-pid.json'
if (Test-Path $PidFile) {
  try {
    $info = Get-Content $PidFile -Raw | ConvertFrom-Json
    if ($info.pid) {
      Stop-Process -Id ([int]$info.pid) -Force -ErrorAction SilentlyContinue
      Write-Host "[AppFactory Worker] Stopped (pid $($info.pid))."
    }
  } catch { }
  Remove-Item -Force $PidFile -ErrorAction SilentlyContinue
} else {
  Write-Host '[AppFactory Worker] No saved worker process found.'
}
try {
  $rdp = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like '*scripts\worker-agent.mjs*' }
  foreach ($p in $rdp) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host "[AppFactory Worker] Stopped pid $($p.ProcessId)." }
} catch { }
