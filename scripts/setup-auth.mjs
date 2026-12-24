// Connects the hosted Supabase project to the services that send sign-up,
// password and verification messages: Resend (email) and Twilio Verify (SMS).
// Run by the owner; asks for each key and stores none of them here:
//
//   node --env-file=.env.local scripts/setup-auth.mjs
import { resolveTxt } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

const SITE = 'https://cerquita.online'
const SENDER = 'hola@cerquita.online'
const TEMPLATES = [
  'confirmation',
  'recovery',
  'magic_link',
  'email_change',
  'invite',
  'reauthentication',
]
// Ids from supabase/seed.sql, the same list as scripts/test-accounts.mjs.
const SEED_IDS = '01 11 12 13 14 15 16 21 22 23 31 32'
  .split(' ')
  .map((n) => `10000000-0000-4000-8000-0000000000${n}`)

const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const publicKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const secretKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY

let muted = false
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk)
    done()
  },
})
const rl = createInterface({
  input: process.stdin,
  output,
  terminal: process.stdin.isTTY,
})
const ask = async (question) => (await rl.question(question)).trim()
async function askSecret(question) {
  process.stdout.write(`${question} (no se ve al pegar): `)
  muted = true
  const answer = await ask('')
  muted = false
  process.stdout.write('\n')
  return answer
}

async function call(url, { key, ...init } = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
      'Content-Type': 'application/json',
    },
  })
  const body = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, body }
}

function templateSettings() {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const config = read('../supabase/config.toml')
  return Object.fromEntries(
    TEMPLATES.flatMap((name) => {
      const subject = config.match(
        new RegExp(
          `\\[auth\\.email\\.template\\.${name}\\]\\s+subject = "([^"]+)"`,
        ),
      )?.[1]
      if (!subject) throw new Error(`Falta el asunto de ${name} en config.toml`)
      return [
        [`mailer_subjects_${name}`, subject],
        [
          `mailer_templates_${name}_content`,
          read(`../supabase/templates/${name}.html`),
        ],
      ]
    }),
  )
}

async function main() {
  const ref = projectUrl && new URL(projectUrl).hostname.split('.')[0]
  if (!ref || !publicKey || !secretKey)
    throw new Error('Faltan los datos de Supabase en .env.local')

  // Working recovery emails for an address on someone else's domain would
  // hand that person the account.
  for (const id of SEED_IDS) {
    const seed = await call(`${projectUrl}/auth/v1/admin/users/${id}`, {
      key: secretKey,
    })
    if (!seed.ok && seed.status !== 404)
      throw new Error(`Supabase respondió ${seed.status}`)
    if (seed.body.email?.endsWith('@tienda.app'))
      throw new Error('Primero ejecuta scripts/test-accounts.mjs')
  }

  console.log(
    'Crea un token en https://supabase.com/dashboard/account/tokens\n(puedes borrarlo al terminar).\n',
  )
  const token = await askSecret('Token de Supabase')
  const api = `${process.env.SUPABASE_API_URL ?? 'https://api.supabase.com'}/v1/projects/${ref}/config/auth`
  const current = await call(api, { key: token })
  if (!current.ok)
    throw new Error(`Supabase no aceptó el token (${current.status})`)

  const before = current.body
  console.log(`
Así está hoy:
  Dirección del sitio   ${before.site_url}
  Servidor de correo    ${before.smtp_host || 'ninguno: solo le escribe a tu equipo'}
  Ingreso por SMS       ${before.external_phone_enabled ? 'encendido' : 'apagado'}
`)

  const allowed = (before.uri_allow_list || '').split(',').filter(Boolean)
  const next = {
    site_url: SITE,
    uri_allow_list: [
      ...new Set([...allowed, `${SITE}/**`, 'http://localhost:3000/**']),
    ].join(','),
    mailer_otp_exp: 86400,
    // The emails promise 24 hours; a longer code keeps that window unguessable.
    mailer_otp_length: 10,
    ...templateSettings(),
  }

  const verified = await resolveTxt('resend._domainkey.cerquita.online').catch(
    () => null,
  )
  if (!verified)
    console.log(
      'AVISO: cerquita.online no está verificado en Resend y los correos no saldrán.\nAgrégalo en https://resend.com/domains antes de seguir.\n',
    )
  console.log('Correo (https://resend.com/api-keys). Enter para no cambiarlo.')
  const resendKey = await askSecret('Clave de Resend')
  if (resendKey) {
    Object.assign(next, {
      smtp_host: 'smtp.resend.com',
      smtp_port: '465',
      smtp_user: 'resend',
      smtp_pass: resendKey,
      smtp_admin_email: SENDER,
      smtp_sender_name: 'Cerquita',
      rate_limit_email_sent: 100,
    })
  }

  console.log('\nSMS (Twilio → Verify). Enter para dejarlo como está.')
  const twilio = await ask('Account SID: ')
  if (twilio) {
    Object.assign(next, {
      sms_provider: 'twilio_verify',
      sms_twilio_verify_account_sid: twilio,
      sms_twilio_verify_auth_token: await askSecret('Auth Token'),
      sms_twilio_verify_message_service_sid: await ask('Verify Service SID: '),
      external_phone_enabled: true,
    })
  }

  const go = await ask('\n¿Guardo estos cambios en el sitio real? [s/N] ')
  if (!/^s[ií]?$/i.test(go)) return console.log('No se cambió nada.')

  const saved = await call(api, {
    key: token,
    method: 'PATCH',
    body: JSON.stringify(next),
  })
  if (!saved.ok)
    throw new Error(
      `Supabase no guardó los cambios (${saved.status}): ${saved.body.message ?? ''}`,
    )
  console.log('Guardado.')

  const email = await ask(
    '\nCorreo de tu cuenta, para enviarte uno de prueba: ',
  )
  if (!email) return
  const sent = await call(
    `${projectUrl}/auth/v1/recover?redirect_to=${encodeURIComponent(`${SITE}/auth/callback?next=/account/reset-password`)}`,
    { key: publicKey, method: 'POST', body: JSON.stringify({ email }) },
  )
  if (!sent.ok)
    throw new Error(
      `El correo no salió (${sent.status}): ${sent.body.msg ?? sent.body.message ?? ''}. Revisa la clave y el dominio en Resend`,
    )
  console.log(
    'Enviado. Si esa cuenta existe, llega en un minuto (mira también en spam).',
  )
}

main()
  .catch((error) => {
    console.error(`\nERROR: ${error.message}.`)
    process.exitCode = 1
  })
  .finally(() => rl.close())
