#!/usr/bin/env bash
# Prueba scripts/deploy-auto.sh con un sitio y un servidor de mentira.
set -euo pipefail
SCRIPT="$(cd "$(dirname "$0")" && pwd)/deploy-auto.sh"
T="$(mktemp -d)"
stop_site() { [ ! -f "$T/pid" ] || kill "$(cat "$T/pid")" 2> /dev/null || true; }
trap 'stop_site; rm -rf "${T:?}"' EXIT
export HOME="$T" T NEXT_PUBLIC_SITE_URL=https://sitio.test SERVICE=cerquita PORT=4310 TRIAL_PORT=4311 RETRY_SECONDS=0.3
export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name t; git config --global user.email t@t.test; git config --global init.defaultBranch main

mkdir "$T/bin"; export PATH="$T/bin:$PATH"
cat > "$T/server.js" << 'JS'
const mode = require('fs').readFileSync(__dirname + '/mode', 'utf8').trim()
const live = process.env.PORT === '4310'
if (mode === 'no-arranca') process.exit(1)
const build = require('fs').readFileSync(__dirname + '/.next/BUILD_ID', 'utf8').trim()
require('http').createServer((req, res) => {
  if (req.url.startsWith('/_next/')) {
    res.statusCode = req.url === `/_next/static/${build}/_buildManifest.js` ? 200 : 404
    return res.end()
  }
  const bad = req.headers.host !== 'sitio.test' || (mode === 'roto' && req.url === '/') || (mode === 'roto-en-vivo' && live)
  res.statusCode = bad ? 500 : 200
  res.end(require('fs').readFileSync(__dirname + '/version', 'utf8'))
}).listen(process.env.PORT, '127.0.0.1')
JS
cat > "$T/supabase.js" << 'JS'
const fs = require('fs'), args = process.argv.slice(2).join(' ')
if (args !== 'db push --dry-run --yes --db-url postgres://base/x?y=z') process.exit(1)
const applied = fs.readFileSync(process.env.T + '/applied', 'utf8').split('\n')
const pending = fs.readdirSync('supabase/migrations').filter((f) => !applied.includes(f))
console.log(pending.length ? 'Would push these migrations:\n • ' + pending.join('\n • ') : 'Remote database is up to date.')
JS
cat > "$T/bin/npm" << 'SH'
#!/usr/bin/env bash
set -e
case "$*" in
  ci)
    rm -rf node_modules; mkdir -p node_modules/supabase/dist
    cp "$T/supabase.js" node_modules/supabase/dist/; echo x >> "$T/instalado" ;;
  "run db:push") ls supabase/migrations > "$T/applied"; echo x >> "$T/migrated" ;;
  *) echo "la instancia no debe ejecutar npm $*"; exit 1 ;;
esac
SH
cat > "$T/bin/pm2" << 'SH'
#!/usr/bin/env bash
[ "$1" = restart ] || exit 0
[ ! -f "$T/pid" ] || kill "$(cat "$T/pid")" 2> /dev/null || true
sleep 0.3
cd "$T"; node "$(cat "$T/otra-carpeta" 2> /dev/null || echo "$T/app/.next/standalone")/server.js" > /dev/null 2>&1 &
echo $! > "$T/pid"
SH
command -v flock > /dev/null || printf '#!/bin/sh\n' > "$T/bin/flock"
chmod +x "$T"/bin/*

DEV="$T/dev"
git init -q "$DEV"; cd "$DEV"
mkdir -p scripts supabase/migrations
cp "$SCRIPT" scripts/; echo ok > mode; echo v1 > version; echo 1 > package-lock.json; touch supabase/migrations/20260101000000_uno.sql; ls supabase/migrations > "$T/applied"
printf '.next\n.env.local\nnode_modules\n' > .gitignore
git add -A; git commit -qm v1
git clone -q "$DEV" "$T/app"
mkdir -p "$T/app/.next/standalone/.next"; cp "$T/server.js" mode version "$T/app/.next/standalone/"
cp version "$T/app/.next/standalone/.next/BUILD_ID"
echo 'SUPABASE_DB_URL="postgres://base/x?y=z"' > "$T/app/.env.local"
pm2 restart cerquita

PACKAGE="$T/paquete.tar.gz"
pack() { tar -czf "$PACKAGE" -C "$T/paquete" .; }
prepare() { # el paquete que GitHub armaría para el último commit
  rm -rf "$T/paquete"; mkdir -p "$T/paquete/.next"
  cp "$T/server.js" mode version "$T/paquete/"; cp version "$T/paquete/.next/BUILD_ID"
  git rev-parse HEAD > "$T/paquete/.revision"
}
change() { echo "$1" > version; echo "$2" > mode; git add -A; git commit -qm "$1"; prepare; pack; }
order() { echo "${2:-$(git rev-parse HEAD)} ${1:-false} $(sha256sum < "$PACKAGE" | cut -c1-64)"; }
run() { SSH_ORIGINAL_COMMAND="$(order "${1:-}" "${2:-}")" bash "$T/app/scripts/deploy-auto.sh" < "${SENT:-$PACKAGE}" > "$T/out" 2>&1; }
online() { curl -s -H 'Host: sitio.test' "http://127.0.0.1:$PORT/"; }
expect() { # descripción, resultado esperado (0 = bien, 1 = rechazado), versión en línea
  local got=0; run "${4:-}" "${5:-}" || got=1
  sleep 0.5
  if [ "$got" != "$2" ] || [ "$(online)" != "$3" ]; then
    echo "FALLA: $1 (salida $got, en línea '$(online)')"; cat "$T/out" "$T/cerquita-deploy.log"; exit 1
  fi
  echo "ok: $1"
}

# El paquete se rechaza por el motivo esperado, aunque la base ya tenga permiso.
rejects() { # descripción, motivo
  expect "$1" 1 v2 true
  grep -q "$2" "$T/out" || { echo "FALLA: $1 (otro motivo)"; cat "$T/out"; exit 1; }
  [ ! -f "$T/migrated" ] || { echo "FALLA: $1 (aplicó la base)"; exit 1; }
}

change v2 ok;            expect "publica una versión sana" 0 v2
cmp "$T/app/.env.local" "$T/app/.next/standalone/.env.local"
change v3 no-arranca;    expect "si no arranca, el sitio sigue" 1 v2
grep -q "El sitio sigue con la anterior" "$T/out"
change v4 roto;          expect "si una página falla, no se publica" 1 v2
change v5 roto-en-vivo;  expect "si falla ya publicada, vuelve atrás" 1 v2
grep -q "volvió a la anterior" "$T/out"
touch supabase/migrations/20260102000000_dos.sql
change v6 ok;            expect "un cambio de base de datos espera aprobación" 1 v2
[ ! -f "$T/migrated" ]
[ "$(wc -l < "$T/instalado")" -eq 1 ] || { echo "FALLA: reinstaló las mismas dependencias"; exit 1; }
head -c 200 "$PACKAGE" > "$T/cortado"
SENT="$T/cortado" rejects "un paquete que llega cortado no se publica" "no es el que armó GitHub"
SENT=/dev/null rejects "sin paquete no se publica" "no es el que armó GitHub"
cp "$T/cortado" "$PACKAGE"; rejects "un paquete dañado no se publica" "está dañado"
git rev-parse HEAD~1 > "$T/paquete/.revision"; pack
rejects "un paquete de otro commit no se publica" "es de otro commit"
prepare; rm "$T/paquete/server.js"; pack
rejects "un paquete sin server.js no se publica" "no trae server.js"
prepare; mkdir "$T/paquete/sub"; touch "$T/paquete/sub/.env.production"; pack
rejects "un paquete con archivos .env no se publica" "trae archivos .env"
echo 2 > package-lock.json; change v6 ok
expect "con aprobación aplica la base y publica" 0 v6 true
[ "$(wc -l < "$T/migrated")" -eq 1 ]
[ "$(wc -l < "$T/instalado")" -eq 2 ] || { echo "FALLA: no instaló las dependencias nuevas"; exit 1; }
expect "un commit viejo no reemplaza al nuevo" 0 v6 false "$(git rev-parse HEAD~1)"
echo 20260101000000_uno.sql > "$T/applied"
expect "detecta cambios de la base que ya estaban en la instancia" 1 v6
expect "y los aplica con aprobación" 0 v6 true
mv "$T/applied" "$T/guardado"
expect "si no puede revisar la base, no publica" 1 v6
mv "$T/guardado" "$T/applied"
change v7 ok
SSH_ORIGINAL_COMMAND="$(order)" bash "$T/app/scripts/deploy-auto.sh" < "$PACKAGE" 2>&1 | :
[ "$(online)" = v7 ] || { echo "FALLA: se detuvo al perder la conexión"; exit 1; }
echo "ok: termina aunque GitHub se desconecte"
cp -r "$T/app/.next/standalone" "$T/fija"; echo "$T/fija" > "$T/otra-carpeta"
change v7b ok;           expect "si el servicio arranca otra carpeta, no lo da por publicado" 1 v7
grep -q "responde otra versión" "$T/out"
rm "$T/otra-carpeta"; pm2 restart cerquita
git switch -qc rama; change v8 ok
expect "un commit fuera de main se rechaza" 1 v7
git switch -q main
echo x >> "$T/app/version"
change v9 ok;            expect "con archivos tocados a mano no publica" 1 v7
good="$(order)"
for bad in "main false" "${good% *}" "$good; id" "$good x" "${good/false/\$(id)}" "$good"$'\nid' "publico x" "publico; id" "setup"; do
  got=0; SSH_ORIGINAL_COMMAND="$bad" bash "$T/app/scripts/deploy-auto.sh" setup > /dev/null 2>&1 || got=$?
  [ "$got" = 2 ] || { echo "FALLA: aceptó la orden '$bad'"; exit 1; }
done
echo "ok: rechaza cualquier otra orden"

printf 'NEXT_PUBLIC_A=baja\nNEXT_PUBLIC_FIN=1' > "$T/app/.env"
printf '%b' 'SECRETO=1\nSECRETO=x NEXT_PUBLIC_B=2\nSECRETO="NEXT_PUBLIC_C=3"\n' \
  '# NEXT_PUBLIC_D=4\n  # NEXT_PUBLIC_E=5\n  SECRETO=6\n  NEXT_PUBLIC_F=a\0361o\n' \
  'export SECRETO=8\nexport NEXT_PUBLIC_G=9\nMI_NEXT_PUBLIC_H=10\nNEXT_PUBLIC_\n' \
  'NEXT_PUBLIC_I=11\r\nSECRETO=12\r\nNEXT_PUBLIC_J=13\rSECRETO=14\nNEXT_PUBLIC_A=alta\n' > "$T/app/.env.local"
public=$(SSH_ORIGINAL_COMMAND=publico bash "$T/app/scripts/deploy-auto.sh" 2>&1)
[ "$public" = 'NEXT_PUBLIC_A=baja
NEXT_PUBLIC_FIN=1
  NEXT_PUBLIC_F='$'a\361o''
export NEXT_PUBLIC_G=9
NEXT_PUBLIC_I=11
NEXT_PUBLIC_J=13
NEXT_PUBLIC_A=alta' ] || { echo "FALLA: publico mostró otra cosa:"; echo "$public"; exit 1; }
echo "ok: publico solo muestra los ajustes públicos, de menor a mayor prioridad"
