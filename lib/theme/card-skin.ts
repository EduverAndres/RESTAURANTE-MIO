// The few theme values a store card wears on the marketplace. Pure.
import { contrastRatio } from '@/lib/color/contrast'
import { ensureReadable, fontFamilyStack, normalizeTheme } from '@/lib/theme'

export interface CardSkin {
  /** The band under the photo: the store's own page background and text. */
  bg: string
  fg: string
  /** The brand colour: a slim bar, and the whole panel when there is no photo. */
  brand: string
  onBrand: string
  font: string
  weight: number
  uppercase: boolean
}

/**
 * The band takes the store's background, not its brand colour, so a page of
 * many stores stays calm; the brand shows as a slim bar. A merchant may save
 * colours nobody can read (the editor only warns), so a pair under AA falls
 * back to plain ink on white here.
 */
export function cardSkin(saved: unknown): CardSkin {
  const { theme } = ensureReadable(normalizeTheme(saved))
  const readable = contrastRatio(theme.text, theme.background) >= 4.5
  return {
    bg: readable ? theme.background : '#ffffff',
    fg: readable ? theme.text : '#17110e',
    brand: theme.primary,
    onBrand: theme.onPrimary,
    font: fontFamilyStack(theme.fontDisplay),
    weight: theme.headingWeight,
    uppercase: theme.headingCase === 'uppercase',
  }
}
