import {
  ArrowUpIcon,
  MapPinIcon,
  MessageCircleIcon,
  PhoneIcon,
} from 'lucide-react'
import { socialLinks } from '@/components/store/social-links'
import type { StorefrontContext } from '@/components/store/storefront-context'
import { directionsHref, telHref, whatsappUrl } from '@/lib/store/contact'
import { sectionLinks } from '@/lib/store/sections'

const COLUMN_TITLE =
  'mb-4 text-xs font-semibold tracking-[0.2em] text-[rgb(var(--store-text-rgb)/0.7)] uppercase'

const FOOTER_LINK =
  'inline-flex min-h-9 items-center gap-2 text-sm text-[rgb(var(--store-text-rgb)/0.8)] transition-colors duration-150 hover:text-[var(--store-primary)]'

/**
 * The restaurant's own footer block, above the platform's legal line: the name set
 * large, the slogan and the merchant's footer note, then where to go on the
 * page, where to find the place and how to reach it. Every column is built
 * from what the merchant filled in; an empty one is left out, not padded.
 */
export function StoreFooter({ context }: { context: StorefrontContext }) {
  const { store, theme, hours, sections } = context
  const links = sectionLinks(sections)
  const social = socialLinks(store, theme)
  const tagline = theme.hero.tagline ?? store.description
  const directions = directionsHref(store.lat, store.lng, store.address)

  return (
    // Rendered inside the page's single <footer> (SiteFooter's `lead`), so
    // the page keeps one contentinfo landmark.
    <div className="store-rule border-b">
      <div className="container-page grid gap-12 py-16 sm:grid-cols-2 lg:grid-cols-12 lg:gap-10 lg:py-20">
        <div className="space-y-5 sm:col-span-2 lg:col-span-5">
          <p className="store-heading text-[clamp(2.25rem,1.5rem+2.5vw,3.5rem)] leading-none text-balance">
            {store.name}
          </p>
          {tagline ? (
            <p className="max-w-sm text-pretty text-[rgb(var(--store-text-rgb)/0.7)]">
              {tagline}
            </p>
          ) : null}
          {theme.footer.text ? (
            <p className="max-w-sm text-sm text-pretty text-[rgb(var(--store-text-rgb)/0.72)]">
              {theme.footer.text}
            </p>
          ) : null}
          {social.length > 0 ? (
            <ul className="flex flex-wrap gap-2 pt-2">
              {social.map((link) => (
                <li key={link.key}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${store.name} en ${link.label}`}
                    className="flex size-11 items-center justify-center rounded-full border border-[rgb(var(--store-text-rgb)/0.16)] text-[var(--store-text)] transition-[border-color,color,scale] duration-150 hover:border-[var(--store-primary)] hover:text-[var(--store-primary)] active:scale-95"
                  >
                    {link.icon}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {links.length > 0 ? (
          <nav
            aria-label={`Secciones de ${store.name}`}
            className="lg:col-span-2"
          >
            <p className={COLUMN_TITLE}>Explora</p>
            <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-1">
              {links.map((link) => (
                <li key={link.section}>
                  <a href={link.href} className={FOOTER_LINK}>
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        {store.address ? (
          <div className="lg:col-span-2">
            <p className={COLUMN_TITLE}>Visítanos</p>
            <address className="space-y-2 text-sm text-[rgb(var(--store-text-rgb)/0.8)] not-italic">
              <p className="flex items-start gap-2">
                <MapPinIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-[var(--store-primary)]"
                />
                {store.address}
              </p>
              {directions ? (
                <a
                  href={directions}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="store-link inline-flex min-h-9 items-center"
                >
                  Cómo llegar
                </a>
              ) : null}
            </address>
          </div>
        ) : null}

        <div className="lg:col-span-3">
          <p className={COLUMN_TITLE}>Horario y contacto</p>
          <p className="text-sm font-medium text-[var(--store-text)]">
            {hours.label}
          </p>
          {store.whatsapp_phone ? (
            <ul className="mt-3">
              <li>
                <a
                  href={whatsappUrl(store.whatsapp_phone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={FOOTER_LINK}
                >
                  <MessageCircleIcon aria-hidden="true" className="size-4" />
                  WhatsApp
                </a>
              </li>
              <li>
                <a href={telHref(store.whatsapp_phone)} className={FOOTER_LINK}>
                  <PhoneIcon aria-hidden="true" className="size-4" />
                  {store.whatsapp_phone}
                </a>
              </li>
            </ul>
          ) : null}
          <a href="#top" className={`${FOOTER_LINK} mt-6`}>
            <ArrowUpIcon aria-hidden="true" className="size-4" />
            Volver arriba
          </a>
        </div>
      </div>
    </div>
  )
}
