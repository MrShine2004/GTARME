@echo off
setlocal
rem Use local geometry for the optional WebGL camera without changing .env.
set "MAP_PROFILE=standard"
call "%~dp0start-lan.cmd" "%~1" "%~2"
exit /b %errorlevel%
