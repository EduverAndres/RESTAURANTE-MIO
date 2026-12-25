#!/usr/bin/env bash
# Activa los avisos al celular (web push). Una sola vez, en la instancia:
#   bash activar-avisos.sh
# Crea el par de claves aquí mismo y no lo muestra. Sirve desde la próxima
# publicación, porque la clave pública viaja dentro del sitio compilado.
set -euo pipefail
APP="${APP:-$HOME/RESTAURANTE-MIO}"
ARCHIVO="$APP/.env.production"
if grep -qs '^VAPID_PRIVATE_KEY=.' "$APP/.env.production" "$APP/.env.local"; then
  echo "Los avisos ya estaban activados; no cambié nada."; exit 0
fi
claves=$(cd "${APP}-build" && node -e '
const k = require("web-push").generateVAPIDKeys()
console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}`)')
[ "$(wc -l <<< "$claves")" = 2 ]
cp -p "$ARCHIVO" "$ARCHIVO.bak.$(date +%s)"
printf '\n%s\nVAPID_SUBJECT=mailto:hola@cerquita.online\n' "$claves" >> "$ARCHIVO"
echo "Listo: avisos activados. Funcionan desde la próxima publicación."
