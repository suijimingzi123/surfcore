@echo off
chcp 65001 >nul
title 一键开启视觉
set "NODE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
echo 正在开启线上视觉（智谱 glm-4v-flash）...
"%NODE%" "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\vision-toggle.mjs" on
if errorlevel 1 (
  echo.
  echo [失败] 上面有报错信息，把这个窗口截图发给主人。
  pause
  exit /b 1
)
echo.
echo 完成。她下次调用 screen_look 就能看图了。
echo （无需重启 DSH，配置是每次调用现读的）
echo.
pause
