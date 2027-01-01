@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto missing
if exist build.js (
  node build.js
  if errorlevel 1 goto buildFailed
)
node --use-system-ca server.js --open
if errorlevel 1 pause
exit /b
:buildFailed
echo 網頁建置或資料核對失敗，請確認專案檔案完整。
pause
exit /b 1
:missing
echo 請先安裝 Node.js 22.16 以上的長期支援版，再開啟本檔。
echo https://nodejs.org/
pause
