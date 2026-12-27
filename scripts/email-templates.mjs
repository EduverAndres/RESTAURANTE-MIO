// Generates the Supabase Auth email templates in supabase/templates/ from one
// shared layout, so every email carries the same identity.
//
//   npm run emails        -> rewrite supabase/templates/*.html
//
// The output is what Supabase renders (Go templates: {{ .SiteURL }},
// {{ .TokenHash }}, {{ .Data.full_name }}, …). Local stacks read it through
// supabase/config.toml; the hosted project needs each file pasted into
// Authentication → Emails → Templates (README, "Auth emails").
//
// Email-client rules followed here: table layout, inline styles (Gmail keeps
// the <style> block, Outlook ignores most of it, so it only adds the mobile
// and dark-mode refinements), no image needed to understand anything, a
// "bulletproof" button that is a real link, and the same link printed as text
// for clients that block buttons. Links carry the token *hash*, never the
// 6-digit code, and only through /auth/callback, which verifies it on the
// server.
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BRAND = 'Cerquita'
// The five "planes del día" of the home page (lib/marketplace/plans-of-day.ts):
// each email wears one, so people recognise the site before reading a word.
const PLANS = {
  rapido: { bg: '#f6b73c', fg: '#2a0d05' },
  fino: { bg: '#1f0509', fg: '#f6dcc8' },
  pizza: { bg: '#e2622e', fg: '#1f0801' },
  noche: { bg: '#0f1533', fg: '#f7c3b1' },
  fresco: { bg: '#cbdc7e', fg: '#12331c' },
}
const INK = '#17110e' // --foreground in app/globals.css
const BRAND_COLOR = '#c2410c' // --brand
const MUTED = '#645c56'
const BORDER = '#dcd8d3'
const BACKGROUND = '#f5f3f0'
const FONT = "Archivo,'Helvetica Neue',Helvetica,Arial,sans-serif"

const GREETING =
  '{{ if .Data.full_name }}Hola, {{ .Data.full_name }}:{{ else }}Hola:{{ end }}'

/** Link that lands on /auth/callback, which verifies the hash server-side. */
function callbackLink(type, next) {
  const nextParam = next ? `&amp;next=${encodeURIComponent(next)}` : ''
  return `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&amp;type=${type}${nextParam}`
}

/**
 * The sign-up link also carries where the person was going. Last and encoded
 * on purpose: Supabase answers the bare site URL when the app's redirect is
 * not allow-listed, and that must not break the link.
 */
const SIGNUP_LINK = `${callbackLink('signup')}&amp;redirect_to={{ .RedirectTo | urlquery }}`

function paragraph(html) {
  return `<p style="margin:0 0 16px 0;font-size:17px;line-height:26px;color:${INK};">${html}</p>`
}

function button(href, label) {
  return `
            <tr>
              <td class="px" style="padding:12px 40px 8px 40px;">
                <table role="presentation" class="btn" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="center" bgcolor="${INK}" style="background-color:${INK};border-radius:4px;">
                      <a href="${href}" target="_blank" style="display:inline-block;padding:18px 32px;font-family:${FONT};font-size:17px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:4px;">${label}</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`
}

function fallbackLink(href) {
  return `
            <tr>
              <td class="px" style="padding:20px 40px 0 40px;">
                <p class="foot" style="margin:0 0 6px 0;font-size:13px;line-height:20px;color:${MUTED};">¿El botón no funciona? Copia y pega este enlace en tu navegador:</p>
                <p style="margin:0;font-size:13px;line-height:20px;word-break:break-all;"><a class="link" href="${href}" target="_blank" style="color:${BRAND_COLOR};text-decoration:underline;">${href}</a></p>
              </td>
            </tr>`
}

function notice(html) {
  return `
            <tr>
              <td class="px" style="padding:24px 40px 0 40px;">
                <p class="notice" style="margin:0;padding-top:20px;border-top:2px dashed ${BORDER};font-size:14px;line-height:22px;color:${MUTED};">${html}</p>
              </td>
            </tr>`
}

function code(token) {
  return `
            <tr>
              <td class="px" style="padding:8px 40px 8px 40px;">
                <p class="code" style="margin:0;font-family:${FONT};font-size:52px;line-height:60px;font-weight:800;letter-spacing:6px;color:${INK};">${token}</p>
              </td>
            </tr>`
}

/** The home page's row of plans, as a thin strip that closes every email. */
const STRIP = Object.values(PLANS)
  .map(
    ({ bg }) =>
      `<td width="20%" bgcolor="${bg}" style="height:10px;background-color:${bg};font-size:0;line-height:0;">&nbsp;</td>`,
  )
  .join('')

function layout({ title, preheader, heading, plan, intro, rows }) {
  const { bg, fg } = PLANS[plan]
  return `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${title}</title>
    <style>
      @media only screen and (max-width: 600px) {
        .outer { padding: 0 !important; }
        .px { padding-left: 24px !important; padding-right: 24px !important; }
        .btn { width: 100% !important; }
        .btn a { display: block !important; }
        h1 { font-size: 42px !important; line-height: 42px !important; }
        .code { font-size: 42px !important; }
      }
      @media (prefers-color-scheme: dark) {
        .bg { background-color: #0e0d0b !important; }
        .card { background-color: #1d1a17 !important; }
        .card .body p, .card .code { color: #f3efe8 !important; }
        .card .notice, .card .foot { color: #a89f93 !important; border-color: #3a342c !important; }
        .card .link { color: #f97316 !important; }
        .btn td, .btn a { background-color: #f3efe8 !important; color: #17110e !important; }
      }
    </style>
  </head>
  <body class="bg" style="margin:0;padding:0;background-color:${BACKGROUND};font-family:${FONT};-webkit-text-size-adjust:100%;">
    <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;color:transparent;">${preheader}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
    <table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BACKGROUND};">
      <tr>
        <td class="outer" align="center" style="padding:40px 16px;">
          <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#ffffff;">
            <tr>
              <td class="px" bgcolor="${bg}" style="padding:32px 40px 36px 40px;background-color:${bg};">
                <p style="margin:0 0 72px 0;font-size:24px;line-height:28px;font-weight:700;letter-spacing:-0.02em;color:${fg};">${BRAND.toLowerCase()}.</p>
                <h1 style="margin:0;font-size:56px;line-height:54px;font-weight:800;letter-spacing:-0.035em;color:${fg};">${heading}</h1>
              </td>
            </tr>
            <tr>
              <td class="px body" style="padding:32px 40px 0 40px;">
                <p style="margin:0 0 12px 0;font-size:17px;line-height:26px;font-weight:700;color:${INK};">${GREETING}</p>
                ${intro.map(paragraph).join('\n                ')}
              </td>
            </tr>${rows.join('')}
            <tr>
              <td class="px" style="padding:32px 40px 32px 40px;">
                <p class="foot" style="margin:0;font-size:13px;line-height:20px;color:${MUTED};">
                  ${BRAND} · Pide y reserva en los negocios de tu barrio.<br />
                  Recibes este correo porque esta dirección se usó en ${BRAND}. Es un mensaje automático: no lo respondas.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${STRIP}</tr></table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`
}

const SECURITY_NOT_YOU =
  '<strong>¿No fuiste tú?</strong> Ignora este correo: sin abrir el enlace no pasa nada. Nunca te pediremos tu contraseña por correo.'

const templates = {
  'confirmation.html': layout({
    title: `Confirma tu cuenta en ${BRAND}`,
    preheader: `Un toque y tu cuenta de ${BRAND} queda lista.`,
    plan: 'rapido',
    heading: 'Ya casi pides',
    intro: [
      'Gracias por crear tu cuenta. Solo falta confirmar que este correo es tuyo; al hacerlo entrarás directamente a la plataforma, sin volver a escribir tu contraseña.',
    ],
    rows: [
      button(SIGNUP_LINK, 'Confirmar mi cuenta'),
      notice(
        `El enlace vence en <strong>24 horas</strong> y solo funciona una vez. Si vence, inicia sesión y te enviaremos uno nuevo.<br /><br />${SECURITY_NOT_YOU}`,
      ),
      fallbackLink(SIGNUP_LINK),
    ],
  }),
  'recovery.html': layout({
    title: `Restablece tu contraseña de ${BRAND}`,
    preheader: 'Crea una contraseña nueva para tu cuenta.',
    plan: 'noche',
    heading: 'Cambia tu contraseña',
    intro: [
      'Recibimos una solicitud para cambiar la contraseña de tu cuenta. Toca el botón para elegir una nueva.',
    ],
    rows: [
      button(
        callbackLink('recovery', '/account/reset-password'),
        'Restablecer contraseña',
      ),
      notice(
        `El enlace vence en <strong>24 horas</strong> y solo se puede usar una vez. Al cambiar la contraseña se cerrarán tus sesiones en otros dispositivos.<br /><br /><strong>¿No lo solicitaste?</strong> Ignora este correo: tu contraseña actual sigue funcionando. Si recibes muchos de estos sin pedirlos, escríbenos.`,
      ),
      fallbackLink(callbackLink('recovery', '/account/reset-password')),
    ],
  }),
  'magic_link.html': layout({
    title: `Tu enlace de acceso a ${BRAND}`,
    preheader: `Entra a ${BRAND} sin contraseña.`,
    plan: 'fresco',
    heading: 'Entra con un toque',
    intro: ['Toca el botón para iniciar sesión en tu cuenta.'],
    rows: [
      button(callbackLink('magiclink'), `Entrar a ${BRAND}`),
      notice(
        `El enlace vence en <strong>24 horas</strong> y solo funciona una vez.<br /><br />${SECURITY_NOT_YOU}`,
      ),
      fallbackLink(callbackLink('magiclink')),
    ],
  }),
  'email_change.html': layout({
    title: `Confirma tu nuevo correo en ${BRAND}`,
    preheader: 'Confirma el cambio de correo de tu cuenta.',
    plan: 'pizza',
    heading: 'Confirma tu nuevo correo',
    intro: [
      'Pediste cambiar el correo de tu cuenta de <strong>{{ .Email }}</strong> a <strong>{{ .NewEmail }}</strong>. Toca el botón para confirmarlo.',
    ],
    rows: [
      button(
        callbackLink('email_change', '/account'),
        'Confirmar cambio de correo',
      ),
      notice(
        `El enlace vence en <strong>24 horas</strong> y solo funciona una vez.<br /><br /><strong>¿No lo pediste?</strong> No abras el enlace y cambia tu contraseña: alguien podría tener acceso a tu cuenta.`,
      ),
      fallbackLink(callbackLink('email_change', '/account')),
    ],
  }),
  'invite.html': layout({
    title: `Te invitaron a ${BRAND}`,
    preheader: `Activa tu cuenta de ${BRAND}.`,
    plan: 'fino',
    heading: 'Te guardamos un puesto',
    intro: [
      'Se creó una cuenta para <strong>{{ .Email }}</strong>. Toca el botón para activarla y elegir tu contraseña.',
    ],
    rows: [
      button(
        callbackLink('invite', '/account/reset-password'),
        'Activar mi cuenta',
      ),
      notice(
        `El enlace vence en <strong>24 horas</strong> y solo funciona una vez.<br /><br />${SECURITY_NOT_YOU}`,
      ),
      fallbackLink(callbackLink('invite', '/account/reset-password')),
    ],
  }),
  'reauthentication.html': layout({
    title: `Tu código de verificación de ${BRAND}`,
    preheader: 'Tu código para confirmar que eres tú.',
    plan: 'rapido',
    heading: 'Tu código',
    intro: ['Escribe este código en la aplicación para confirmar que eres tú:'],
    rows: [
      code('{{ .Token }}'),
      notice(
        'El código vence en unos minutos. No lo compartas con nadie: Cerquita nunca te lo pedirá.<br /><br /><strong>¿No fuiste tú?</strong> Ignora este correo.',
      ),
    ],
  }),
}

const outDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'supabase',
  'templates',
)
for (const [name, html] of Object.entries(templates)) {
  writeFileSync(resolve(outDir, name), html)
  console.log(`Wrote supabase/templates/${name}`)
}
