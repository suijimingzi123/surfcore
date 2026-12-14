@echo off
chcp 65001 >nul
rem Daily token report (zero token): scan GUI session usage, then QQ bridge daily report.
rem NOTE: keep this file ASCII-only; UTF-8 Chinese in a .cmd breaks cmd.exe parsing (see PITFALLS #128).
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
node scripts\gui-usage.mjs >> state\token-daily-report.log 2>&1
node scripts\daily-token-report.mjs >> state\token-daily-report.log 2>&1
exit /b %errorlevel%
