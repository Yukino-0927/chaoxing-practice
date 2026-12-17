#!/bin/zsh
cd "${0:A:h}" || exit 1
if command -v node >/dev/null; then
  node gateway/server.mjs
elif [[ -x /Applications/ChatGPT.app/Contents/Resources/node ]]; then
  /Applications/ChatGPT.app/Contents/Resources/node gateway/server.mjs
else
  echo '请安装 Node.js 22 或更高版本。'
  read -r '?按回车退出'
fi
