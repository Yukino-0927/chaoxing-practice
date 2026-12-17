@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || goto failed
if not exist ".env" (
    copy /-Y ".env.example" ".env" <nul >nul || goto failed
)
start "" "%SystemRoot%\System32\notepad.exe" "%CD%\.env" || goto failed
popd
exit /b 0

:failed
echo 无法打开模型配置。请确认已完整解压到可写目录，且存在 .env 或 .env.example 文件。
pause
exit /b 1
