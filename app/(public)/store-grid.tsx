import { cookies } from 'next/headers'
import Link from 'next/link'
import { StoreCard, type StoreCardData } from '@/components/store/store-card'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import {
  pinSponsored,
  type SponsoredItem,
  type Sponsorship,
} from '@/lib/ads/placement'
import { fetchSponsorships } from '@/lib/ads/server'
import type { AdPlacement } from '@/lib/ads/vocabulary'
import { estimateEtaMinutes, offersDelivery } from '@/lib/geo'
import { bogotaDate } from '@/lib/plans'
import {
  LOCATION_COOKIE,
  parseLocation,
  type VisitorLocation,
} from '@/lib/location'
import { createClient } from '@/lib/supabase/server'
import { cardSkin } from '@/lib/theme/card-skin'

export const STORE_CARD_COLUMNS =
  'id, slug, name, category, logo_url, cover_url, rating_avg, rating_count, prep_time_min, delivery_fee, min_order, is_open, theme, lat, lng'

const NEARBY_RADIUS_KM = 15

export async function readVisitorLocation(): Promise<VisitorLocation | null> {
  const store = await cookies()
  return parseLocation(store.get(LOCATION_COOKIE)?.value)
}

async function readFavoriteIds(): Promise<Set<string>> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return new Set()
  const { data } = await supabase
    .from('favorites')
    .select('store_id')
    .eq('user_id', user.id)
  return new Set((data ?? []).map((row) => row.store_id))
}

/**
 * Active stores ranked by distance when a location is known (via the
 * stores_nearby SQL function), otherwise by rating.
 */
/**
 * Ids of the stores the home features: VIP stores and founders still inside
 * their offer (they get VIP). Read apart from `fetchStores` because the
 * `stores_nearby` RPC returns a fixed column list without the plan. Any
 * failure, including a database without the plans migration yet, just
 * means nothing is featured.
 */
export async function fetchFeaturedStoreIds(): Promise<Set<string>> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('stores')
      .select('id')
      .eq('status', 'active')
      .or(`plan.eq.vip,founder_until.gte.${bogotaDate(new Date())}`)
    if (error || !data) return new Set()
    return new Set(data.map((store) => store.id))
  } catch {
    return new Set()
  }
}

export async function fetchStores(
  location: VisitorLocation | null,
): Promise<StoreCardData[]> {
  const supabase = await createClient()
  const favorites = await readFavoriteIds()

  if (location) {
    const { data, error } = await supabase.rpc('stores_nearby', {
      p_lat: location.lat,
      p_lng: location.lng,
      p_radius_km: NEARBY_RADIUS_KM,
    })
    if (error) console.error('stores_nearby failed', error)
    if (data && data.length > 0) {
      return data.map((store) => ({
        id: store.id,
        slug: store.slug,
        name: store.name,
        category: store.category,
        logo_url: store.logo_url,
        cover_url: store.cover_url,
        rating_avg: store.rating_avg,
        rating_count: store.rating_count,
        prep_time_min: store.prep_time_min,
        delivery_fee: store.delivery_fee,
        offers_delivery: offersDelivery(store),
        min_order: store.min_order,
        is_open: store.is_open,
        distance_km: Number(store.distance_km),
        eta_min: estimateEtaMinutes({
          distanceKm: Number(store.distance_km),
          prepTimeMin: store.prep_time_min ?? 20,
        }),
        is_favorite: favorites.has(store.id),
        skin: cardSkin(store.theme),
      }))
    }
  }

  const { data, error } = await supabase
    .from('stores')
    .select(STORE_CARD_COLUMNS)
    .eq('status', 'active')
    .order('rating_avg', { ascending: false })
    .order('rating_count', { ascending: false })
    .limit(24)
  if (error) {
    console.error('Failed to load stores', error)
    return []
  }
  // The saved theme and the coordinates stay on the server; the card gets its
  // few resolved values.
  return (data ?? []).map(({ theme, lat, lng, ...store }) => ({
    ...store,
    offers_delivery: offersDelivery({ lat, lng }),
    skin: cardSkin(theme),
    is_favorite: favorites.has(store.id),
  }))
}

/** The campaigns on the air for `placement` (see lib/ads/server.ts). */
export async function fetchSponsored(
  placement: AdPlacement,
): Promise<Sponsorship[]> {
  return fetchSponsorships(await createClient(), placement)
}

/**
 * `stores` plus the cards of sponsored stores it does not include. The
 * visitor's list is capped (24 by rating, or a radius around them), and a
 * campaign must not disappear because its store fell outside that cap: the
 * merchant paid for the place. Any failure just leaves the list as it was.
 */
export async function withSponsoredStores(
  stores: StoreCardData[],
  sponsorships: readonly Sponsorship[],
): Promise<StoreCardData[]> {
  const present = new Set(stores.map((store) => store.id))
  const missing = [
    ...new Set(
      sponsorships
        .map((sponsorship) => sponsorship.storeId)
        .filter((id) => !present.has(id)),
    ),
  ]
  if (missing.length === 0) return stores
  try {
    const supabase = await createClient()
    const [{ data, error }, favorites] = await Promise.all([
      supabase
        .from('stores')
        .select(STORE_CARD_COLUMNS)
        .eq('status', 'active')
        .in('id', missing),
      readFavoriteIds(),
    ])
    if (error || !data) return stores
    return [
      ...stores,
      ...data.map(({ theme, lat, lng, ...store }) => ({
        ...store,
        offers_delivery: offersDelivery({ lat, lng }),
        skin: cardSkin(theme),
        is_favorite: favorites.has(store.id),
      })),
    ]
  } catch {
    return stores
  }
}

export function categoriesOf(
  stores: StoreCardData[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  stores.forEach((store) => {
    if (store.category)
      counts.set(store.category, (counts.get(store.category) ?? 0) + 1)
  })
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

interface StoreGridProps {
  stores: StoreCardData[]
  category: string | null
  /**
   * The category's top slot (`category_top` campaigns for this category),
   * pinned above the grid with their "Patrocinado" label.
   */
  sponsored?: SponsoredItem<StoreCardData>[]
}

export function StoreGrid({
  stores,
  category,
  sponsored = [],
}: StoreGridProps) {
  const matching = category
    ? stores.filter(
        (store) => store.category?.toLowerCase() === category.toLowerCase(),
      )
    : stores
  const visible = category ? pinSponsored(matching, sponsored) : matching

  if (visible.length === 0) {
    return (
      <EmptyState
        illustration="awning"
        title={
          category
            ? `Nada de ${category} por aquí todavía`
            : 'Todavía no hay restaurantes cerca'
        }
        description={
          category
            ? 'Prueba con otra categoría o quita el filtro para ver todo lo disponible.'
            : 'Amplía tu zona o vuelve pronto: estamos sumando restaurantes.'
        }
        action={
          category ? (
            <Button asChild variant="outline">
              <Link href="/#restaurantes">Ver todos</Link>
            </Button>
          ) : undefined
        }
      />
    )
  }

  return (
    <div className="gap-card grid sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((store) => (
        // Nothing here is the LCP any more: the hero's brand line and search
        // box own the first screen, and this grid sits below the rail.
        <StoreCard key={store.id} store={store} />
      ))}
    </div>
  )
}
