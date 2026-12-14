@echo off
chcp 65001 >nul
title 一键关闭视觉
set "NODE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
echo 正在关闭视觉（线上 + 本地）...
"%NODE%" "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\vision-toggle.mjs" off
if errorlevel 1 (
  echo.
  echo [失败] 上面有报错信息，把这个窗口截图发给主人。
  pause
  exit /b 1
)
echo.
echo 完成。她调用 screen_look 会提示"视觉已关闭"，读字/点击/部署不受影响。
echo.
pause
