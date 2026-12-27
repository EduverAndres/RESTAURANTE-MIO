import { ChevronRightIcon, UtensilsIcon } from 'lucide-react'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { Suspense, type CSSProperties } from 'react'
import {
  SectionFallback,
  StoreSection,
} from '@/components/store/section-registry'
import { SiteFooter } from '@/components/layout/site-footer'
import { reservationHref } from '@/components/store/hero/hero-parts'
import { StoreAnnouncement } from '@/components/store/store-announcement'
import { StoreCart } from '@/components/store/store-cart'
import { LoyaltyStrip } from '@/components/store/loyalty-strip'
import { StoreFooter } from '@/components/store/store-footer'
import { StoreHeader } from '@/components/store/store-header'
import { StoreLive } from '@/components/store/store-live'
import type { StorefrontContext } from '@/components/store/storefront-context'
import { TableContextSetter } from '@/components/store/table-context-setter'
import type { CartTable } from '@/lib/cart'
import { haversineKm, latLngOf, offersDelivery } from '@/lib/geo'
import { LOCATION_COOKIE, parseLocation } from '@/lib/location'
import { planOfStore } from '@/lib/plans'
import { fetchIsFavorite } from '@/lib/store/data'
import { storeHoursState } from '@/lib/store/hours'
import { resolveSections, sectionLinks } from '@/lib/store/sections'
import { ensureReadable, normalizeTheme, themeToCssVars } from '@/lib/theme'
import { tableOrderPath } from '@/lib/tables/qr'
import type { OpenGuestOrder } from '@/lib/tables/server'
import { themeForPlan } from '@/lib/theme/plan-gate'
import type { Store } from '@/types/app'
import {
  fetchReservationSettings,
  isReservable,
} from '@/lib/reservations/server'

// Server rendering shared by /t/[slug] (regular storefront) and
// /t/[slug]/mesa/[token] (same storefront tagged with a table).

export { fetchStore } from '@/lib/store/data'

function TableBanner({
  number,
  orderHref,
  orderCode,
}: {
  number: number
  /** The guest's latest open order here, so a closed tab is not a lost order. */
  orderHref: string | null
  orderCode: string | null
}) {
  return (
    <div
      role="status"
      className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-[var(--store-primary)] px-4 py-3 text-base font-medium text-[var(--store-on-primary)]"
    >
      <span className="inline-flex items-center gap-2">
        <UtensilsIcon aria-hidden="true" className="size-4" />
        Estás pidiendo desde la mesa {number}
      </span>
      {orderHref ? (
        <Link
          href={orderHref}
          className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4"
        >
          Ver mi pedido{orderCode ? ` #${orderCode}` : ''}
          <ChevronRightIcon aria-hidden="true" className="size-4" />
        </Link>
      ) : null}
    </div>
  )
}

/** Distance from the visitor's saved address, when both ends are known. */
async function visitorDistanceKm(store: Store): Promise<number | null> {
  const storePoint = latLngOf(store)
  if (!storePoint) return null
  const jar = await cookies()
  const visitor = parseLocation(jar.get(LOCATION_COOKIE)?.value)
  if (!visitor) return null
  return haversineKm(visitor, storePoint)
}

interface StorefrontProps {
  store: Store
  /** Present when the visitor arrived through a table QR code. */
  table?: CartTable | null
  /** Open orders this browser placed here from a table, newest first. */
  openOrders?: readonly OpenGuestOrder[]
}

/**
 * The storefront shell.
 *
 * It owns three things and nothing else: the tenant skin (CSS variables plus
 * the merchant's sanitised CSS), the sticky header, and the ordered list of
 * sections. Every section is a separate component resolved through the
 * registry, so what renders is a data decision (`theme.sectionOrder`) rather
 * than a branch in here.
 */
export async function Storefront({
  store,
  table = null,
  openOrders = [],
}: StorefrontProps) {
  // `ensureReadable` recomputes only `onPrimary` — the ink on the merchant's
  // brand colour, which the merchant never picks — so a pale brand gets dark
  // text instead of white at 3:1. The theme editor already ran this when the
  // merchant saved; running it here too covers every theme stored before that
  // check existed, and any brand colour changed by other means. The merchant's
  // own colours are untouched.
  //
  // `themeForPlan` drops what the store's plan no longer includes (custom CSS
  // and the hero video are VIP), so a store that moved down a plan stops
  // using them without its saved theme being rewritten.
  const theme = ensureReadable(
    themeForPlan(normalizeTheme(store.theme), planOfStore(store)),
  ).theme
  const hours = storeHoursState({
    schedule: store.schedule,
    isOpen: Boolean(store.is_open),
    now: new Date(),
  })
  const [distanceKm, isFavorite, reservationSettings] = await Promise.all([
    visitorDistanceKm(store),
    fetchIsFavorite(store.id),
    // Not at a table: someone already seated does not book one.
    table ? Promise.resolve(null) : fetchReservationSettings(store.id),
  ])

  const reservable = !table && isReservable(store, reservationSettings)

  const sections = resolveSections(theme.sectionOrder, {
    featured: theme.featured.productIds.length > 0,
    // Reviews are core, but a store nobody has rated yet has nothing to say,
    // so the band is dropped instead of rendering its empty state.
    reviews: (store.rating_count ?? 0) > 0,
    story: theme.story.enabled && theme.story.text.trim().length > 0,
    // Photo bands exist only with the merchant's own photos.
    experience: theme.experience.images.length > 0,
    gallery: theme.gallery.images.length > 0,
    reservations: reservable,
    social: Boolean(
      theme.social.instagram ||
      theme.social.tiktok ||
      theme.social.facebook ||
      (theme.social.whatsapp && store.whatsapp_phone),
    ),
    info: Boolean(
      store.address ||
      theme.footer.showSchedule ||
      (theme.footer.showMap && store.lat !== null),
    ),
  })

  const context: StorefrontContext = {
    store,
    theme,
    hours,
    table,
    distanceKm,
    sections,
    reservable,
    reservationSettings,
  }

  return (
    <div
      id="top"
      data-store-theme
      data-store-scheme={theme.mode === 'auto' ? 'auto' : theme.mode}
      data-store-motion={theme.motion}
      // Table mode: bigger base text and 56px primary targets from the first
      // frame, because a diner reads this at arm's length on a borrowed phone
      // in a dim room. See the `[data-table-mode]` block in globals.css.
      data-table-mode={table ? '' : undefined}
      style={themeToCssVars(theme) as CSSProperties}
      // -mb-20/pb-20 paint the tenant background under the public layout's
      // bottom padding (room for the phone nav) instead of the app's cream.
      className="-mb-20 min-h-dvh bg-[var(--store-background)] pb-20 font-[family-name:var(--store-font-body)] text-[var(--store-text)] md:mb-0 md:pb-0"
    >
      {/* Already sanitised and scoped to [data-store-theme] by the theme layer. */}
      {theme.customCss ? <style>{theme.customCss}</style> : null}

      {/* Open/closed, schedule and skin follow the merchant's switch live. */}
      <StoreLive storeId={store.id} />

      {table ? (
        <>
          <TableBanner
            number={table.number}
            orderHref={
              openOrders[0]
                ? tableOrderPath(store.slug, table.token, openOrders[0].id)
                : null
            }
            orderCode={openOrders[0]?.shortCode ?? null}
          />
          <TableContextSetter
            storeId={store.id}
            storeSlug={store.slug}
            table={table}
          />
        </>
      ) : null}

      <StoreAnnouncement theme={theme} />

      <StoreHeader
        storeId={store.id}
        storeSlug={store.slug}
        storeName={store.name}
        logoUrl={theme.logoUrl ?? store.logo_url}
        primary={theme.primary}
        isFavorite={isFavorite}
        offerSchemeToggle={theme.mode === 'auto'}
        theme={theme}
        links={sectionLinks(sections)}
        reserveHref={reservable ? reservationHref(context) : null}
      />

      {/* The stamp card; not at a table, where guests have no account. */}
      {!table ? (
        <Suspense fallback={null}>
          <LoyaltyStrip storeId={store.id} storeSlug={store.slug} />
        </Suspense>
      ) : null}

      {sections.map((name) => (
        <Suspense
          key={name}
          fallback={<SectionFallback name={name} theme={theme} />}
        >
          <StoreSection name={name} context={context} />
        </Suspense>
      ))}

      <SiteFooter tone="store" lead={<StoreFooter context={context} />} />

      <StoreCart
        minOrder={store.min_order === null ? null : Number(store.min_order)}
        storeName={store.name}
        offersDelivery={offersDelivery(store)}
        theme={theme}
      />
    </div>
  )
}
