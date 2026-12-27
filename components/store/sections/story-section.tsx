import { Reveal } from '@/components/motion/reveal'
import { StoreImage } from '@/components/store/store-image'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { themeText } from '@/lib/theme'
import { cn } from '@/lib/utils'

/**
 * The merchant's own words, set like a magazine opener: the first paragraph
 * in the display face as a lead, the rest as body copy, the restaurant's name
 * as the sign-off. With a photograph the text sits beside it, framed by an
 * offset hairline; without one the text takes a single, narrower column.
 * Paragraphs are split on blank lines so a 600-character story does not
 * arrive as one wall.
 */
export function StorySection({ context }: StoreSectionProps) {
  const { store, theme } = context
  const { story } = theme
  if (!story.enabled || !story.text.trim()) return null

  const paragraphs = story.text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  const [lead, ...rest] = paragraphs
  const image = story.imageUrl

  return (
    <section
      id="historia"
      aria-labelledby="historia-title"
      className="store-section scroll-mt-[var(--store-scroll-offset)] overflow-hidden"
    >
      <div
        className={cn(
          'container-page grid items-center gap-12 lg:gap-20',
          image && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]',
        )}
      >
        {image ? (
          <Reveal className="relative mx-auto w-full max-w-md lg:max-w-none">
            <div
              aria-hidden="true"
              className="absolute inset-0 translate-x-4 translate-y-4 rounded-[var(--store-image-radius)] border border-[rgb(var(--store-primary-rgb)/0.45)] sm:translate-x-6 sm:translate-y-6"
            />
            <div className="shadow-3 relative aspect-[4/5] overflow-hidden rounded-[var(--store-image-radius)] bg-[rgb(var(--store-text-rgb)/0.06)]">
              <StoreImage
                src={image}
                alt=""
                seed={`historia-${store.slug}`}
                color={theme.primary}
                label={store.name}
                sizes="(min-width: 1024px) 40vw, 90vw"
                initialScale={2}
              />
            </div>
          </Reveal>
        ) : null}

        <Reveal
          className={cn('min-w-0 space-y-6', !image && 'mx-auto max-w-3xl')}
        >
          <p className="store-eyebrow">{themeText(theme, 'storyEyebrow')}</p>
          <h2
            id="historia-title"
            className="store-heading store-title text-[var(--store-text)]"
          >
            {story.title}
          </h2>
          {lead ? (
            <p className="store-heading text-[clamp(1.25rem,1rem+0.9vw,1.75rem)] leading-snug text-pretty text-[rgb(var(--store-text-rgb)/0.9)]">
              {lead}
            </p>
          ) : null}
          {rest.length > 0 ? (
            <div className="space-y-4 text-[rgb(var(--store-text-rgb)/0.72)]">
              {rest.map((paragraph, index) => (
                <p key={index} className="text-pretty">
                  {paragraph}
                </p>
              ))}
            </div>
          ) : null}
          <p className="store-rule flex items-center gap-4 border-t pt-6">
            <span className="store-heading text-2xl text-[var(--store-primary)] italic">
              {store.name}
            </span>
          </p>
        </Reveal>
      </div>
    </section>
  )
}
