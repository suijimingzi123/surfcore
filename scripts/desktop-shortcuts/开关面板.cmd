@echo off
title ¿ª¹ØÃæ°å
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 3199 -InformationLevel Quiet -WarningAction SilentlyContinue)) { Start-Process -WindowStyle Hidden -FilePath 'C:\Program Files\nodejs\node.exe' -ArgumentList 'D:\dafeiyu-code\default-workspace\surfcore-main\scripts\switches-server.mjs' }"
timeout /t 1 >nul
start "" "http://127.0.0.1:3199/switches?token=c8dc87ada4974ea49c388a4ab6879231"
