import { ArrowRightIcon, CalendarDaysIcon } from 'lucide-react'
import { StoreImage } from '@/components/store/store-image'
import type { StorefrontContext } from '@/components/store/storefront-context'
import { cn } from '@/lib/utils'
import type { ThemeLogoSize } from '@/types/app'

/** Where the menu section anchors, so every hero CTA can point at it. */
export const MENU_ANCHOR = 'menu'

const LOGO_SIZE: Record<ThemeLogoSize, string> = {
  sm: 'size-14 sm:size-16',
  md: 'size-20 sm:size-24',
  lg: 'size-28 sm:size-32',
}

interface HeroLogoProps {
  context: StorefrontContext
  /** Circular for the compact bar, themed shape everywhere else. */
  shape?: 'theme' | 'circle'
  className?: string
}

export function HeroLogo({
  context,
  shape = 'theme',
  className,
}: HeroLogoProps) {
  const { store, theme } = context
  if (!theme.hero.showLogo) return null
  const src = theme.logoUrl ?? store.logo_url

  return (
    <div
      className={cn(
        'shadow-2 relative shrink-0 overflow-hidden bg-[var(--store-surface)] ring-2 ring-[rgb(var(--store-background-rgb)/0.9)]',
        LOGO_SIZE[theme.hero.logoSize],
        shape === 'circle' ? 'rounded-full' : 'rounded-[var(--store-radius)]',
        className,
      )}
    >
      <StoreImage
        src={src}
        alt=""
        seed={`logo-${store.slug}`}
        color={theme.primary}
        label={store.name}
        sizes="128px"
        initialScale={1.15}
      />
    </div>
  )
}

interface HeroNameProps {
  name: string
  className?: string
  /** The hero owns the page's single h1. */
  as?: 'h1' | 'p'
}

export function HeroName({ name, className, as = 'h1' }: HeroNameProps) {
  const Tag = as
  return <Tag className={cn('store-heading', className)}>{name}</Tag>
}

export function HeroTagline({
  context,
  className,
}: {
  context: StorefrontContext
  className?: string
}) {
  const text = context.theme.hero.tagline ?? context.store.description
  if (!text) return null
  return <p className={cn('text-pretty', className)}>{text}</p>
}

/** Where the booking band anchors on the storefront. */
export const RESERVATIONS_ANCHOR = 'reservas'

/**
 * Where "Reservar mesa" goes: the booking band on this page when it renders,
 * the booking page otherwise. Both run the same flow.
 */
export function reservationHref(context: StorefrontContext): string {
  return context.sections.includes('reservations')
    ? `#${RESERVATIONS_ANCHOR}`
    : `/t/${context.store.slug}/reservar`
}

const CTA_BASE = 'group h-12 px-6 text-[0.8125rem] tracking-[0.12em] uppercase'

/**
 * The cover's two decisions. A restaurant that takes bookings leads with the
 * table and offers the menu second; one that does not leads with the menu.
 * `tone="image"` keeps the secondary button readable on a photograph, where
 * the brand colour alone may vanish.
 */
export function HeroCta({
  context,
  className,
  tone = 'surface',
}: {
  context: StorefrontContext
  className?: string
  tone?: 'surface' | 'image'
}) {
  const menuLabel = context.theme.hero.ctaLabel ?? 'Ver el menú'
  const arrow = (
    <ArrowRightIcon
      aria-hidden="true"
      className="size-4 transition-transform duration-200 ease-[var(--ease-out-strong)] group-hover:translate-x-0.5"
    />
  )
  const secondary =
    tone === 'image'
      ? 'inline-flex items-center justify-center gap-2 rounded-[var(--store-button-radius)] border border-white/45 font-semibold text-white backdrop-blur-sm transition-[background-color,border-color,scale] duration-150 ease-[var(--ease-out-strong)] hover:border-white hover:bg-white/10 active:scale-[0.97]'
      : 'store-btn-outline'

  if (!context.reservable) {
    return (
      <div className={cn('flex flex-wrap items-center gap-3', className)}>
        <a href={`#${MENU_ANCHOR}`} className={cn('store-btn', CTA_BASE)}>
          {menuLabel}
          {arrow}
        </a>
      </div>
    )
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      <a href={reservationHref(context)} className={cn('store-btn', CTA_BASE)}>
        <CalendarDaysIcon aria-hidden="true" className="size-4" />
        Reservar mesa
      </a>
      <a href={`#${MENU_ANCHOR}`} className={cn(secondary, CTA_BASE)}>
        {menuLabel}
        {arrow}
      </a>
    </div>
  )
}

/** The tenant pattern, as a decorative wash behind a hero. */
export function HeroPattern({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('store-pattern absolute inset-0', className)}
    />
  )
}

/** The optional brand gradient, painted under the content. */
export function HeroGradient({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'absolute inset-0 bg-[image:var(--store-gradient)]',
        className,
      )}
    />
  )
}
