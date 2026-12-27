@echo off
setlocal
cd /d "%~dp0.."
echo ============================================================
echo   AppFactory AI - Worker Node Installer (Windows)
echo ============================================================
set /p CENTRAL=Central AppFactory URL (e.g. http://192.168.1.20:8088): 
set /p TOKEN=One-time enrollment token (from Dashboard - Worker Network): 
set /p WNAME=Friendly device name [%COMPUTERNAME%]: 
if "%WNAME%"=="" set WNAME=%COMPUTERNAME%
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-worker-windows.ps1" -CentralUrl "%CENTRAL%" -EnrollmentToken "%TOKEN%" -Name "%WNAME%"
echo.
pause
