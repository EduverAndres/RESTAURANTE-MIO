#!/usr/bin/env bash
# Despliegue automático: GitHub Actions lo llama por SSH cuando `main` pasa el CI.
#
#   bash scripts/deploy-auto.sh setup     una sola vez, a mano, en la instancia
#
# Recibe la versión que compiló GitHub, la comprueba, la prueba en otro puerto
# y solo entonces cambia el sitio. Si el cambio falla, vuelve a la anterior.
# La llave de GitHub solo puede ejecutar este archivo, con una de dos órdenes:
#   publico                            muestra los ajustes NEXT_PUBLIC_*
#   <commit> <true|false> <sha256>     publica el paquete que llega por la entrada
set -Eeuo pipefail

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="${APP}-build"
LIVE="$APP/.next/standalone"
PREV="$APP/.next/standalone-prev"
LOG="${HOME}/cerquita-deploy.log"
SERVICE="${SERVICE:-cerquita}"
PORT="${PORT:-3000}"
TRIAL_PORT="${TRIAL_PORT:-3999}"
ENV_FILES=(.env .env.production .env.local .env.production.local)

# Los registros de Actions son públicos: ahí solo llegan estos mensajes. El
# detalle (npm, migraciones) se queda en $LOG.
# Si GitHub se desconecta, el mensaje se pierde pero el despliegue sigue.
say() { printf '%s\n' "$*" >&3 || true; printf '==> %s\n' "$*"; }
fail() { trap - ERR; say "ERROR: $*"; exit 1; }

restart() {
  if command -v pm2 > /dev/null && pm2 describe "$SERVICE" > /dev/null 2>&1; then
    pm2 restart "$SERVICE"
  else
    sudo -n systemctl restart "$SERVICE"
  fi
}

service_exists() {
  { command -v pm2 > /dev/null && pm2 describe "$SERVICE" > /dev/null 2>&1; } ||
    systemctl cat "$SERVICE.service" > /dev/null 2>&1
}

# Next ya copia estos valores en el navegador; ninguna otra línea puede salir.
# Se lee archivo por archivo: uno sin salto final pegaría su última línea a la
# primera del siguiente. Un \r suelto también separa líneas para Next.
public_settings() {
  local file
  for file in "${ENV_FILES[@]}"; do
    [ ! -f "$APP/$file" ] || tr '\r' '\n' < "$APP/$file" |
      grep -aE '^[[:space:]]*(export[[:space:]]+)?NEXT_PUBLIC_[A-Za-z0-9_]+[[:space:]]*=' || true
  done
}

read_site_url() {
  local file line
  site_url="${NEXT_PUBLIC_SITE_URL:-}"
  # De menor a mayor prioridad, como los lee Next.
  if [ -z "$site_url" ]; then
    for file in "${ENV_FILES[@]}"; do
      line=$(grep -hE '^NEXT_PUBLIC_SITE_URL=' "$APP/$file" 2> /dev/null | tail -n 1 | tr -d "\r\"'" || true)
      [ -z "$line" ] || site_url="${line#*=}"
    done
  fi
  [ -n "$site_url" ] || fail "falta NEXT_PUBLIC_SITE_URL en la instancia."
  site_host="${site_url#*://}"; site_host="${site_host%%/*}"
}

# La app redirige a quien llega con otro nombre: se pregunta como lo hace nginx.
responds() {
  [ "$(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "Host: $site_host" \
    -H "X-Forwarded-Proto: ${site_url%%://*}" "http://127.0.0.1:$1$2" || true)" = 200 ]
}

# Criterios de aceptación: base de datos, inicio e ingreso responden 200, y
# quien responde es la versión de la carpeta $2 (un servicio que arranca otra
# carpeta seguiría sano con la versión vieja).
healthy() {
  local path i build
  build=$(cat "$2/.next/BUILD_ID") || return 1
  for ((i = 0; i < 20; i++)); do
    responds "$1" /api/health && break
    sleep "${RETRY_SECONDS:-3}"
  done
  for path in /api/health / /login; do
    responds "$1" "$path" || { say "  no respondió bien: $path"; return 1; }
  done
  responds "$1" "/_next/static/$build/_buildManifest.js" || { say "  responde otra versión: el servicio debe arrancar .next/standalone/server.js"; return 1; }
}

# Deja en $2 el paquete del commit $1, solo si es exactamente el que armó GitHub.
receive() {
  local sha="$1" new="$2" sum="$3" file="$2.tar.gz"
  mkdir -p "$new"
  # El tope evita que una llave robada llene el disco.
  timeout 600 head -c 500000000 <&4 > "$file" || fail "el paquete no terminó de llegar."
  sha256sum --check --status <<< "$sum  $file" || fail "el paquete que llegó no es el que armó GitHub."
  tar -xzf "$file" -C "$new" || fail "el paquete está dañado."
  rm -f "$file"
  grep -qxF "$sha" "$new/.revision" || fail "el paquete es de otro commit."
  [ -f "$new/server.js" ] || fail "el paquete no trae server.js."
  [ -z "$(find "$new" -name '.env*')" ] || fail "el paquete trae archivos .env."
}

deploy() {
  local sha="$1" migrate="$2" sum="$3" new_migrations pending db_url db_note="" file
  # Si se corta la conexión con GitHub, el despliegue termina igual.
  trap '' PIPE HUP
  trap 'say "ERROR: falló el paso anterior. El detalle está en $LOG, en la instancia."' ERR
  exec 9> "$APP/.next/deploy.lock"
  flock -n 9 || fail "ya hay un despliegue en curso."

  cd "$APP"
  service_exists || fail "no existe el servicio $SERVICE."
  read_site_url
  git diff --quiet HEAD || fail "hay archivos cambiados a mano en la instancia (git status)."
  git fetch --quiet origin main
  git merge-base --is-ancestor "$sha" origin/main || fail "ese commit no está en main."
  if [ "$(git rev-parse HEAD)" != "$sha" ] && git merge-base --is-ancestor "$sha" HEAD; then
    say "Ya hay una versión más nueva en línea. No hay nada que hacer."
    return
  fi
  git merge-base --is-ancestor HEAD "$sha" || fail "la instancia tiene commits que no están en main."

  say "1/4 Recibiendo ${sha:0:7} aparte del sitio"
  [ -e "$BUILD/.git" ] || { git worktree prune; git worktree add --detach "$BUILD" "$sha"; }
  git -C "$BUILD" checkout --force --detach "$sha"
  rm -rf "${BUILD:?}/.next"
  receive "$sha" "$BUILD/.next/standalone" "$sum"
  for file in "${ENV_FILES[@]}"; do
    rm -f "${BUILD:?}/${file:?}"
    [ -f "$APP/$file" ] || continue
    cp -p "$APP/$file" "$BUILD/$file"
    install -m 600 "$APP/$file" "$BUILD/.next/standalone/$file"
  done
  cd "$BUILD"
  # La copia vive dentro de node_modules: npm ci la borra al empezar, así que
  # una instalación a medias se repite.
  if ! cmp -s package-lock.json node_modules/.lock-instalado; then
    npm ci
    cp package-lock.json node_modules/.lock-instalado
  fi
  # Se le pregunta a la base: el código de la instancia puede traer cambios que
  # nunca se aplicaron.
  db_url="${SUPABASE_DB_URL:-$(grep '^SUPABASE_DB_URL=' .env.local 2> /dev/null | tail -n 1 | cut -d= -f2- | tr -d "\r\"'" || true)}"
  pending=$(node node_modules/supabase/dist/supabase.js db push --dry-run --yes --db-url "$db_url" 2>&1) || { printf '%s\n' "$pending"; fail "no pude comparar la base de datos. Revisa SUPABASE_DB_URL en el .env.local de la instancia y que no falten en supabase/migrations archivos ya aplicados."; }
  printf '%s\n' "$pending"
  new_migrations=$(grep -oE '[0-9]{14}_[A-Za-z0-9_-]+\.sql' <<< "$pending" | sort -u || true)
  [ -n "$new_migrations" ] || grep -qE 'up to date|"upToDate":true' <<< "$pending" || fail "no entendí la respuesta de la base de datos."
  if [ -n "$new_migrations" ] && [ "$migrate" != true ]; then
    say "Hay cambios de la base de datos sin aplicar y necesitan tu aprobación:"
    say "$new_migrations"
    fail "confirma que hay un respaldo y ejecuta Actions → CI → Run workflow con la casilla marcada."
  fi

  if [ -n "$new_migrations" ]; then
    say "2/4 Aplicando los cambios de la base de datos"
    npm run db:push
    db_note=" Los cambios de la base de datos sí quedaron aplicados."
  else
    say "2/4 Sin cambios en la base de datos"
  fi

  say "3/4 Probando la versión nueva sin tocar el sitio"
  PORT="$TRIAL_PORT" HOSTNAME=127.0.0.1 node .next/standalone/server.js 3>&- 9>&- &
  trial=$!
  trap 'kill "$trial" 2> /dev/null || true' EXIT
  if ! healthy "$TRIAL_PORT" .next/standalone || ! kill -0 "$trial"; then
    fail "la versión nueva no pasó las pruebas. El sitio sigue con la anterior.$db_note"
  fi
  kill "$trial"; wait "$trial" || true

  say "4/4 Cambiando el sitio"
  cd "$APP"
  rm -rf "${APP:?}/.next/standalone-prev"
  mv "$LIVE" "$PREV"
  mv "$BUILD/.next/standalone" "$LIVE"
  if ! { restart 3>&- 9>&- && healthy "$PORT" "$LIVE"; }; then
    rm -rf "${APP:?}/.next/standalone"
    mv "$PREV" "$LIVE"
    restart 3>&- 9>&- || true
    healthy "$PORT" "$LIVE" || fail "la versión nueva falló y la anterior tampoco responde. Revisa el servidor YA.$db_note"
    fail "la versión nueva falló. El sitio volvió a la anterior.$db_note"
  fi
  git merge --ff-only "$sha"
  say "Listo: ${sha:0:7} está en línea."
}

setup() {
  local key ip auth="$HOME/.ssh/authorized_keys"
  exec 3>&1
  for tool in node npm git curl flock ssh-keygen; do
    command -v "$tool" > /dev/null || { echo "ERROR: falta $tool."; exit 1; }
  done
  service_exists || { echo "ERROR: no encontré el servicio '$SERVICE'. Míralo con 'pm2 list' y repite con SERVICE=<nombre>."; exit 1; }
  [ -f "$LIVE/server.js" ] || { echo "ERROR: no encontré $LIVE/server.js. Despliega una vez con scripts/deploy-lightsail.sh."; exit 1; }
  curl -s -o /dev/null -m 10 "http://127.0.0.1:$PORT/api/health" || { echo "ERROR: nada responde en el puerto $PORT. Repite con PORT=<puerto>."; exit 1; }
  git -C "$APP" diff --quiet HEAD || { echo "ERROR: hay archivos cambiados a mano (git status)."; exit 1; }
  [[ "$APP$PATH" != *[[:space:]\"]* ]] || { echo "ERROR: la ruta del proyecto o el PATH tienen espacios."; exit 1; }
  grep -q '^SUPABASE_DB_URL=.' "$APP/.env.local" 2> /dev/null || { echo "ERROR: falta SUPABASE_DB_URL en .env.local (Supabase → Connect)."; exit 1; }
  read_site_url

  key="$(mktemp -d)"
  ssh-keygen -q -t ed25519 -N '' -C cerquita-deploy -f "$key/id"
  mkdir -p -m 700 "$HOME/.ssh"
  touch "$auth"; chmod 600 "$auth"
  cp -p "$auth" "$auth.bak"
  # La llave nueva reemplaza la anterior; las demás llaves no se tocan.
  { grep -v ' cerquita-deploy$' "$auth.bak" || true
    echo "restrict,command=\"PATH=$PATH SERVICE=$SERVICE PORT=$PORT bash $APP/scripts/deploy-auto.sh\" $(cat "$key/id.pub")"
  } > "$auth"
  ip=$(curl -s -m 5 https://checkip.amazonaws.com | tr -d '[:space:]')

  cat << TXT

Listo. En GitHub → Settings → Secrets and variables → Actions:

  Pestaña Variables:
    DEPLOY_HOST      $(whoami)@$ip
    DEPLOY_HOST_KEY  $ip $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
    HEALTH_URL       $site_url

  Pestaña Secrets, con el nombre DEPLOY_SSH_KEY, todo este bloque.
  No lo compartas con nadie ni lo pegues en un chat:

$(cat "$key/id")

TXT
  rm -rf "${key:?}"
}

main() {
  # Por SSH siempre llega una orden: la llave de GitHub no puede pedir `setup`.
  if [ "${1:-}" = setup ] && [ -z "${SSH_ORIGINAL_COMMAND:-}" ]; then
    setup
    return
  fi
  if [ "${SSH_ORIGINAL_COMMAND:-}" = publico ]; then
    public_settings
    return
  fi
  [[ "${SSH_ORIGINAL_COMMAND:-}" =~ ^([0-9a-f]{40})\ (true|false)\ ([0-9a-f]{64})$ ]] ||
    { echo "Uso: bash scripts/deploy-auto.sh setup"; exit 2; }
  exec 3>&1 4<&0 < /dev/null > "$LOG" 2>&1
  deploy "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}"
}

# En una sola línea: el despliegue actualiza este mismo archivo mientras corre.
main "$@"; exit
