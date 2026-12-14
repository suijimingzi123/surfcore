@echo off
chcp 65001 >nul
title 一键关闭鼠标
echo 正在关闭鼠标控制...
node "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\mouse-toggle.mjs" off
echo.
echo 完成。她再调 mouse_control / click_text / game_deploy 会被拒绝（不会动你的鼠标）。
echo.
pause
