import Link from 'next/link'
import { Suspense } from 'react'
import { SiteFooter } from '@/components/layout/site-footer'
import { ForbiddenToast } from './forbidden-toast'
import {
  StoreGrid,
  categoriesOf,
  fetchFeaturedStoreIds,
  fetchSponsored,
  fetchStores,
  readVisitorLocation,
  withSponsoredStores,
} from './store-grid'
import { CategoryCarousel } from '@/components/home/category-carousel'
import { HomeHero } from '@/components/home/home-hero'
import { HowItWorks } from '@/components/home/how-it-works'
import {
  AudienceSection,
  BookingSection,
  DeliverySection,
  MerchantSection,
  PriceSection,
} from '@/components/home/home-sections'
import { SocialProof } from '@/components/home/social-proof'
import { StoreRail } from '@/components/home/store-rail'
import { type StoreCardData } from '@/components/store/store-card'
import { StoreGridSkeleton } from '@/components/store/store-card-skeleton'
import { Skeleton } from '@/components/ui/skeleton'
import {
  mergeFeatured,
  sponsoredItems,
  sponsorshipsForCategory,
} from '@/lib/ads/placement'
import { fetchReservableStores } from '@/lib/reservations/directory'
import { getCurrentUser } from '@/lib/auth'
import { etaOf, isFast, isPopular } from '@/lib/marketplace/highlights'
import { barranquillaHour, planForHour } from '@/lib/marketplace/plans-of-day'
import { summarizeVerticals } from '@/lib/marketplace/verticals'
import { fetchPlatformFees } from '@/lib/platform-fees'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

interface HomePageProps {
  searchParams: Promise<{ error?: string; categoria?: string }>
}

/** How many stores the rail shows before the full grid takes over. */
const NEARBY_SHORTLIST = 8

/** A themed rail ("Entrega rápida", "Más populares") needs this many cards. */
const THEMED_RAIL_MIN = 3

/** Stores the customer ordered from recently, most recent first. */
async function fetchReorderStores(
  userId: string,
  stores: StoreCardData[],
): Promise<StoreCardData[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('orders')
    .select('store_id, created_at')
    .eq('customer_id', userId)
    .order('created_at', { ascending: false })
    .limit(20)
  const seen = new Set<string>()
  const ordered: StoreCardData[] = []
  for (const row of data ?? []) {
    if (seen.has(row.store_id)) continue
    seen.add(row.store_id)
    const store = stores.find((candidate) => candidate.id === row.store_id)
    if (store) ordered.push(store)
    if (ordered.length === 3) break
  }
  return ordered
}

function ShortcutSection({
  id,
  title,
  stores,
}: {
  id: string
  title: string
  stores: StoreCardData[]
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="mb-10">
      <h2
        id={`${id}-title`}
        className="text-h3 font-display mb-4 font-semibold"
      >
        {title}
      </h2>
      <StoreRail stores={stores} label={title} />
    </section>
  )
}

async function StoreSections({ category }: { category: string | null }) {
  const [location, current] = await Promise.all([
    readVisitorLocation(),
    getCurrentUser(),
  ])
  const [stores, featuredIds, reservableStores, sponsorships] =
    await Promise.all([
      fetchStores(location),
      fetchFeaturedStoreIds(),
      fetchReservableStores(),
      // Paid placements: the home's "Destacados", or the category's top slot.
      fetchSponsored(category ? 'category_top' : 'home_featured'),
    ])
  const relevant = category
    ? sponsorshipsForCategory(sponsorships, category)
    : sponsorships
  const sponsored = sponsoredItems(
    relevant,
    await withSponsoredStores(stores, relevant),
  )
  // Sponsored first, then the VIP plan's placement (and founders), once each.
  const featured = category
    ? []
    : mergeFeatured(
        sponsored,
        stores.filter((store) => featuredIds.has(store.id)),
      )
  const categories = categoriesOf(stores)
  const favorites = stores.filter((store) => store.is_favorite)
  const reorder = current
    ? await fetchReorderStores(current.user.id, stores)
    : []
  const nearby = stores.slice(0, NEARBY_SHORTLIST)
  // Same rule as the "Cerca de ti" rail below: a themed shortlist only earns
  // its place when the full grid is long enough that it is not a repeat.
  const shortlists = !category && stores.length > NEARBY_SHORTLIST
  const fast = stores
    .filter(isFast)
    .sort((a, b) => etaOf(a) - etaOf(b))
    .slice(0, NEARBY_SHORTLIST)
  const missing = summarizeVerticals(stores)
    .filter((vertical) => vertical.count === 0)
    .slice(0, 3)
    .map((vertical) => vertical.label.toLowerCase())
  const popular = stores.filter(isPopular).slice(0, NEARBY_SHORTLIST)
  // Stores near the visitor that take reservations, in the same order as the
  // grid, so the rail never shows a store the grid hides.
  const reservableIds = new Set(reservableStores.map((store) => store.id))
  const reservable = stores
    .filter((store) => reservableIds.has(store.id))
    .slice(0, NEARBY_SHORTLIST)

  return (
    <>
      <div className="mb-8">
        <CategoryCarousel categories={categories} />
      </div>

      {/* Paid places, first of the rails: sponsored campaigns, then the VIP
          plan's placement. Labelled as what they are, a place the business
          pays for, not a ranking; each sponsored card says "Patrocinado". */}
      {!category && featured.length > 0 ? (
        <section aria-labelledby="destacados-title" className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <h2
              id="destacados-title"
              className="text-h3 font-display font-semibold"
            >
              Destacados
            </h2>
            <p className="text-muted-foreground text-xs">
              Patrocinados y negocios con plan VIP
            </p>
          </div>
          <StoreRail stores={featured} label="Destacados" />
        </section>
      ) : null}

      {/* Under the cap the grid already shows these stores, and the booking
          section below links to the directory. */}
      {shortlists && reservable.length > 0 ? (
        <ShortcutSection
          id="reservas"
          title="Reserva tu mesa"
          stores={reservable}
        />
      ) : null}

      {!category && reorder.length > 0 ? (
        <ShortcutSection id="reorder" title="Vuelve a pedir" stores={reorder} />
      ) : null}

      {!category && favorites.length > 0 ? (
        <ShortcutSection
          id="favorites"
          title="Tus favoritos"
          stores={favorites}
        />
      ) : null}

      {/*
        The shortlist, as a rail. On a phone a single column of tall cards
        makes people scroll blind: they pass three restaurants before
        learning there was a fourth. The rail shows the next card's edge,
        which is the whole invitation; from `lg` there is room for a grid and
        the same markup lays itself out.
      */}
      {/*
        Only when it is genuinely a shortlist. With fewer stores than the cap,
        the rail would repeat the entire grid below it — the same seven cards
        twice, one section apart, which reads as padding rather than guidance.
      */}
      {!category && stores.length > NEARBY_SHORTLIST ? (
        <section aria-labelledby="cerca-title" className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-muted-foreground text-sm">
                {location
                  ? location.label || 'Tu ubicación'
                  : 'Mejor valorados'}
              </p>
              <h2
                id="cerca-title"
                className="text-h2 font-display font-semibold"
              >
                {location ? 'Cerca de ti' : 'Los favoritos de la zona'}
              </h2>
            </div>
            <p className="text-muted-foreground max-w-sm text-sm">
              {location
                ? 'Ordenados por distancia, con tiempo estimado de llegada.'
                : 'Elige tu ubicación para ver distancias y tiempos de entrega.'}
            </p>
          </div>
          <StoreRail stores={nearby} label="Cerca de ti" priority />
        </section>
      ) : null}

      {shortlists && popular.length >= THEMED_RAIL_MIN ? (
        <ShortcutSection
          id="populares"
          title="Los más populares"
          stores={popular}
        />
      ) : null}

      {shortlists && fast.length >= THEMED_RAIL_MIN ? (
        <ShortcutSection id="rapidos" title="Entrega rápida" stores={fast} />
      ) : null}

      <div className="mb-5">
        <h2
          id="restaurantes-title"
          className="text-h2 font-display font-semibold"
        >
          {category ? category : 'Todos los negocios'}
        </h2>
      </div>
      <StoreGrid
        stores={stores}
        category={category}
        sponsored={category ? sponsored : []}
      />

      {!category && missing.length > 0 ? (
        <p className="text-muted-foreground mt-8">
          ¿Tienes {missing.join(', ')} u otro negocio local?{' '}
          <Link
            href="/register?role=merchant"
            className="text-foreground font-medium underline underline-offset-4"
          >
            Sé el primero de tu categoría
          </Link>
        </p>
      ) : null}
    </>
  )
}

function SectionsSkeleton() {
  return (
    <>
      <div aria-hidden="true" className="mb-8 flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="rounded-pill h-12 w-32 shrink-0" />
        ))}
      </div>
      <StoreGridSkeleton />
    </>
  )
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const { error, categoria } = await searchParams
  const category = categoria?.trim() || null
  // A cookie and one settings row, so the hero — and its search box — paint
  // immediately while the store query streams in below.
  const [location, fees] = await Promise.all([
    readVisitorLocation(),
    createClient().then(fetchPlatformFees),
  ])

  return (
    <>
      <ForbiddenToast error={error} />

      <HomeHero
        location={location}
        initialPlan={planForHour(barranquillaHour(new Date()))}
      />

      <section
        id="restaurantes"
        className="container-page scroll-mt-16 py-10 lg:py-14"
        aria-labelledby="restaurantes-title"
      >
        <Suspense fallback={<SectionsSkeleton />}>
          <StoreSections category={category} />
        </Suspense>
      </section>

      {/* After the stores, one section per rule of the business
          (docs/PLAN-REDISENO.md): customers first, then who sells and who
          delivers. */}
      <HowItWorks fees={fees} />
      <PriceSection fees={fees} />
      <BookingSection />
      <DeliverySection />
      <MerchantSection />
      <AudienceSection fees={fees} />

      {/* Only what real data has earned; nothing until then. */}
      <Suspense fallback={null}>
        <SocialProof />
      </Suspense>

      <SiteFooter />
    </>
  )
}
