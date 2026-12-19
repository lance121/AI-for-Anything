@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto missing
where npm.cmd >nul 2>&1
if errorlevel 1 goto missing
node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 12 || major === 20 && minor >= 19 ? 0 : 1)"
if errorlevel 1 goto missing
if not exist "node_modules\.bin\vite.cmd" (
  echo Installing dependencies. Internet access is required for this step.
  call npm.cmd ci
  if errorlevel 1 goto failed
)
echo Open the local URL printed below. Keep this window open. Press Ctrl+C to stop.
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0

:missing
echo Install Node.js 24 LTS with npm from https://nodejs.org/ and try again.
pause
exit /b 1

:failed
echo Check the message above and see README.md for troubleshooting.
pause
exit /b 1
