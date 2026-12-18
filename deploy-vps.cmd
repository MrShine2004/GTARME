@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul || (
  echo Install Node.js 22 or 24 and add it to PATH.
  pause
  exit /b 1
)
node.exe scripts\deploy-vps.cjs
set "RESULT=%errorlevel%"
popd
pause
exit /b %RESULT%
