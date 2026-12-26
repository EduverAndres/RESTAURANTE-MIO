#!/usr/bin/env bash
# Cierra las semanas terminadas de las tiendas. Lo llama el crontab de la
# instancia cada lunes (docs/DESPLIEGUE-AUTOMATICO.md); repetirlo no hace daño.
#
#   bash scripts/cierre-semanal.sh
#   PORT=3001 bash scripts/cierre-semanal.sh
#
# Muestra solo cantidades. Termina con error si algo no se pudo cerrar. Si no
# llega a la app (apagada, otra clave u otro puerto) nadie recibe aviso: la
# alerta de Administración → Liquidaciones es la que lo muestra.
set -euo pipefail

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"

secret="${CRON_SECRET:-}"
# De menor a mayor prioridad, como los lee Next.
if [ -z "$secret" ]; then
  for file in .env .env.production .env.local .env.production.local; do
    line=$(grep -hE '^CRON_SECRET=' "$APP/$file" 2> /dev/null | tail -n 1 | tr -d "\r\"' " || true)
    [ -z "$line" ] || secret="${line#*=}"
  done
fi
[[ "$secret" =~ ^[A-Za-z0-9._~+/=-]{32,}$ ]] ||
  { echo "ERROR: falta CRON_SECRET en .env.local, o tiene menos de 32 caracteres." >&2; exit 1; }

printf '%s ' "$(date '+%F %T')"
# La clave va por la entrada: como argumento, cualquiera la vería con `ps`.
printf 'header = "Authorization: Bearer %s"\n' "$secret" |
  curl -sS -f -m 600 -X POST --config - "http://127.0.0.1:$PORT/api/cron/weekly-close" ||
  {
    cat >&2 << EOF
ERROR: el cierre semanal no terminó bien. Según lo que dice curl arriba:
  - no pudo conectar: la app está apagada o el puerto no es $PORT.
  - 401: la clave no es la que tiene la app. Publica de nuevo después de cambiarla.
  - 500 u otro: el detalle está en los registros de la app.
Las semanas sin cerrar se ven en Administración → Liquidaciones.
EOF
    exit 1
  }
echo
