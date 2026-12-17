#!/bin/zsh
cd "${0:A:h}" || exit 1
umask 077
if [[ ! -f .env ]]; then
  cp -n .env.example .env || exit 1
fi
chmod 600 .env || exit 1
open -t "$PWD/.env"
