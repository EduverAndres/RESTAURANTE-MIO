import {
  BadgeCheckIcon,
  KeyRoundIcon,
  MapPinIcon,
  MessageCircleIcon,
} from 'lucide-react'
import Link from 'next/link'
import { CookiePreferencesButton } from '@/components/legal/cookie-banner'
import { APP_NAME } from '@/lib/env'
import { corporateAccountsEnabled } from '@/lib/env.server'
import { supportWhatsAppUrl } from '@/lib/marketplace/support'
import { cn } from '@/lib/utils'

const VENDOR_NAME = 'NEXUS'
const VENDOR_TAGLINE = 'tecnología inteligente'

/** One column per audience, in the order people arrive. */
const COLUMNS = [
  {
    title: 'Clientes',
    links: [
      { href: '/#restaurantes', label: 'Explorar' },
      { href: '/reservas', label: 'Reservar mesa' },
      { href: '/account#pedidos', label: 'Mis pedidos' },
    ],
  },
  {
    title: 'Empresas',
    links: [{ href: '/empresas', label: 'Cuenta empresarial' }],
  },
  {
    title: 'Negocios',
    links: [
      { href: '/para-restaurantes', label: `Vende con ${APP_NAME}` },
      { href: '/para-restaurantes#planes', label: 'Planes' },
      { href: '/para-restaurantes#destacados', label: 'Publicidad' },
    ],
  },
  {
    title: 'Trabaja con nosotros',
    links: [{ href: '/repartidores', label: 'Domiciliarios' }],
  },
] as const

/** On every page, storefronts included: a customer orders there too. */
const LEGAL_LINKS = [
  { href: '/terminos', label: 'Términos' },
  { href: '/privacidad', label: 'Privacidad' },
  { href: '/cookies', label: 'Cookies' },
  { href: '/proteccion-al-consumidor', label: 'Protección al consumidor' },
] as const

const TRUST = [
  { icon: BadgeCheckIcon, label: 'Comercios verificados' },
  { icon: KeyRoundIcon, label: 'Código con domiciliarios de Cerquita' },
] as const

/**
 * The marketplace's own footer block: where to go next for each audience —
 * customers, companies, businesses and couriers — and the promises again,
 * for the visitor who scrolled all the way down still deciding. Only on the
 * app tone — inside a storefront the merchant's brand owns the page and the
 * footer stays a one-line credit.
 *
 * Five tracks from `lg`: the brand (with the trust promises under it) and
 * the audience columns. Two tracks below that, with the brand across.
 */
function AppFooterNav() {
  const support = supportWhatsAppUrl('Hola, necesito ayuda.')
  const companies = corporateAccountsEnabled()

  return (
    <div
      className={cn(
        'container-page grid grid-cols-2 gap-x-6 gap-y-10 pt-12 pb-8',
        companies
          ? 'lg:grid-cols-[1.6fr_repeat(4,minmax(0,1fr))]'
          : 'lg:grid-cols-[1.6fr_repeat(3,minmax(0,1fr))]',
      )}
    >
      <div className="col-span-2 space-y-4 lg:col-span-1">
        <div className="space-y-3">
          <p className="text-muted-foreground max-w-xs text-sm text-pretty">
            Lo bueno queda cerquita. Restaurantes y negocios de Barranquilla,
            cada uno con su propia marca.
          </p>
          <p className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
            <MapPinIcon aria-hidden="true" className="size-4" />
            Barranquilla, Colombia
          </p>
        </div>

        <ul aria-label="Compra con confianza" className="space-y-2 text-sm">
          {TRUST.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="text-muted-foreground inline-flex w-full items-center gap-2"
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
            </li>
          ))}
          {support ? (
            <li>
              <a
                href={support}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground inline-flex items-center gap-2 font-medium underline-offset-4 hover:underline"
              >
                <MessageCircleIcon
                  aria-hidden="true"
                  className="text-success size-4"
                />
                Soporte por WhatsApp
              </a>
            </li>
          ) : null}
        </ul>
      </div>

      {COLUMNS.filter(({ title }) => companies || title !== 'Empresas').map(
        (column) => (
          <nav
            key={column.title}
            aria-label={column.title}
            className="space-y-3"
          >
            <h2 className="text-sm font-semibold">{column.title}</h2>
            <ul className="space-y-1 text-sm">
              {column.links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-muted-foreground hover:text-foreground inline-block py-1 transition-colors"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ),
      )}
    </div>
  )
}

/**
 * Vendor credit shown at the bottom of every public page.
 *
 * `tone="store"` switches the colours to the `--store-*` scope so the credit
 * sits inside a storefront without breaking the merchant's palette; the
 * default tone uses the app's own tokens.
 */
export function SiteFooter({
  tone = 'app',
  className,
  lead,
}: {
  tone?: 'app' | 'store'
  className?: string
  /**
   * Store tone only: the restaurant's own footer block, rendered inside this
   * <footer> above the legal line so the page keeps a single contentinfo.
   */
  lead?: React.ReactNode
}) {
  const isStore = tone === 'store'
  const year = new Date().getFullYear()

  return (
    <footer
      className={cn(
        'mt-auto border-t',
        isStore
          ? 'border-[color-mix(in_oklch,var(--store-text)_12%,transparent)] bg-[var(--store-surface)] text-[var(--store-text)]'
          : 'surface-ink border-border bg-surface text-foreground',
        className,
      )}
    >
      {isStore ? (lead ?? null) : <AppFooterNav />}
      {isStore ? null : (
        <p
          aria-hidden="true"
          className="container-page font-display font-display-soft pb-[0.2em] text-[clamp(3.5rem,17vw,13rem)] leading-none font-semibold tracking-tighter lowercase"
        >
          {APP_NAME}
          <span className="text-brand">.</span>
        </p>
      )}
      <nav
        aria-label="Legal"
        className={cn(
          'flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-6 text-xs sm:justify-start',
          isStore
            ? 'store-muted px-gutter mx-auto w-full max-w-6xl'
            : 'text-muted-foreground container-page',
        )}
      >
        {LEGAL_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="hover:text-foreground underline-offset-4 hover:underline"
          >
            {link.label}
          </Link>
        ))}
        <CookiePreferencesButton className="hover:text-foreground cursor-pointer underline-offset-4 hover:underline" />
        <a
          href="https://www.sic.gov.co"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-foreground underline-offset-4 hover:underline"
        >
          Superintendencia de Industria y Comercio
        </a>
      </nav>
      <div
        className={cn(
          'flex flex-col items-center gap-2 pt-4 pb-8 text-center sm:flex-row sm:justify-between sm:text-left',
          isStore ? 'px-gutter mx-auto w-full max-w-6xl' : 'container-page',
        )}
      >
        <p
          className={cn(
            'text-sm',
            isStore ? 'store-muted' : 'text-muted-foreground',
          )}
        >
          © {year} {APP_NAME}
        </p>

        <p
          className={cn(
            'text-sm',
            isStore ? 'store-muted' : 'text-muted-foreground',
          )}
        >
          <span>Powered by </span>
          <span
            className={cn(
              'font-display font-semibold',
              isStore && 'text-[var(--store-primary)]',
            )}
          >
            {VENDOR_NAME}
          </span>
          <span> {VENDOR_TAGLINE}</span>
        </p>
      </div>
    </footer>
  )
}
