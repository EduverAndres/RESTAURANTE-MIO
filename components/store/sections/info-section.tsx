import {
  BikeIcon,
  ClockIcon,
  MapPinIcon,
  MessageCircleIcon,
  NavigationIcon,
  PhoneIcon,
  WalletIcon,
} from 'lucide-react'
import { Reveal } from '@/components/motion/reveal'
import { SectionShell } from '@/components/store/sections/section-shell'
import { StoreMap } from '@/components/store/store-map'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { formatCOP } from '@/lib/format'
import { offersDelivery } from '@/lib/geo'
import { directionsHref, telHref, whatsappUrl } from '@/lib/store/contact'
import { weeklySchedule } from '@/lib/store/hours'
import { SECTION_ANCHORS } from '@/lib/store/sections'
import { themeText } from '@/lib/theme'
import { cn } from '@/lib/utils'

/**
 * Where the place is, when it opens and how to reach it: the address with
 * directions, WhatsApp and a call one tap away, the weekly hours with today
 * highlighted (so "are they open now" needs no counting), the map, and the
 * delivery facts that decide an order, as a ruled strip rather than four more
 * cards.
 */
export function InfoSection({ context }: StoreSectionProps) {
  const { store, theme, hours } = context
  const rows = weeklySchedule(store.schedule, new Date())
  const hasCoords = store.lat !== null && store.lng !== null
  const directions = directionsHref(store.lat, store.lng, store.address)
  const showMap = theme.footer.showMap && hasCoords
  const showSchedule = theme.footer.showSchedule

  const delivers = offersDelivery(store)
  const facts = [
    {
      icon: ClockIcon,
      label: 'Preparación',
      value: `${store.prep_time_min ?? 20} min`,
    },
    {
      icon: BikeIcon,
      label: 'Domicilio',
      value: !delivers
        ? 'No disponible'
        : Number(store.delivery_fee ?? 0) === 0
          ? 'Gratis'
          : formatCOP(Number(store.delivery_fee)),
    },
    {
      icon: WalletIcon,
      label: 'Pedido mínimo',
      value: formatCOP(Number(store.min_order ?? 0)),
    },
    {
      icon: NavigationIcon,
      label: delivers ? 'Cobertura' : 'Entrega',
      value: delivers ? `${store.delivery_radius_km} km` : 'Para recoger',
    },
  ]

  return (
    <SectionShell
      id={SECTION_ANCHORS.info}
      eyebrow={themeText(theme, 'infoEyebrow')}
      title={themeText(theme, 'infoTitle')}
      tone="surface"
    >
      <div
        className={cn(
          'grid gap-12 lg:gap-16',
          showMap && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]',
        )}
      >
        <Reveal className="min-w-0 space-y-10">
          {store.address || store.whatsapp_phone ? (
            <div className="space-y-5">
              {store.address ? (
                <p className="store-heading flex items-start gap-3 text-[clamp(1.375rem,1.1rem+0.8vw,1.75rem)] leading-snug text-[var(--store-text)]">
                  <MapPinIcon
                    aria-hidden="true"
                    className="mt-1.5 size-5 shrink-0 text-[var(--store-primary)]"
                  />
                  {store.address}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-3">
                {directions ? (
                  <a
                    href={directions}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="store-btn h-11 px-5 text-sm"
                  >
                    <NavigationIcon aria-hidden="true" className="size-4" />
                    Cómo llegar
                  </a>
                ) : null}
                {store.whatsapp_phone ? (
                  <>
                    <a
                      href={whatsappUrl(store.whatsapp_phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="store-btn-outline h-11 px-5 text-sm"
                    >
                      <MessageCircleIcon
                        aria-hidden="true"
                        className="size-4"
                      />
                      WhatsApp
                    </a>
                    <a
                      href={telHref(store.whatsapp_phone)}
                      className="store-btn-outline h-11 px-5 text-sm"
                    >
                      <PhoneIcon aria-hidden="true" className="size-4" />
                      Llamar
                    </a>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {showSchedule ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="store-heading text-h3">Horario</h3>
                {/*
                  Not a live region. The open/closed state has exactly one
                  announcer on this page — the chip in the hero (see
                  components/store/status-chips.tsx) — and it is the same
                  `hours.label` string. Two regions reading the same sentence
                  is worse than one.
                */}
                <p className="text-sm font-medium text-[var(--store-primary)]">
                  {hours.label}
                </p>
              </div>
              <table className="w-full text-sm">
                <caption className="sr-only">
                  Horario semanal de {store.name}
                </caption>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.day}
                      className={cn(
                        'border-b border-[rgb(var(--store-text-rgb)/0.1)] last:border-0',
                        row.today &&
                          'bg-[rgb(var(--store-primary-rgb)/0.08)] font-semibold',
                      )}
                    >
                      <th
                        scope="row"
                        className="py-2.5 pl-3 text-left font-[inherit]"
                      >
                        {row.label}
                        {row.today ? (
                          <span className="sr-only"> (hoy)</span>
                        ) : null}
                      </th>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {row.hours
                          ? `${row.hours.open} – ${row.hours.close}`
                          : 'Cerrado'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Reveal>

        {showMap && store.lat !== null && store.lng !== null ? (
          <Reveal className="min-w-0">
            <StoreMap
              center={{ lat: store.lat, lng: store.lng }}
              label={store.name}
              className="h-80 lg:h-full lg:min-h-[28rem]"
            />
          </Reveal>
        ) : null}
      </div>

      <dl className="store-rule mt-14 grid grid-cols-2 border-y sm:grid-cols-4">
        {facts.map(({ icon: Icon, label, value }, index) => (
          <div
            key={label}
            className={cn(
              'store-rule space-y-1 px-4 py-5 sm:px-6',
              index % 2 === 1 && 'border-l',
              index >= 2 && 'border-t sm:border-t-0',
              index === 2 && 'sm:border-l',
            )}
          >
            <dt className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-[rgb(var(--store-text-rgb)/0.72)] uppercase">
              <Icon aria-hidden="true" className="size-3.5" />
              {label}
            </dt>
            <dd className="store-heading text-xl text-[var(--store-text)] tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </SectionShell>
  )
}
