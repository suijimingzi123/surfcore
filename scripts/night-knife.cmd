@echo off
chcp 65001 >nul
rem Night knife: zero-token memory tidy-up (subtract only, never rewrite). Daily 04:30.
rem Design: ????-??????-2026-12-12.md section 20
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
node scripts\night-knife.mjs --apply >> state\night-knife.log 2>&1
exit /b 0
