'use client'

import { CalendarDaysIcon, MenuIcon, SearchIcon, XIcon } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { FavoriteButton } from '@/components/store/favorite-button'
import { useMenuSearch } from '@/components/store/menu-search-store'
import { PlaceholderImage } from '@/components/store/placeholder-image'
import { SchemeToggle } from '@/components/store/scheme-toggle'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { APP_NAME } from '@/lib/env'
import {
  mergeSpyEntries,
  pickActiveSection,
  type SpyEntry,
} from '@/lib/store/scroll-spy'
import type { SectionLink } from '@/lib/store/sections'
import { themeToCssVars } from '@/lib/theme'
import { cn } from '@/lib/utils'
import type { StoreTheme, ThemeSection } from '@/types/app'

/** Inline links on a wide screen; the full list always lives in the menu. */
const INLINE_LIMIT = 4
const INLINE_PRIORITY: readonly ThemeSection[] = [
  'menu',
  'featured',
  'story',
  'gallery',
  'experience',
  'reviews',
  'info',
]

/** How far below the viewport top a section counts as "current". */
const SPY_OFFSET_PX = 140

/**
 * The section in view, for `aria-current` in the nav. Sections stream in
 * behind Suspense, so ids missing on mount are picked up as they arrive.
 */
function useActiveSection(ids: readonly string[]): string | null {
  const [active, setActive] = useState<string | null>(null)
  const key = ids.join('|')

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const wanted = key ? key.split('|') : []
    let entries: SpyEntry[] = []
    const observed = new Set<string>()

    const observer = new IntersectionObserver(
      (batch) => {
        entries = mergeSpyEntries(
          entries,
          batch.map((entry) => ({
            id: entry.target.id,
            isIntersecting: entry.isIntersecting,
            top: entry.boundingClientRect.top - SPY_OFFSET_PX,
          })),
        )
        setActive((previous) => pickActiveSection(entries, previous))
      },
      { rootMargin: `-${SPY_OFFSET_PX}px 0px -45% 0px` },
    )

    function scan(): boolean {
      for (const id of wanted) {
        if (observed.has(id)) continue
        const element = document.getElementById(id)
        if (!element) continue
        observed.add(id)
        entries = [...entries, { id, isIntersecting: false, top: 0 }]
        observer.observe(element)
      }
      return observed.size === wanted.length
    }

    let mutations: MutationObserver | null = null
    if (!scan() && typeof MutationObserver !== 'undefined') {
      mutations = new MutationObserver(() => {
        if (scan()) mutations?.disconnect()
      })
      mutations.observe(document.body, { childList: true, subtree: true })
    }

    return () => {
      observer.disconnect()
      mutations?.disconnect()
    }
  }, [key])

  return active
}

interface StoreHeaderProps {
  storeId: string
  storeSlug: string
  storeName: string
  logoUrl: string | null
  primary: string
  isFavorite: boolean
  /** The merchant chose `mode: "auto"`, so the visitor gets the choice. */
  offerSchemeToggle: boolean
  /** The tenant skin, carried into the portalled menu. */
  theme: StoreTheme
  /** The sections that render, in page order. */
  links: SectionLink[]
  /** Where "Reservar" goes, or null when the store takes no bookings. */
  reserveHref: string | null
}

/**
 * The storefront's own bar, under the site header (on a phone it is the only
 * one, so it carries the platform's icon home): identity on the left, the
 * page's sections on a wide screen, then search, the personal controls and
 * the booking button. A menu button lists every section on any width. It
 * stays visible while the visitor scrolls, so searching or booking never
 * means scrolling back to the top.
 */
export function StoreHeader({
  storeId,
  storeSlug,
  storeName,
  logoUrl,
  primary,
  isFavorite,
  offerSchemeToggle,
  theme,
  links,
  reserveHref,
}: StoreHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const inline = useMemo(() => {
    const chosen = new Set(
      INLINE_PRIORITY.filter((section) =>
        links.some((link) => link.section === section),
      ).slice(0, INLINE_LIMIT),
    )
    return links.filter((link) => chosen.has(link.section))
  }, [links])
  const ids = useMemo(() => links.map((link) => link.href.slice(1)), [links])
  const active = useActiveSection(ids)
  const query = useMenuSearch((state) => state.query)
  const setQuery = useMenuSearch((state) => state.setQuery)
  const reset = useMenuSearch((state) => state.reset)
  const [expanded, setExpanded] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (expanded) inputRef.current?.focus()
  }, [expanded])

  // The search term belongs to this visit, not to the next one.
  useEffect(() => () => reset(), [reset])

  return (
    <div
      data-store-header
      className="sticky top-[var(--site-header-h)] z-40 border-b border-[rgb(var(--store-text-rgb)/0.08)] bg-[rgb(var(--store-background-rgb)/0.9)] backdrop-blur-md"
    >
      <div className="container-page flex h-[var(--store-header-h)] items-center gap-2 sm:gap-3">
        <Link
          href="/"
          aria-label={`${APP_NAME}, ir al inicio`}
          className="shrink-0 md:hidden"
        >
          <Image src="/icon.svg" alt="" width={34} height={34} unoptimized />
        </Link>
        <a
          href="#top"
          className="flex min-w-0 items-center gap-2.5"
          aria-label={`Volver al inicio de ${storeName}`}
        >
          <span
            className={cn(
              'relative size-8 shrink-0 overflow-hidden rounded-full bg-[var(--store-surface)]',
              // Initials say less than the name, which needs the room.
              !logoUrl && 'max-md:hidden',
            )}
          >
            {logoUrl ? (
              <Image
                src={logoUrl}
                alt=""
                fill
                sizes="32px"
                className="object-cover"
              />
            ) : (
              <PlaceholderImage
                seed={`logo-${storeSlug}`}
                color={primary}
                label={storeName}
                initialScale={1.3}
              />
            )}
          </span>
          <span
            className={cn(
              'store-heading line-clamp-2 text-sm leading-tight text-[var(--store-text)] max-[359px]:text-xs md:line-clamp-1 md:text-base',
              expanded && 'hidden sm:block',
            )}
          >
            {storeName}
          </span>
        </a>

        {inline.length > 0 ? (
          <nav
            aria-label={`Secciones de ${storeName}`}
            className="mx-auto hidden items-center gap-6 xl:flex"
          >
            {inline.map((link) => (
              <a
                key={link.section}
                href={link.href}
                aria-current={
                  active === link.href.slice(1) ? 'true' : undefined
                }
                className="store-nav-link"
              >
                {link.label}
              </a>
            ))}
          </nav>
        ) : null}

        <div
          className={cn(
            'ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2 [&>button]:shrink-0',
            expanded ? 'flex-1' : 'max-sm:shrink-0',
          )}
        >
          <div
            className={cn(
              'relative min-w-0',
              expanded ? 'flex-1' : 'hidden sm:block sm:w-56',
            )}
          >
            <label htmlFor="store-search" className="sr-only">
              Buscar en el menú de {storeName}
            </label>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[rgb(var(--store-text-rgb)/0.5)]"
            />
            <input
              ref={inputRef}
              id="store-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setQuery('')
                  setExpanded(false)
                }
              }}
              placeholder="Buscar un plato…"
              autoComplete="off"
              className="h-9 w-full rounded-[var(--store-button-radius)] border border-[rgb(var(--store-text-rgb)/0.12)] bg-[var(--store-surface)] pr-8 pl-9 text-sm text-[var(--store-text)] placeholder:text-[rgb(var(--store-text-rgb)/0.45)] focus-visible:border-[var(--store-primary)] focus-visible:ring-2 focus-visible:ring-[rgb(var(--store-primary-rgb)/0.3)] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Borrar la búsqueda"
                className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-[rgb(var(--store-text-rgb)/0.6)] hover:bg-[rgb(var(--store-text-rgb)/0.08)]"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-label="Buscar en el menú"
            className="inline-flex size-9 items-center justify-center rounded-full bg-[rgb(var(--store-text-rgb)/0.07)] text-[var(--store-text)] sm:hidden"
          >
            {expanded ? (
              <XIcon aria-hidden="true" className="size-4" />
            ) : (
              <SearchIcon aria-hidden="true" className="size-4" />
            )}
          </button>

          {offerSchemeToggle ? <SchemeToggle storeSlug={storeSlug} /> : null}

          <FavoriteButton
            storeId={storeId}
            storeName={storeName}
            initial={isFavorite}
            className="size-9 bg-[rgb(var(--store-text-rgb)/0.07)] text-[var(--store-text)] backdrop-blur-none"
          />

          {reserveHref ? (
            <a
              href={reserveHref}
              className="store-btn hidden h-9 px-4 text-xs tracking-[0.12em] uppercase md:inline-flex"
            >
              <CalendarDaysIcon aria-hidden="true" className="size-3.5" />
              Reservar
            </a>
          ) : null}

          {links.length > 0 ? (
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger
                aria-label={`Abrir el menú de ${storeName}`}
                className="inline-flex size-9 items-center justify-center rounded-full bg-[rgb(var(--store-text-rgb)/0.07)] text-[var(--store-text)] transition-[background-color,scale] duration-150 hover:bg-[rgb(var(--store-text-rgb)/0.12)] active:scale-95"
              >
                <MenuIcon aria-hidden="true" className="size-4" />
              </SheetTrigger>
              {/* Portalled to the body, so the tenant skin travels with it. */}
              <SheetContent
                side="right"
                data-store-theme=""
                style={themeToCssVars(theme) as CSSProperties}
                className="flex w-full flex-col gap-0 bg-[var(--store-surface)] p-0 font-[family-name:var(--store-font-body)] text-[var(--store-text)] duration-300 ease-[var(--ease-drawer)] sm:max-w-sm"
              >
                <SheetHeader className="border-b border-[rgb(var(--store-text-rgb)/0.1)] px-6 py-5 text-left">
                  <SheetTitle className="store-heading text-h3 text-[var(--store-text)]">
                    {storeName}
                  </SheetTitle>
                  <SheetDescription className="text-[rgb(var(--store-text-rgb)/0.7)]">
                    Recorre la página
                  </SheetDescription>
                </SheetHeader>
                <nav
                  aria-label={`Secciones de ${storeName}`}
                  className="flex-1 overflow-y-auto px-6 py-4"
                >
                  <ul>
                    {links.map((link) => (
                      <li key={link.section}>
                        <SheetClose asChild>
                          <a
                            href={link.href}
                            aria-current={
                              active === link.href.slice(1) ? 'true' : undefined
                            }
                            className="store-heading flex min-h-14 items-center border-b border-[rgb(var(--store-text-rgb)/0.08)] text-2xl text-[var(--store-text)] transition-colors duration-150 hover:text-[var(--store-primary)] aria-[current=true]:text-[var(--store-primary)]"
                          >
                            {link.label}
                          </a>
                        </SheetClose>
                      </li>
                    ))}
                  </ul>
                </nav>
                {reserveHref ? (
                  <div className="border-t border-[rgb(var(--store-text-rgb)/0.1)] p-6">
                    <SheetClose asChild>
                      <a
                        href={reserveHref}
                        className="store-btn h-12 w-full text-[0.8125rem] tracking-[0.12em] uppercase"
                      >
                        <CalendarDaysIcon
                          aria-hidden="true"
                          className="size-4"
                        />
                        Reservar mesa
                      </a>
                    </SheetClose>
                  </div>
                ) : null}
              </SheetContent>
            </Sheet>
          ) : null}
        </div>
      </div>
    </div>
  )
}
