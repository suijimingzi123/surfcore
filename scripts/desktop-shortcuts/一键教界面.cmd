@echo off
title 教她界面
echo.
set /p NAME=这个界面叫什么（比如 编队、开始行动页）：
if "%NAME%"=="" goto :eof
echo.
"C:\Program Files\nodejs\node.exe" "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\teach-cli.mjs" screen "%NAME%"
echo.
pause
