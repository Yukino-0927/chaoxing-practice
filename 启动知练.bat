@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || goto failed
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" 2>nul
if errorlevel 1 (
    echo 请先安装 Node.js 22 或更高版本，再重新双击启动知练。
    echo https://nodejs.org/
    goto failed
)
node.exe "gateway\server.mjs"
if errorlevel 1 goto failed
popd
exit /b 0

:failed
pause
exit /b 1
