import Image from 'next/image'
import Link from 'next/link'
import { CountUp } from '@/components/motion/count-up'
import { Marquee } from '@/components/motion/marquee'
import { StarRating } from '@/components/store/star-rating'
import { initialsOf } from '@/lib/format'
import {
  isTestimonial,
  TESTIMONIAL_MIN_RATING,
  visibleStats,
  type ProofStat,
} from '@/lib/marketplace/social-proof'
import { opinionCount } from '@/lib/store/reviews-summary'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

interface Testimonial {
  id: string
  rating: number
  comment: string
  store: { name: string; slug: string }
}

interface Affiliate {
  id: string
  name: string
  slug: string
  logo_url: string | null
}

/**
 * Orders are private to their customer and store, so the public client
 * cannot count them. The count alone (`head: true`, no rows) goes through
 * the service-role client; if it is not configured the stat is just absent.
 */
async function countDeliveredOrders(): Promise<number | null> {
  try {
    const { count, error } = await createAdminClient()
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'delivered')
    return error ? null : (count ?? 0)
  } catch {
    return null
  }
}

async function loadProof() {
  const supabase = await createClient()
  const [storesResult, reviewsResult, delivered] = await Promise.all([
    // Every active store, small columns only: the totals come from the
    // per-store aggregates the review trigger already maintains, so the
    // average is exact without reading a single review row.
    supabase
      .from('stores')
      .select('id, name, slug, logo_url, rating_avg, rating_count')
      .eq('status', 'active')
      .order('rating_count', { ascending: false }),
    supabase
      .from('reviews')
      .select('id, rating, comment, store:stores!inner(name, slug)')
      .gte('rating', TESTIMONIAL_MIN_RATING)
      .not('comment', 'is', null)
      .order('created_at', { ascending: false })
      .limit(24),
    countDeliveredOrders(),
  ])

  const stores = storesResult.data ?? []
  const reviewCount = stores.reduce(
    (total, store) => total + (store.rating_count ?? 0),
    0,
  )
  const ratingSum = stores.reduce(
    (total, store) =>
      total + Number(store.rating_avg ?? 0) * (store.rating_count ?? 0),
    0,
  )

  const stats = visibleStats({
    stores: stores.length,
    reviews: reviewCount,
    ratingAverage:
      reviewCount > 0 ? Math.round((ratingSum / reviewCount) * 10) / 10 : null,
    deliveredOrders: delivered,
  })

  const testimonials: Testimonial[] = (reviewsResult.data ?? [])
    .filter(isTestimonial)
    .slice(0, 6)
    .map((review) => ({
      id: review.id,
      rating: review.rating,
      comment: review.comment!.trim(),
      store: review.store,
    }))

  const affiliates: Affiliate[] = stores.slice(0, 12).map((store) => ({
    id: store.id,
    name: store.name,
    slug: store.slug,
    logo_url: store.logo_url,
  }))

  return { stats, testimonials, affiliates }
}

/**
 * What a visitor can hold the platform to, before ordering.
 *
 * Shown as figures when there are figures worth showing: every number is
 * read from the database at request time, counts up as it scrolls into view
 * (CountUp; the final value is in the HTML) and only appears once it clears
 * its floor (`PROOF_THRESHOLDS`). Testimonials and the affiliate strip keep
 * their own floors, and with nothing earned yet the section is not rendered.
 */
export async function SocialProof() {
  const { stats, testimonials, affiliates } = await loadProof()
  const showTestimonials = testimonials.length >= 2
  const showAffiliates = affiliates.length >= 3
  const showStats = stats.length > 0
  if (!showStats && !showTestimonials && !showAffiliates) return null

  return (
    <section
      aria-labelledby="confianza-title"
      className="border-border/60 border-t"
    >
      <div className="container-page py-section space-y-12">
        <div className="reveal max-w-2xl space-y-3">
          <h2
            id="confianza-title"
            className="text-h1 font-display font-semibold"
          >
            {showStats
              ? 'Barranquilla ya está pidiendo aquí'
              : showTestimonials
                ? 'Lo que dicen los clientes'
                : 'Negocios que ya venden con nosotros'}
          </h2>
        </div>

        {showStats ? (
          <ul className="gap-card grid sm:grid-cols-3">
            {stats.map((stat) => (
              <Stat key={stat.key} stat={stat} />
            ))}
          </ul>
        ) : null}

        {showTestimonials ? (
          <ul
            aria-label="Opiniones de clientes"
            className="rail -mx-gutter px-gutter gap-card pb-2 md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 lg:grid-cols-3"
          >
            {testimonials.map((testimonial) => (
              <li
                key={testimonial.id}
                className="w-[82vw] max-w-sm md:w-auto md:max-w-none"
              >
                <figure className="rounded-card bg-secondary p-card flex h-full flex-col gap-4">
                  <StarRating value={testimonial.rating} />
                  <blockquote className="text-foreground flex-1 text-pretty">
                    “{testimonial.comment}”
                  </blockquote>
                  <figcaption className="text-muted-foreground text-sm">
                    Cliente de{' '}
                    <Link
                      href={`/t/${testimonial.store.slug}`}
                      className="text-foreground font-medium underline-offset-4 hover:underline"
                    >
                      {testimonial.store.name}
                    </Link>
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        ) : null}

        {showAffiliates ? (
          <div className="space-y-4">
            {showStats || showTestimonials ? (
              <h3 className="text-muted-foreground text-sm font-medium">
                Negocios que ya venden con nosotros
              </h3>
            ) : null}
            <Marquee
              label="Negocios que ya venden con nosotros"
              duration={Math.max(30, affiliates.length * 4)}
              listClassName="py-2"
            >
              {affiliates.map((store) => (
                <li key={store.id}>
                  <Link
                    href={`/t/${store.slug}`}
                    className="rounded-pill bg-card shadow-1 ring-foreground/5 hover:shadow-2 inline-flex min-h-11 items-center gap-2 py-1.5 pr-4 pl-1.5 text-sm font-medium whitespace-nowrap ring-1 transition-shadow"
                  >
                    <span className="bg-primary/10 text-primary-on-tint relative grid size-8 place-items-center overflow-hidden rounded-full text-[11px] font-semibold">
                      {store.logo_url ? (
                        <Image
                          src={store.logo_url}
                          alt=""
                          fill
                          sizes="32px"
                          className="object-cover"
                        />
                      ) : (
                        <span aria-hidden="true">{initialsOf(store.name)}</span>
                      )}
                    </span>
                    {store.name}
                  </Link>
                </li>
              ))}
            </Marquee>
          </div>
        ) : null}
      </div>
    </section>
  )
}

function Stat({ stat }: { stat: ProofStat }) {
  const content =
    stat.key === 'stores'
      ? {
          value: <CountUp value={stat.value} />,
          label: 'negocios locales vendiendo',
          extra: null,
        }
      : stat.key === 'rating'
        ? {
            value: <CountUp value={stat.value} format="decimal" />,
            label: `calificación promedio · ${opinionCount(stat.reviews)}`,
            extra: <StarRating value={stat.value} />,
          }
        : {
            value: <CountUp value={stat.value} />,
            label: 'pedidos entregados',
            extra: null,
          }

  return (
    <li className="border-foreground flex flex-col gap-1 border-t pt-4">
      <span className="flex items-center justify-between gap-3">
        <span className="font-display text-h1 font-semibold">
          {content.value}
        </span>
        {content.extra}
      </span>
      <span className="text-muted-foreground text-sm">{content.label}</span>
    </li>
  )
}
