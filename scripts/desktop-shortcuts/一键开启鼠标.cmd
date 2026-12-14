@echo off
chcp 65001 >nul
title 一键开启鼠标
echo 正在开启鼠标控制...
node "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\mouse-toggle.mjs" on
echo.
echo 完成。她可以点/拖/长按/打字了。
echo （无需重启 DSH）
echo.
pause
