@echo off
rem KNOWVERSE launcher for Windows: double-click this file to play on your PC.
rem First time: installs the packages (needs Node.js and an internet connection). Then builds the game and opens it in your browser.
cd /d "%~dp0"
title KNOWVERSE

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Install the LTS version from https://nodejs.org, then double-click this file again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing packages. This happens only the first time and takes a minute or two...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto failed
)

echo.
echo KNOWVERSE is starting and will open in your browser.
echo Keep this window open while you play. Close it to stop the game.
echo.
call npm run play
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo Something went wrong. Read the message above, or send a screenshot of this window.
pause
exit /b 1
