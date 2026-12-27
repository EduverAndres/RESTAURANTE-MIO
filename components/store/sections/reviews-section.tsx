import { Reveal } from '@/components/motion/reveal'
import { ExpandableText } from '@/components/store/expandable-text'
import { PlaceholderImage } from '@/components/store/placeholder-image'
import { SectionShell } from '@/components/store/sections/section-shell'
import { StarRating } from '@/components/store/star-rating'
import { StoreEmptyState } from '@/components/store/store-empty-state'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { initialsOf } from '@/lib/format'
import { fetchReviews, type StoreReview } from '@/lib/store/data'
import {
  formatAverage,
  opinionCount,
  pickFeaturedReview,
  ratingLabel,
  reviewsSectionMode,
} from '@/lib/store/reviews-summary'
import { SECTION_ANCHORS } from '@/lib/store/sections'
import { themeText } from '@/lib/theme'
import { cn } from '@/lib/utils'

const dateFormatter = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

function Author({
  review,
  color,
  className,
}: {
  review: StoreReview
  color: string
  className?: string
}) {
  const name = review.authorName ?? 'Cliente'
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <span className="relative size-10 shrink-0 overflow-hidden rounded-full">
        <PlaceholderImage
          seed={review.id}
          color={color}
          label={name}
          initialScale={1.1}
        />
        <span className="sr-only">{initialsOf(name)}</span>
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{name}</p>
        <time
          dateTime={review.created_at}
          className="text-xs text-[rgb(var(--store-text-rgb)/0.7)]"
        >
          {dateFormatter.format(new Date(review.created_at))}
        </time>
      </div>
    </div>
  )
}

/**
 * What guests said, set like testimonials in a printed guide: the average
 * large in the display face, the best developed review as a pull quote, and
 * the rest in ruled columns. Only real reviews, first names only (`profiles`
 * is not public, so an anonymous visitor sees "Cliente") and an avatar built
 * from the review's own id — never a stock face.
 *
 * Only reviews with a comment are listed; when every rating is star-only the
 * section shows the average instead of claiming nobody has an opinion yet.
 */
export async function ReviewsSection({ context }: StoreSectionProps) {
  const { store, theme } = context
  const reviews = await fetchReviews(store.id)
  const ratingCount = store.rating_count ?? 0
  const mode = reviewsSectionMode({
    commented: reviews.length,
    ratingCount,
  })
  const featured = mode === 'list' ? pickFeaturedReview(reviews) : null
  const rest = featured
    ? reviews.filter((review) => review.id !== featured.id)
    : reviews

  return (
    <SectionShell
      id={SECTION_ANCHORS.reviews}
      eyebrow={themeText(theme, 'reviewsEyebrow')}
      title={themeText(theme, 'reviewsTitle')}
      tone="surface"
      // The list shows the average large beside the quote; the line under
      // the title would only repeat it.
      description={
        mode === 'summary'
          ? `${ratingLabel(store.rating_avg, ratingCount)}.`
          : undefined
      }
    >
      {mode === 'empty' ? (
        <StoreEmptyState
          title="Todavía no hay opiniones"
          description="Sé la primera persona en contar cómo estuvo tu pedido."
        />
      ) : mode === 'summary' ? (
        <div className="store-rule flex flex-col items-center gap-2 border-y py-10 text-center">
          <p className="store-heading store-display text-[var(--store-text)]">
            {formatAverage(store.rating_avg)}
          </p>
          <StarRating value={Number(store.rating_avg)} size="md" />
          <p className="text-sm text-[rgb(var(--store-text-rgb)/0.75)]">
            {opinionCount(ratingCount)} con estrellas, todavía sin comentarios.
          </p>
        </div>
      ) : (
        <div className="space-y-14">
          <Reveal className="grid gap-10 lg:grid-cols-12 lg:gap-16">
            <div className="store-rule flex items-center gap-6 border-b pb-8 lg:col-span-4 lg:flex-col lg:items-start lg:border-r lg:border-b-0 lg:pr-10 lg:pb-0">
              <p
                aria-hidden="true"
                className="store-heading text-[clamp(4rem,2.5rem+4vw,6.5rem)] leading-none text-[var(--store-text)] tabular-nums"
              >
                {formatAverage(store.rating_avg)}
              </p>
              <div className="space-y-2">
                <StarRating value={Number(store.rating_avg)} size="md" />
                <p className="text-sm text-[rgb(var(--store-text-rgb)/0.7)]">
                  {opinionCount(ratingCount)}
                </p>
              </div>
            </div>

            {featured ? (
              <figure className="relative space-y-6 before:pointer-events-none before:absolute before:-top-12 before:-left-2 before:font-[family-name:var(--store-font-display)] before:text-[8rem] before:leading-none before:text-[rgb(var(--store-primary-rgb)/0.25)] before:content-['“'] lg:col-span-8">
                {/* The opening quote mark is drawn as a pseudo-element: pure
                    ornament, so it carries no text for a contrast check or a
                    screen reader to stumble on. */}
                <blockquote className="store-heading relative text-[clamp(1.5rem,1.1rem+1.4vw,2.25rem)] leading-snug text-pretty text-[var(--store-text)] italic">
                  {featured.comment}
                </blockquote>
                <figcaption className="flex flex-wrap items-center gap-4">
                  <Author review={featured} color={theme.primary} />
                  <StarRating value={Number(featured.rating)} />
                </figcaption>
              </figure>
            ) : null}
          </Reveal>

          {rest.length > 0 ? (
            <ul className="grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {rest.map((review) => (
                <Reveal
                  as="li"
                  key={review.id}
                  className="store-rule flex flex-col gap-4 border-t pt-6"
                >
                  <StarRating value={Number(review.rating)} />
                  {review.comment ? (
                    <ExpandableText
                      text={review.comment}
                      className="text-[rgb(var(--store-text-rgb)/0.82)]"
                    />
                  ) : null}
                  <Author
                    review={review}
                    color={theme.primary}
                    className="mt-auto"
                  />
                </Reveal>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </SectionShell>
  )
}
