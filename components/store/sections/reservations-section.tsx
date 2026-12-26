import {
  CalendarCheckIcon,
  ClockIcon,
  MessageCircleIcon,
  UsersIcon,
} from 'lucide-react'
import Link from 'next/link'
import { ReservationFlow } from '@/app/(public)/t/[slug]/reservar/reservation-flow'
import { Reveal } from '@/components/motion/reveal'
import { RESERVATIONS_ANCHOR } from '@/components/store/hero/hero-parts'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { getCurrentUser } from '@/lib/auth'
import {
  fetchHoldingLoad,
  toReservationConfig,
} from '@/lib/reservations/server'
import type { SlotLoad } from '@/lib/reservations/slots'
import { whatsappUrl } from '@/lib/store/contact'
import { themeText } from '@/lib/theme'

/**
 * Booking a table without leaving the page: the restaurant's pitch on one
 * side, the real booking flow on the other — the same component, server
 * action and rules as /t/[slug]/reservar. If the slot load cannot be read
 * the band still renders and sends the visitor to the booking page, so a
 * transient failure never costs the storefront.
 */
export async function ReservationsSection({ context }: StoreSectionProps) {
  const { store, theme, reservable, reservationSettings: settings } = context
  if (!reservable || !settings) return null

  const config = toReservationConfig(settings)
  const now = new Date()
  const [load, current] = await Promise.all([
    fetchHoldingLoad(store.id, config, now).catch((error: unknown) => {
      console.error('Storefront booking band: no slot load', error)
      return null as SlotLoad[] | null
    }),
    getCurrentUser(),
  ])

  const headingId = `${RESERVATIONS_ANCHOR}-title`
  const facts = [
    {
      icon: UsersIcon,
      text: `Mesas para hasta ${config.maxPartySize} ${config.maxPartySize === 1 ? 'persona' : 'personas'}`,
    },
    {
      icon: CalendarCheckIcon,
      text: `Reserva con hasta ${config.maxDaysAhead} ${config.maxDaysAhead === 1 ? 'día' : 'días'} de anticipación`,
    },
    {
      icon: ClockIcon,
      text: 'El restaurante confirma y te avisamos al instante',
    },
  ]

  return (
    <section
      id={RESERVATIONS_ANCHOR}
      aria-labelledby={headingId}
      className="store-section relative isolate scroll-mt-[var(--store-scroll-offset)] overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="store-pattern absolute inset-0 -z-10"
      />
      <div className="container-page grid gap-12 lg:grid-cols-12 lg:gap-16">
        <Reveal className="min-w-0 space-y-6 lg:col-span-5 lg:pt-4">
          <p className="store-eyebrow">
            {themeText(theme, 'reservationsEyebrow')}
          </p>
          <h2
            id={headingId}
            className="store-heading store-title text-[var(--store-text)]"
          >
            {themeText(theme, 'reservationsTitle')}
          </h2>
          <p className="text-lead text-pretty text-[rgb(var(--store-text-rgb)/0.75)]">
            Elige el día, la hora y cuántos vienen. Reservar en {store.name} no
            tiene costo.
          </p>
          <ul className="space-y-3">
            {facts.map(({ icon: Icon, text }) => (
              <li
                key={text}
                className="flex items-center gap-3 text-sm text-[rgb(var(--store-text-rgb)/0.82)]"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[rgb(var(--store-primary-rgb)/0.4)] text-[var(--store-primary)]">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                {text}
              </li>
            ))}
          </ul>
          {store.whatsapp_phone ? (
            <a
              href={whatsappUrl(
                store.whatsapp_phone,
                `Hola, quiero consultar una reserva en ${store.name}.`,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="store-link inline-flex min-h-11 items-center gap-2 text-sm font-medium"
            >
              <MessageCircleIcon aria-hidden="true" className="size-4" />
              ¿Un grupo grande o un evento? Escríbenos por WhatsApp
            </a>
          ) : null}
        </Reveal>

        <Reveal className="min-w-0 lg:col-span-7">
          <div
            data-store-ui
            className="rounded-[var(--store-radius)] border border-[rgb(var(--store-text-rgb)/0.1)] bg-[var(--store-surface)] p-5 shadow-[var(--store-card-shadow)] sm:p-8"
          >
            {load ? (
              <ReservationFlow
                nested
                store={{
                  id: store.id,
                  slug: store.slug,
                  name: store.name,
                  address: store.address,
                }}
                schedule={store.schedule}
                config={config}
                load={load}
                policy={settings.policy_text}
                nowIso={now.toISOString()}
                userId={current?.user.id ?? null}
                defaults={{
                  name: current?.profile?.full_name ?? '',
                  phone: current?.profile?.phone ?? '',
                }}
                initial={{ date: null, time: null, party: null }}
              />
            ) : (
              <div className="space-y-4 py-6 text-center">
                <p className="text-[rgb(var(--store-text-rgb)/0.78)]">
                  Elige día, hora y número de personas en nuestra página de
                  reservas.
                </p>
                <Link
                  href={`/t/${store.slug}/reservar`}
                  className="store-btn h-12 px-6 text-[0.8125rem] tracking-[0.12em] uppercase"
                >
                  Reservar mesa
                </Link>
              </div>
            )}
          </div>
        </Reveal>
      </div>
    </section>
  )
}
