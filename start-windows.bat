@echo off
REM Ziyara - start script for Windows
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org
  pause
  exit /b 1
)
echo Starting Ziyara on http://localhost:8080
start "" http://localhost:8080
node server.js
pause
