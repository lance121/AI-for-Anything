@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto missing
where npm.cmd >nul 2>&1
if errorlevel 1 goto missing
node -e "const major = Number(process.versions.node.split('.')[0]); process.exit(major >= 22 ? 0 : 1)"
if errorlevel 1 goto missing
if not exist "node_modules\electron\package.json" (
  echo Installing dependencies. Internet access is required for this step.
  call npm.cmd ci
  if errorlevel 1 goto failed
)
echo Starting Xunke desktop app... Keep this window open while running.
call npm.cmd run desktop
if errorlevel 1 goto failed
exit /b 0

:missing
echo Install Node.js 22+ (Node.js 24 LTS recommended) with npm from https://nodejs.org/ and try again.
pause
exit /b 1

:failed
echo Check the message above and see README.md for troubleshooting.
pause
exit /b 1
