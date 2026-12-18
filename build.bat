@echo off
setlocal EnableExtensions
rem ------------------------------------------------------------------------
rem  Builds Asciilands Desktop from this folder into dist\:
rem    Asciilands-Desktop-<version>-win-x64.zip     unzip anywhere
rem    Asciilands-Desktop-Setup-<version>.exe       the installer (per user)
rem    Asciilands-Desktop-<version>-portable.exe    one exe, runs anywhere
rem    Asciilands-Desktop-<version>-app.asar        the code update (docs\updates.md)
rem    SHA256SUMS.txt                               their checksums
rem
rem    build.bat                        the release files
rem    build.bat --copy-to-documents    also put a copy of the three files
rem                                     in your Documents folder
rem    build.bat --no-pause             do not wait for a key at the end
rem ------------------------------------------------------------------------
cd /d "%~dp0"
title Building Asciilands Desktop

set "NOPAUSE="
for %%A in (%*) do if /i "%%~A"=="--no-pause" set "NOPAUSE=1"

echo.
echo  ==========================================================
echo   Asciilands Desktop - build it yourself
echo  ==========================================================
echo.

rem ---- 1. Node.js
where node >nul 2>nul
if errorlevel 1 goto nonode
for /f "delims=" %%V in ('node -v') do set "NODEV=%%V"
echo  Node.js %NODEV% found.
for /f "tokens=1 delims=." %%M in ("%NODEV:~1%") do set "NODEMAJOR=%%M"
if %NODEMAJOR% LSS 22 (
  echo.
  echo  This Node.js is too old. Please install the current LTS version from
  echo      https://nodejs.org/
  echo  then close this window and run build.bat again.
  goto failed
)
where npm >nul 2>nul
if errorlevel 1 goto nonpm

rem ---- 2. Build tools (first time only)
if exist "node_modules\electron-builder\package.json" goto tools_ready
echo.
echo  Installing the build tools. This is only needed the first time and
echo  takes 1-3 minutes. Lines starting with "npm warn" are normal.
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
:tools_ready

echo.
echo  Checking Electron (downloads about 100 MB the first time)...
call node node_modules\electron\install.js
if errorlevel 1 (
  echo.
  echo  Could not download Electron. Check your internet connection and try again.
  goto failed
)

rem ---- 3. The source itself: nothing from optional local extras in any
rem      file git would share (passes when there is no local term list)
echo.
call node scripts\leak-check.js --repo
if errorlevel 1 (
  echo.
  echo  The repository leak check found something: see the lines marked LEAK.
  goto failed
)

rem ---- 4-6. Build, leak check of the app, installer, portable exe, zip, checksums
echo.
call node scripts\build.js %*
if errorlevel 1 goto failed

echo.
echo  ==========================================================
echo   Finished. The zip, the Setup exe, the portable exe and
echo   SHA256SUMS.txt are in the dist folder:
echo      %CD%\dist
echo  ==========================================================
echo.
if not defined NOPAUSE pause
exit /b 0

:nonode
echo  Node.js is not installed (or Windows cannot find it yet).
echo.
echo  1. Download the "LTS" version from   https://nodejs.org/
echo     (the Windows Installer, .msi; the default options are fine)
echo  2. Install it, then CLOSE this window.
echo  3. Double-click build.bat again.
echo.
echo  If you just installed Node.js and still see this, restart your computer.
goto failed

:nonpm
echo  Node.js was found, but npm (which comes with it) was not.
echo  Reinstall Node.js LTS from https://nodejs.org/ with the default options,
echo  then close this window (or restart your computer) and try again.
goto failed

:failed
echo.
echo  The build did not finish. See the messages above.
echo.
if not defined NOPAUSE pause
exit /b 1
