@echo off
chcp 65001 >nul
rem Memory archive refresh: QQ full memory + Bilibili memory -> memory archive dir (zero token, no model).
rem Scheduled task "SurfCore-MemoryArchiveRefresh" runs this every 10 minutes.
rem NOTE: keep this file ASCII-only; UTF-8 Chinese in a .cmd breaks cmd.exe parsing (see PITFALLS #128).
rem NOTE: no set/FAIL variables here on purpose - "%FAIL%" expanded to an empty string once
rem       (2026-12-02), which would silently turn a failure into exit code 0. Use early exit instead.
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
set LOG=state\memory-archive-refresh.log
echo.>> "%LOG%"
echo ===== %date% %time% ===== >> "%LOG%"
node tools\memory-export.mjs >> "%LOG%" 2>&1
if errorlevel 1 (
  >> "%LOG%" echo [WARN] memory-export failed
  exit /b 1
)
node tools\bili-memory-export.mjs >> "%LOG%" 2>&1
if errorlevel 1 (
  >> "%LOG%" echo [WARN] bili-memory-export failed
  exit /b 1
)
>> "%LOG%" echo done
exit /b 0
