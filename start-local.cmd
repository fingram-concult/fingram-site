@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
echo Starting local server...
start "fingram dev" cmd /k "npm run dev"
timeout /t 8 /nobreak >nul
start "" "http://localhost:4321/finance/"
