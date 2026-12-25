// Copia diaria de la base. Corre por cron en la instancia:
//   node --env-file=.env.production --env-file=.env.local scripts/respaldo-diario.mjs
// Supabase gratis no guarda copias, y la instancia está en otro proveedor.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const GUARDAR = 14
const NOMBRE = /^cerquita-\d{4}-\d{2}-\d{2}\.dump$/
const url = process.env.SUPABASE_DB_URL
if (!url) throw new Error('Falta SUPABASE_DB_URL')

process.umask(0o077)
const carpeta = join(homedir(), 'respaldos-db')
mkdirSync(carpeta, { recursive: true, mode: 0o700 })

function correr(programa, args) {
  const r = spawnSync(programa, args, { encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 << 20 })
  if (r.status !== 0)
    // El mensaje de error puede traer la dirección de conexión.
    throw new Error(`${programa} falló: ${String(r.error ?? r.stderr).replaceAll(url, '***').slice(0, 600)}`)
  return r.stdout
}

const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
const parcial = join(carpeta, 'parcial.dump')
correr('pg_dump', ['-Fc', '--no-owner', '-n', 'public', '-n', 'auth', '-n', 'storage', '-f', parcial, url])

// Leerla entera prueba que no quedó cortada.
correr('pg_restore', ['-f', '/dev/null', parcial])
const tablas = correr('pg_restore', ['--list', parcial]).match(/TABLE DATA public /g)?.length ?? 0
if (tablas < 40) throw new Error(`La copia solo trae ${tablas} tablas`)
const archivo = join(carpeta, `cerquita-${dia}.dump`)
renameSync(parcial, archivo)

// Solo se borran las viejas cuando la nueva ya está comprobada.
const copias = readdirSync(carpeta).filter((f) => NOMBRE.test(f)).sort()
for (const vieja of copias.slice(0, -GUARDAR)) rmSync(join(carpeta, vieja))
console.log(`${new Date().toISOString()} copia lista: ${tablas} tablas, ${Math.round(statSync(archivo).size / 1024)} KB, ${Math.min(copias.length, GUARDAR)} guardadas`)
