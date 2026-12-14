@echo off
chcp 65001 >nul
rem Slang bookshelf refresh: state/slang.json -> memory archive slang dir (zero token, no model).
rem Scheduled task "SurfCore-SlangBookshelfRefresh" runs this daily at 04:00.
rem NOTE: keep this file ASCII-only; UTF-8 Chinese in a .cmd breaks cmd.exe parsing (see PITFALLS #128).
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
set LOG=state\slang-bookshelf-refresh.log
echo.>> "%LOG%"
echo ===== %date% %time% ===== >> "%LOG%"
node scripts\slang-bookshelf.mjs >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [WARN] slang-bookshelf failed>> "%LOG%"
  exit /b 1
)
echo OK>> "%LOG%"
exit /b 0
