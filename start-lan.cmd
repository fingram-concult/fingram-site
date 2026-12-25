@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
echo Starting server for LAN access (phone on the same Wi-Fi)...
start "fingram dev (LAN)" cmd /k "npm run dev -- --host 0.0.0.0"
timeout /t 8 /nobreak >nul
echo.
echo Your IPv4 addresses:
ipconfig | findstr /i "IPv4"
echo.
echo On the phone open: http://YOUR_IP:4321/finance/
echo Example: http://192.168.1.50:4321/finance/
pause
