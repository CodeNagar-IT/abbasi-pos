@echo off
title Abbasi Karyana Store - POS Server
cd /d "%~dp0"

echo ==================================================
echo  Abbasi Karyana Store and General Store - POS
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js 20+ from https://nodejs.org
  pause
  exit /b 1
)

if not exist "packages\shared\dist\index.js" (
  echo [1/3] Building shared package...
  call npm run build --workspace=@abbasi-pos/shared
  if errorlevel 1 (
    echo [ERROR] Failed to build @abbasi-pos/shared.
    pause
    exit /b 1
  )
)

if not exist "apps\pos-desktop\.next\BUILD_ID" (
  echo [2/3] Building production POS desktop app...
  call npm run build --workspace=@abbasi-pos/pos-desktop
  if errorlevel 1 (
    echo [ERROR] Failed to build apps/pos-desktop.
    pause
    exit /b 1
  )
)

echo [3/3] Starting Abbasi POS at http://localhost:3000 ...
echo Keep this window open while using the POS. Close it to stop the server.
echo.

start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000"
call npm --workspace=@abbasi-pos/pos-desktop run start -- -H 127.0.0.1 -p 3000

echo.
echo POS server stopped.
pause
