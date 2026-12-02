// Which storefront sections render, and in which order.
//
// `theme.sectionOrder` is the merchant's answer; this adds the two guarantees
// the renderer needs: every core section is accounted for, and a section with
// nothing to show is dropped instead of rendering an empty band.

import { THEME_CORE_SECTIONS, type ThemeSection } from '@/types/app'

/** Removing these would leave a storefront with no identity and no products. */
const ALWAYS_ON: readonly ThemeSection[] = ['hero', 'menu']

/** `false` means "this section has no content right now". */
export type SectionAvailability = Partial<Record<ThemeSection, boolean>>

function isAvailable(
  section: ThemeSection,
  availability: SectionAvailability,
): boolean {
  if (ALWAYS_ON.includes(section)) return true
  return availability[section] !== false
}

/**
 * Resolves the final render list: the given order first (deduplicated, empty
 * sections dropped), then any core section the order forgot.
 */
export function resolveSections(
  order: readonly ThemeSection[],
  availability: SectionAvailability = {},
): ThemeSection[] {
  const resolved: ThemeSection[] = []
  const seen = new Set<ThemeSection>()

  for (const section of order) {
    if (seen.has(section)) continue
    seen.add(section)
    if (isAvailable(section, availability)) resolved.push(section)
  }

  for (const section of THEME_CORE_SECTIONS) {
    if (seen.has(section)) continue
    seen.add(section)
    if (isAvailable(section, availability)) resolved.push(section)
  }

  return resolved
}

/**
 * The element id each section renders under, so the header nav, the footer
 * and the hero's scroll cue link to the same anchors the sections own.
 * `informacion` predates the "Ubicación y contacto" name and is kept so links
 * already shared keep landing in the right place.
 */
export const SECTION_ANCHORS: Record<ThemeSection, string> = {
  hero: 'top',
  featured: 'destacados',
  story: 'historia',
  menu: 'menu',
  experience: 'experiencia',
  gallery: 'galeria',
  info: 'informacion',
  reviews: 'opiniones',
  reservations: 'reservas',
  social: 'redes',
}

/** How each section is named in the storefront's own navigation. */
const NAV_LABELS: Partial<Record<ThemeSection, string>> = {
  story: 'Historia',
  featured: 'Especialidades',
  menu: 'Menú',
  experience: 'Experiencia',
  gallery: 'Galería',
  reviews: 'Opiniones',
  reservations: 'Reservas',
  info: 'Ubicación',
}

export interface SectionLink {
  section: ThemeSection
  href: string
  label: string
}

/**
 * Navigation entries for the sections that actually render, in page order.
 * The hero and the social band are left out: one is the top of the page, the
 * other a row of icons the footer already repeats.
 */
export function sectionLinks(sections: readonly ThemeSection[]): SectionLink[] {
  return sections.flatMap((section) => {
    const label = NAV_LABELS[section]
    return label
      ? [{ section, href: `#${SECTION_ANCHORS[section]}`, label }]
      : []
  })
}
