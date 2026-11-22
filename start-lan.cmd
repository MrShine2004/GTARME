@echo off
setlocal EnableExtensions DisableDelayedExpansion

set "LAN_PYTHON=C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt\dependencies\python\python.exe"
set "LAN_ADDRESS=192.168.1.249"
set "LAN_PREFIX=24"
set "LAN_PORT=8080"
set "LAN_URL=http://%LAN_ADDRESS%:%LAN_PORT%"
set "LAN_SCRIPT=%~dp0serve-lan.py"
set "LAN_PID="
set "LAN_WILDCARD_PID="

for /f "tokens=1-5" %%A in ('netstat.exe -ano -p tcp') do if /i "%%A"=="TCP" if "%%C"=="0.0.0.0:0" (
  if "%%B"=="%LAN_ADDRESS%:%LAN_PORT%" set "LAN_PID=%%E"
  if "%%B"=="0.0.0.0:%LAN_PORT%" set "LAN_WILDCARD_PID=%%E"
)
if not defined LAN_PID if defined LAN_WILDCARD_PID goto occupied
if not defined LAN_PID goto start

"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$owner = Get-CimInstance Win32_Process -Filter ('ProcessId = {0}' -f $env:LAN_PID) -ErrorAction SilentlyContinue; $launch = ([string]$owner.CommandLine).Replace([char]34,' '); $bind = [regex]::Escape($env:LAN_ADDRESS + '/' + $env:LAN_PREFIX); if ($owner.ExecutablePath -ieq $env:LAN_PYTHON -and $launch -match '(?:^|[\\/\s])serve-lan\.py(?:\s|$)' -and $launch -match ('(?:^|\s)' + $bind + '\s+' + $env:LAN_PORT + '(?:\s|$)')) { exit 0 }; exit 1" >nul 2>nul
if errorlevel 1 goto occupied

echo The game server is already running.
echo Main:     %LAN_URL%/
echo Advanced: %LAN_URL%/advanced.html
pause
exit /b 0

:occupied
echo Port %LAN_PORT% is already in use. The game server was not started again.
pause
exit /b 1

:start
if not exist "%LAN_PYTHON%" (
  echo The bundled Python executable was not found.
  pause
  exit /b 1
)
if not exist "%LAN_SCRIPT%" (
  echo serve-lan.py must be next to this launcher.
  pause
  exit /b 1
)

echo Keep this window open while playing. Press Ctrl+C to stop the server.
"%LAN_PYTHON%" -u "%LAN_SCRIPT%" "%LAN_ADDRESS%/%LAN_PREFIX%" "%LAN_PORT%"
set "LAN_EXIT=%errorlevel%"
if not "%LAN_EXIT%"=="0" (
  echo The server stopped or could not start. Check the message above.
  pause
)
exit /b %LAN_EXIT%
