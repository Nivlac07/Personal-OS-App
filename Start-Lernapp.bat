@echo off
setlocal
cd /d "%~dp0"

echo Pruefe laufende Lernapp-Instanzen...
powershell.exe -NoProfile -Command "$ErrorActionPreference='SilentlyContinue'; Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*src/server/index.ts*' -and $_.CommandLine -like '*lernapp*') -or ($_.CommandLine -like '*Lernapp\t3-home*' -and $_.CommandLine -like '*--port 4331*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4330,4331,4332,4333,4334 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"

if not exist "dist\web\app.js" (
  echo Baue Lernapp Frontend...
  call npm.cmd run build
)

set "LERNAPP_OPEN_APP=1"
node src/server/index.ts
pause
