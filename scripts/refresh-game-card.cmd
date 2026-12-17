@echo off
chcp 65001 >nul
rem Rebuild game memory card (independent forgetting), daily 04:05
cd /d "%~dp0.."
node scripts\game-card.mjs >> state\game-card.log 2>&1
exit /b 0
