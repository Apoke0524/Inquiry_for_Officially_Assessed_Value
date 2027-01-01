@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto missing
node --use-system-ca -e "if(!process.versions.node)process.exit(1)" 2>nul
if errorlevel 1 goto missing
node --use-system-ca src/desktop.js
if errorlevel 1 pause
exit /b
:missing
echo 請先安裝 Node.js 22.16 或更新的長期支援版，再開啟本檔。
echo https://nodejs.org/zh-tw/download
pause
exit /b 1
