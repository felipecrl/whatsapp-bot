#!/bin/bash
# Mantém o bot no ar: se o processo cair (erro, reconexão que falhou), religa em 5s.
# No macOS também impede o Mac de dormir enquanto o bot roda (caffeinate).
# Ctrl+C encerra de vez.
cd "$(dirname "$0")/.." || exit 1
trap 'echo "👋 Encerrado pelo usuário."; exit 0' INT TERM
# avisa o bot que este laço religa ele: o botão "Reiniciar o bot" do painel só funciona assim
export BOT_SUPERVISED=1
while true; do
  if command -v caffeinate >/dev/null 2>&1; then
    caffeinate -is node index.js
  else
    node index.js
  fi
  echo "[$(date '+%d/%m %H:%M:%S')] ⚠️  O bot parou (código $?). Religando em 5s... (Ctrl+C para encerrar)"
  sleep 5
done
