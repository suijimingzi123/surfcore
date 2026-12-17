@echo off
chcp 65001 >nul
rem Keep at most 30 DSH crash logs (host startup failures pile up)
cd /d "%~dp0.."
node scripts\cleanup-crash-logs.mjs >> state\cleanup-crash.log 2>&1
exit /b 0
