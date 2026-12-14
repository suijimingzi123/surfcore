@echo off
chcp 65001 >nul
rem Related-message collector (zero token).
rem Step 1: related-archive  -> <archive>\QQ\_yuanwen\<date>.jsonl  (real path has Chinese, see script)
rem Step 2: qq-folder-layout -> <archive>\QQ\<date>\yuanwen.md
rem NOTE: keep this file ASCII-only (commands AND comments).
rem       Chinese saved as UTF-8 (no BOM) inside a .cmd breaks cmd.exe parsing:
rem       2026-11-22 this file was rewritten with Chinese rem-lines; the task then
rem       ran for 10 days with exit code 0 but never executed node (log mtime froze).
cd /d "D:\dafeiyu-code\default-workspace\surfcore-main"
node scripts\related-archive.mjs --limit 200 >> state\related-refresh.log 2>&1
set RC=%errorlevel%
node scripts\qq-folder-layout.mjs >> state\related-refresh.log 2>&1
if errorlevel 1 set RC=1
exit /b %RC%
