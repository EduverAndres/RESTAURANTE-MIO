// Copia diaria de la base. Corre por cron en la instancia:
//   node --env-file=.env.production --env-file=.env.local scripts/respaldo-diario.mjs
// Supabase gratis no guarda copias, y la instancia está en otro proveedor.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const GUARDAR = 14
const NOMBRE = /^cerquita-\d{4}-\d{2}-\d{2}\.dump$/
const direccion = process.env.SUPABASE_DB_URL
// Sin canParse, el error de URL imprimiría la dirección con la contraseña.
if (!direccion || !URL.canParse(direccion))
  throw new Error('Falta SUPABASE_DB_URL o no es una dirección')
const url = new URL(direccion)
const clave = decodeURIComponent(url.password)
if (!clave) throw new Error('SUPABASE_DB_URL no trae contraseña')
// Por el entorno: los argumentos de un proceso los ve cualquier usuario del servidor.
const conexion = {
  PGHOST: url.hostname,
  PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: clave,
  PGDATABASE: url.pathname.slice(1) || 'postgres',
  PGSSLMODE: url.searchParams.get('sslmode') ?? 'prefer',
}

process.umask(0o077)
const carpeta = join(homedir(), 'respaldos-db')
mkdirSync(carpeta, { recursive: true, mode: 0o700 })

function correr(programa, args) {
  const r = spawnSync(programa, args, {
    encoding: 'utf8',
    timeout: 15 * 60_000,
    maxBuffer: 64 << 20,
    env: { ...process.env, ...conexion },
  })
  if (r.status !== 0)
    throw new Error(
      `${programa} falló: ${String(r.error ?? r.stderr)
        .replaceAll(clave, '***')
        .slice(0, 600)}`,
    )
  return r.stdout
}

const dia = new Date().toLocaleDateString('en-CA', {
  timeZone: 'America/Bogota',
})
const parcial = join(carpeta, 'parcial.dump')
// Si algo falla no queda media copia; cuando todo sale bien ya cambió de nombre.
process.on('exit', () => rmSync(parcial, { force: true }))
correr('pg_dump', [
  '-Fc',
  '--no-owner',
  '-n',
  'public',
  '-n',
  'auth',
  '-n',
  'storage',
  '-f',
  parcial,
])

// Leerla entera prueba que no quedó cortada.
correr('pg_restore', ['-f', '/dev/null', parcial])
const tablas =
  correr('pg_restore', ['--list', parcial]).match(/TABLE DATA public /g)
    ?.length ?? 0
// Las migraciones crean 44 tablas públicas: menos de 40 es una copia incompleta, no una limpieza.
if (tablas < 40) throw new Error(`La copia solo trae ${tablas} tablas`)
const archivo = join(carpeta, `cerquita-${dia}.dump`)
renameSync(parcial, archivo)

// Solo se borran las viejas cuando la nueva ya está comprobada.
const copias = readdirSync(carpeta)
  .filter((f) => NOMBRE.test(f))
  .sort()
for (const vieja of copias.slice(0, -GUARDAR)) rmSync(join(carpeta, vieja))
console.log(
  `${new Date().toISOString()} copia lista: ${tablas} tablas, ${Math.round(statSync(archivo).size / 1024)} KB, ${Math.min(copias.length, GUARDAR)} guardadas`,
)
