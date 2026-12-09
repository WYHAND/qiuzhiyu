@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist "apps\desktop\lib\frontend\bundle.js" (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:failed
echo 启动失败，请查看上面的错误信息。
pause
exit /b 1
