#!/bin/sh
# Servidor local ligado: responde por curl. Sem ele, ou se falhar, node direto (que nega se o curl já consumiu a entrada).
aqui=$(dirname "$0")
if [ -e "$aqui/../../servidor.on" ] && command -v curl >/dev/null 2>&1; then
  curl -q -m "$2" -K "$aqui/../../curl-hook.cfg" && exit 0
fi
exec node "$aqui/hook.mjs" "$1"
