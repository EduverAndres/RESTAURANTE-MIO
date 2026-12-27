import { Reveal } from '@/components/motion/reveal'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { formatAverage } from '@/lib/store/reviews-summary'
import { SECTION_ANCHORS } from '@/lib/store/sections'
import { themeText } from '@/lib/theme'
import { cn } from '@/lib/utils'
import Image from 'next/image'

/**
 * How the photographs sit beside the text, by count: one tall frame, a
 * staggered pair, a large frame with two beside it, or a staggered grid.
 */
function frameClass(count: number, index: number): string {
  if (count === 1) return 'col-span-2 aspect-[4/5] sm:aspect-[5/4]'
  if (count === 3)
    return index === 0 ? 'row-span-2 aspect-auto h-full' : 'aspect-[4/3]'
  // Two or four: the right-hand column drops, so the pair reads as a spread.
  return cn(
    'aspect-[4/5]',
    index % 2 === 1 && 'translate-y-10 sm:translate-y-16',
  )
}

/**
 * The place itself — the room, the bar, the terrace — told in the
 * merchant's words and photos, with the facts a visitor plans a visit by.
 * Every fact comes from the store's own data: the rating appears only when
 * guests have rated it, the booking line only when it takes bookings.
 */
export function ExperienceSection({ context }: StoreSectionProps) {
  const { store, theme, hours, reservable } = context
  const { title, text, images } = theme.experience
  if (images.length === 0) return null

  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  const ratingCount = store.rating_count ?? 0

  const facts = [
    { label: 'Hoy', value: hours.label },
    ratingCount > 0
      ? {
          label: 'Valoración',
          value: `${formatAverage(store.rating_avg)} de 5 · ${ratingCount} ${ratingCount === 1 ? 'opinión' : 'opiniones'}`,
        }
      : null,
    reservable
      ? {
          label: 'Reservas',
          value: 'En línea, con confirmación del restaurante',
        }
      : null,
  ].filter((fact) => fact !== null)

  const headingId = `${SECTION_ANCHORS.experience}-title`

  return (
    <section
      id={SECTION_ANCHORS.experience}
      aria-labelledby={headingId}
      className="store-section scroll-mt-[var(--store-scroll-offset)] overflow-hidden bg-[var(--store-surface)]"
    >
      <div className="container-page grid items-center gap-14 lg:grid-cols-12 lg:gap-20">
        <Reveal className="min-w-0 space-y-6 lg:col-span-5">
          <p className="store-eyebrow">
            {themeText(theme, 'experienceEyebrow')}
          </p>
          <h2
            id={headingId}
            className="store-heading store-title text-[var(--store-text)]"
          >
            {title}
          </h2>
          {paragraphs.map((paragraph, index) => (
            <p
              key={index}
              className={cn(
                'text-pretty',
                index === 0
                  ? 'text-lead text-[rgb(var(--store-text-rgb)/0.82)]'
                  : 'text-[rgb(var(--store-text-rgb)/0.7)]',
              )}
            >
              {paragraph}
            </p>
          ))}
          <dl className="store-rule divide-y divide-[rgb(var(--store-text-rgb)/0.12)] border-y">
            {facts.map((fact) => (
              <div
                key={fact.label}
                className="flex items-baseline justify-between gap-6 py-4"
              >
                <dt className="text-xs font-semibold tracking-[0.18em] text-[rgb(var(--store-text-rgb)/0.72)] uppercase">
                  {fact.label}
                </dt>
                <dd className="text-right text-sm font-medium text-[var(--store-text)]">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        </Reveal>

        <Reveal
          className={cn(
            'grid grid-cols-2 gap-4 sm:gap-5 lg:col-span-7',
            images.length === 3 && 'grid-rows-2',
            images.length % 2 === 0 && 'pb-10 sm:pb-16',
          )}
        >
          {images.map((image, index) => (
            <div
              key={image.url}
              className={cn(
                'shadow-2 relative overflow-hidden rounded-[var(--store-image-radius)] bg-[rgb(var(--store-text-rgb)/0.06)]',
                frameClass(images.length, index),
              )}
            >
              <Image
                src={image.url}
                alt={image.alt}
                fill
                sizes="(min-width: 1024px) 30vw, 50vw"
                className="object-cover"
              />
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  )
}
