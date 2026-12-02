@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "LAN_ADDRESS=%~1"
set "LAN_PORT=%~2"
if not defined LAN_ADDRESS set "LAN_ADDRESS=--lan"
if not defined LAN_PORT set "LAN_PORT=8080"
if not defined SURVIVAL_SAVE_FILE set "SURVIVAL_SAVE_FILE=%~dp0outputs\survival-world.json"

where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 22-24 must be installed and available in PATH.
  pause
  exit /b 1
)

echo Keep this window open while playing. Press Ctrl+C to stop the server.
node.exe "%~dp0serve-lan.cjs" "%LAN_ADDRESS%" "%LAN_PORT%"
set "LAN_EXIT=%errorlevel%"
if not "%LAN_EXIT%"=="0" (
  echo Use start-lan.cmd --lan [PORT] or start-lan.cmd "IP1,IP2" [PORT].
  pause
)
exit /b %LAN_EXIT%
