@echo off
chcp 65001 >nul
rem Snapshot original memory documents before the 01:00 session rollover
cd /d "%~dp0.."
node scripts\pre-rollover-backup.mjs >> state\pre-rollover-backup.log 2>&1
exit /b 0
