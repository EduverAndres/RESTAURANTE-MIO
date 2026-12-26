'use client'

import { BadgeCheckIcon, MegaphoneIcon, StarIcon } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { FavoriteButton } from '@/components/store/favorite-button'
import { MediaChip } from '@/components/ui/media-chip'
import { sponsoredHref, sponsoredLinkLabel } from '@/lib/ads/placement'
import { SPONSORED_LABEL } from '@/lib/ads/vocabulary'
import { formatCOP } from '@/lib/format'
import { formatDistance } from '@/lib/geo'
import {
  etaOf,
  hasFreeDelivery,
  primaryHighlight,
} from '@/lib/marketplace/highlights'
import type { CardSkin } from '@/lib/theme/card-skin'
import { cn } from '@/lib/utils'
import type { Store } from '@/types/app'

export type StoreCardData = Pick<
  Store,
  | 'id'
  | 'slug'
  | 'name'
  | 'category'
  | 'cover_url'
  | 'rating_avg'
  | 'rating_count'
  | 'prep_time_min'
  | 'delivery_fee'
  | 'is_open'
> & {
  /** Worked out on the server (lib/geo), so the coordinates stay there. */
  offers_delivery: boolean
  /** Optional: callers that do not select it simply get the initials mark. */
  logo_url?: string | null
  /** Optional: shown as "Mín." in the footer when the caller selected it. */
  min_order?: number | null
  /** Present when the visitor shared a location. */
  distance_km?: number | null
  eta_min?: number | null
  is_favorite?: boolean
  /** The store's own colours and face (lib/theme/card-skin.ts). */
  skin?: CardSkin
  /**
   * Set when a campaign pays for this card's place (lib/ads/placement.ts).
   * The card then says so, visibly, and links through the click counter.
   */
  sponsoredCampaignId?: string
}

interface StoreCardProps {
  store: StoreCardData
  priority?: boolean
  showFavorite?: boolean
  /**
   * `rail` drops the card's own width so a horizontal carousel can size it,
   * and uses a narrower `sizes` because the card is smaller there.
   */
  variant?: 'grid' | 'rail' | 'lone'
  className?: string
}

const SIZES = {
  grid: '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw',
  rail: '(min-width: 1024px) 33vw, 78vw',
  /** The only card of a rail: lies on its side from `lg`. */
  lone: '(min-width: 1024px) 60vw, 78vw',
} as const

/**
 * The card's one link. A sponsored card goes through the click counter (a
 * route handler that redirects), so it is a plain anchor: no client-side
 * navigation and no prefetch, which would count clicks nobody made, and
 * `rel="sponsored"` for crawlers.
 */
function CardLink({
  href,
  sponsored,
  label,
  className,
  children,
}: {
  href: string
  sponsored: boolean
  label: string
  className?: string
  children: React.ReactNode
}) {
  const classes = cn('block focus-visible:outline-none', className)
  if (sponsored) {
    return (
      <a href={href} rel="sponsored" className={classes} aria-label={label}>
        {children}
      </a>
    )
  }
  return (
    <Link href={href} className={classes} aria-label={label}>
      {children}
    </Link>
  )
}

const HIGHLIGHTS = {
  popular: 'Popular',
  fast: 'Entrega rápida',
  new: 'Nuevo',
} as const

export function StoreCard({
  store,
  priority = false,
  showFavorite = true,
  variant = 'grid',
  className,
}: StoreCardProps) {
  const eta = etaOf(store)
  const fee = Number(store.delivery_fee ?? 0)
  const freeDelivery = hasFreeDelivery(store)
  const rating = Number(store.rating_avg ?? 0)
  const ratingCount = store.rating_count ?? 0
  const minOrder = Number(store.min_order ?? 0)
  const highlight = primaryHighlight(store)
  const sponsored = store.sponsoredCampaignId
  const lone = variant === 'lone'
  const { skin } = store
  const nameStyle = skin && {
    fontFamily: skin.font,
    fontWeight: skin.weight,
    textTransform: skin.uppercase ? ('uppercase' as const) : undefined,
  }

  return (
    <article
      className={cn(
        'group rounded-card bg-card ring-border relative isolate h-full overflow-hidden ring-1',
        className,
      )}
      style={skin && { backgroundColor: skin.bg, color: skin.fg }}
    >
      <CardLink
        href={sponsored ? sponsoredHref(sponsored) : `/t/${store.slug}`}
        sponsored={Boolean(sponsored)}
        label={sponsored ? sponsoredLinkLabel(store.name) : `Ver ${store.name}`}
        className={cn(lone && 'lg:flex')}
      >
        <div
          className={cn(
            'bg-muted relative aspect-[3/2] w-full overflow-hidden',
            lone && 'lg:aspect-[2/1] lg:w-3/5',
          )}
          style={skin && { backgroundColor: skin.brand, color: skin.onBrand }}
        >
          {store.cover_url ? (
            <Image
              src={store.cover_url}
              alt=""
              fill
              priority={priority}
              sizes={SIZES[variant]}
              className={cn(
                'object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]',
                !store.is_open && 'opacity-60 grayscale',
              )}
            />
          ) : (
            // No photo: the name is the picture.
            <span
              aria-hidden="true"
              className="font-display absolute inset-0 flex items-end p-4 text-5xl leading-none font-semibold break-words sm:text-6xl"
              style={nameStyle}
            >
              {store.name}
            </span>
          )}

          {/* Clear of the favourite button on the right. */}
          <div className="absolute top-3 right-14 left-3 flex flex-wrap items-center gap-1.5">
            {/* A paid place says so before anything else, in words anyone
                can read (Ley 1480), not only in the link's accessible name. */}
            {sponsored ? (
              <MediaChip
                icon={<MegaphoneIcon aria-hidden="true" className="size-3.5" />}
              >
                {SPONSORED_LABEL}
              </MediaChip>
            ) : null}
            {store.is_open ? null : <MediaChip>Cerrado ahora</MediaChip>}
          </div>
        </div>

        <span
          aria-hidden="true"
          className={cn('bg-primary block h-1.5', lone && 'lg:h-auto lg:w-1.5')}
          style={skin && { backgroundColor: skin.brand }}
        />

        <div
          className={cn(
            'space-y-3 p-4',
            lone && 'lg:min-w-0 lg:flex-1 lg:self-center lg:p-8',
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3
                className="font-display flex items-center gap-1.5 text-2xl leading-tight font-semibold"
                style={nameStyle}
              >
                <span className="min-w-0 truncate">{store.name}</span>
                {/* Every listed store passed the admin review that turns
                    `pending` into `active`, so the mark is always earned. */}
                <BadgeCheckIcon
                  aria-hidden="true"
                  className="size-4 shrink-0"
                />
                <span className="sr-only">, comercio verificado</span>
              </h3>
              <p className="truncate text-sm">
                {[
                  store.category,
                  typeof store.distance_km === 'number' &&
                    `a ${formatDistance(store.distance_km)}`,
                  highlight && HIGHLIGHTS[highlight],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            {store.logo_url ? (
              <span className="relative size-11 shrink-0 overflow-hidden rounded-full bg-white">
                <Image
                  src={store.logo_url}
                  alt=""
                  fill
                  sizes="44px"
                  className="object-cover"
                />
              </span>
            ) : null}
          </div>

          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums">
            {store.is_open ? (
              <>
                <span className="font-semibold">{eta} min</span>
                <span className="font-semibold">
                  {!store.offers_delivery
                    ? 'Solo para recoger'
                    : freeDelivery
                      ? 'Envío gratis'
                      : `Envío ${formatCOP(fee)}`}
                </span>
              </>
            ) : null}
            {ratingCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <StarIcon
                  aria-hidden="true"
                  className="size-3.5 fill-current"
                />
                {rating.toFixed(1)}
                <span className="sr-only">de 5,</span>
                <span>({ratingCount})</span>
              </span>
            ) : null}
            {minOrder > 0 ? (
              <span>
                <span className="sr-only">Pedido mínimo </span>
                <span aria-hidden="true">Mín. </span>
                {formatCOP(minOrder)}
              </span>
            ) : null}
          </p>
        </div>
      </CardLink>

      {showFavorite ? (
        <FavoriteButton
          storeId={store.id}
          storeName={store.name}
          initial={Boolean(store.is_favorite)}
          className="absolute top-3 right-3"
        />
      ) : null}
    </article>
  )
}
