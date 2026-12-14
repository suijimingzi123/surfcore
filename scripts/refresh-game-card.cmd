@echo off
chcp 65001 >nul
rem Rebuild game memory card (independent forgetting), daily 04:05
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
node scripts\game-card.mjs >> state\game-card.log 2>&1
exit /b 0
