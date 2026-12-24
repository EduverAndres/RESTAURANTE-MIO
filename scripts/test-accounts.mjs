// Moves the seeded test accounts of a hosted project off `tienda.app` (a real
// domain that belongs to someone else, who would receive their password-reset
// emails) and gives each one a new random password. Run by the owner:
//
//   node --env-file=.env.local scripts/test-accounts.mjs
//
// The passwords are written only to a file on this computer, never printed.
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const DOMAIN = 'cerquita.online'
// Fixed ids from supabase/seed.sql: no real customer can match one.
const ACCOUNTS = [
  ['01', 'admin', 'Administrador'],
  ['11', 'owner1', 'Restaurante'],
  ['21', 'cliente1', 'Cliente'],
  ['31', 'courier1', 'Domiciliario'],
  ...['12', '13', '14', '15', '16'].map((n) => [
    n,
    `owner${n - 10}`,
    'Restaurante',
  ]),
  ...['22', '23'].map((n) => [n, `cliente${n - 20}`, 'Cliente']),
  ['32', 'courier2', 'Domiciliario'],
].map(([n, name, role]) => ({
  id: `10000000-0000-4000-8000-0000000000${n}`,
  email: `${name}@${DOMAIN}`,
  password: process.env.E2E_PASSWORD || randomBytes(12).toString('base64url'),
  role,
}))

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error(
    'Faltan los datos de Supabase en .env.local. No se cambió nada.',
  )
  process.exit(1)
}

async function admin(id, body) {
  const response = await fetch(`${url}/auth/v1/admin/users/${id}`, {
    method: body ? 'PUT' : 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Supabase respondió ${response.status}`)
  return response.json()
}

async function main() {
  const found = []
  for (const account of ACCOUNTS) {
    const user = await admin(account.id)
    if (user) found.push({ ...account, before: user.email })
  }
  if (!found.length) {
    console.log('No hay cuentas de prueba en esta base. No se cambió nada.')
    return
  }

  console.log(`Base: ${new URL(url).host}\n`)
  for (const a of found) console.log(`  ${a.before}  →  ${a.email}`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(
    '\nTendrán correo y contraseña nuevos, y se cerrarán sus sesiones. ¿Sigo? [s/N] ',
  )
  rl.close()
  if (!/^s[ií]?$/i.test(answer.trim())) {
    console.log('No se cambió nada.')
    return
  }

  // Written before the first change, so a failure halfway loses no password.
  const desktop = join(homedir(), 'Desktop')
  const stamp = new Date().toISOString().slice(0, 19).replace(/\D/g, '')
  const file = join(
    existsSync(desktop) ? desktop : homedir(),
    `cerquita-cuentas-de-prueba-${stamp}.txt`,
  )
  writeFileSync(
    file,
    [
      'Cuentas de prueba de Cerquita. No compartas este archivo.',
      '',
      ...found.flatMap((a) => [a.role, `  ${a.email}`, `  ${a.password}`, '']),
    ].join('\r\n'),
    { mode: 0o600, flag: 'wx' },
  )

  let failed = 0
  for (const { id, email, password } of found) {
    try {
      await admin(id, { email, password, email_confirm: true })
      console.log(`  listo  ${email}`)
    } catch (error) {
      failed++
      console.log(`  FALLÓ  ${email}: ${error.message}`)
    }
  }
  console.log(`\nLas contraseñas están en ${file}`)
  if (failed) {
    console.log(
      `${failed} sin cambiar: conservan los datos anteriores. Vuelve a ejecutarlo.`,
    )
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(`${error.message}. No se cambió nada.`)
  process.exitCode = 1
})
