@echo off
setlocal EnableExtensions
rem ------------------------------------------------------------------------
rem  Runs the Asciiwraps Modloader straight from this folder (no build needed).
rem  Changes to the files here apply the next time you start it.
rem  Logins and settings are the same as the installed app's
rem  (%APPDATA%\Asciilands Desktop).
rem ------------------------------------------------------------------------
cd /d "%~dp0"
title Asciiwraps Modloader

where node >nul 2>nul
if errorlevel 1 goto nonode

if exist "node_modules\electron\package.json" if exist "node_modules\css-tree\package.json" goto ready
echo  First start: installing what the app needs (1-3 minutes).
echo  Lines starting with "npm warn" are normal.
echo.
if exist "package-lock.json" (
  call npm ci --no-audit --no-fund
) else (
  call npm install --no-audit --no-fund
)
if errorlevel 1 (
  echo.
  echo  Installing failed. Check your internet connection and try again.
  goto failed
)
:ready

call node node_modules\electron\install.js
if errorlevel 1 (
  echo.
  echo  Could not download Electron. Check your internet connection and try again.
  goto failed
)

echo  Starting Asciiwraps Modloader...
call node node_modules\electron\cli.js . %*
if errorlevel 1 (
  echo.
  echo  Asciiwraps Modloader stopped with an error ^(see above^).
  goto failed
)
exit /b 0

:nonode
echo  Node.js is not installed (or Windows cannot find it yet).
echo  Install the "LTS" version from https://nodejs.org/ (default options are
echo  fine), close this window, and double-click play.bat again. If it still
echo  says this, restart your computer.
goto failed

:failed
echo.
pause
exit /b 1
