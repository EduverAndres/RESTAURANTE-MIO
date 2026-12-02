import { ArrowDownIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import {
  HeroCta,
  HeroLogo,
  HeroName,
  HeroTagline,
} from '@/components/store/hero/hero-parts'
import { StatusChips } from '@/components/store/status-chips'
import { StoreImage } from '@/components/store/store-image'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { SECTION_ANCHORS } from '@/lib/store/sections'
import { cn } from '@/lib/utils'

/** The neighbourhood: the last part of the street line, when it has one. */
function placeOf(address: string | null): string | null {
  if (!address) return null
  const parts = address.split(',').map((part) => part.trim())
  return parts.length > 1 ? (parts.at(-1) ?? null) : null
}

/** Order of appearance on the first paint; uneven on purpose. */
function rise(delayMs: number): CSSProperties {
  return { '--store-rise-delay': `${delayMs}ms` } as CSSProperties
}

/**
 * The cinematic cover: the photograph fills the first screen, settles once on
 * arrival, and everything else is laid over it — the place, the name set very
 * large, the slogan, the two decisions (book a table, see the menu) and the
 * facts. A hairline frame inset from the edges gives it the finish of a
 * printed menu. The default layout, and the one that rewards a good photo.
 */
export function HeroFull({ context }: StoreSectionProps) {
  const { store, theme, sections } = context
  const image = theme.banner.imageUrl ?? store.cover_url
  const overlay = theme.banner.overlayOpacity
  const centered = theme.hero.align === 'center'
  const place = placeOf(store.address)
  const eyebrow = [store.category, place].filter(Boolean).join(' · ')
  const next = sections[sections.indexOf('hero') + 1]

  return (
    <header className="relative isolate flex min-h-[max(36rem,calc(100svh-var(--store-nav-top)))] w-full flex-col justify-end overflow-hidden bg-black">
      <div className="store-hero-media absolute inset-0 -z-10">
        <StoreImage
          src={image}
          alt=""
          seed={store.slug}
          color={theme.primary}
          label={store.name}
          sizes="100vw"
          priority
          initialScale={2.6}
        />
      </div>
      {/* A floor for the copy, set by the merchant's darkening slider. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10"
        style={{
          background: `linear-gradient(to top, rgb(0 0 0 / ${Math.min(overlay + 0.5, 0.94)}) 0%, rgb(0 0 0 / ${overlay}) 48%, rgb(0 0 0 / ${Math.max(overlay - 0.25, 0.08)}) 100%)`,
        }}
      />
      {/* A soft vignette, so the eye stays inside the photograph. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(130%_90%_at_50%_10%,transparent_45%,rgb(0_0_0/0.42)_100%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-5 hidden rounded-[min(var(--store-radius),20px)] border border-white/15 lg:block"
      />

      <div
        className={cn(
          'container-page relative flex flex-col gap-6 pt-28 pb-14 sm:pb-20 lg:pb-24',
          centered && 'items-center text-center',
        )}
      >
        <div
          className={cn(
            'store-rise flex items-center gap-4',
            centered && 'flex-col',
          )}
          style={rise(60)}
        >
          <HeroLogo context={context} />
          {eyebrow ? (
            <p className="store-eyebrow [--store-eyebrow-color:rgb(255_255_255/0.85)]">
              {eyebrow}
            </p>
          ) : null}
        </div>

        <div className="store-rise" style={rise(140)}>
          <HeroName
            name={store.name}
            className={cn(
              'store-display max-w-[13ch] text-white [text-shadow:0_2px_30px_rgb(0_0_0/0.35)]',
              centered && 'mx-auto',
            )}
          />
        </div>

        <div className="store-rise" style={rise(240)}>
          <HeroTagline
            context={context}
            className={cn(
              'text-lead max-w-xl text-white/85',
              centered && 'mx-auto',
            )}
          />
        </div>

        <div className="store-rise" style={rise(320)}>
          <HeroCta
            context={context}
            tone="image"
            className={cn(centered && 'justify-center')}
          />
        </div>

        <div className="store-rise pt-2" style={rise(420)}>
          <StatusChips
            context={context}
            tone="image"
            className={cn(centered && 'justify-center')}
          />
        </div>
      </div>

      {next ? (
        <a
          href={`#${SECTION_ANCHORS[next]}`}
          className="group absolute right-10 bottom-10 hidden items-center gap-3 text-xs font-medium tracking-[0.22em] text-white/75 uppercase transition-colors hover:text-white lg:inline-flex"
        >
          Descubre
          <span className="flex size-9 items-center justify-center rounded-full border border-white/35 transition-[border-color,transform] duration-200 group-hover:border-white group-active:scale-95">
            <ArrowDownIcon aria-hidden="true" className="size-4" />
          </span>
        </a>
      ) : null}
    </header>
  )
}
