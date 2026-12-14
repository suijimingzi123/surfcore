@echo off
title 教她按钮
echo.
set /p NAME=按钮叫什么名字（比如 开始行动）：
if "%NAME%"=="" goto :eof
set /p SCR=属于哪个界面（直接回车=自动认）：
echo.
"C:\Program Files\nodejs\node.exe" "D:\dafeiyu-code\default-workspace\surfcore-main\scripts\teach-cli.mjs" button "%NAME%" %SCR%
echo.
pause
