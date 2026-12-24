// The rules behind the share kit: the message, the short link, the colours
// and the size of the store's name on the story image and the poster. Pure.
import { contrastRatio, relativeLuminance } from '@/lib/color/contrast'
import type { StoreTheme, ThemeFont } from '@/types/app'

export function shareWhatsAppUrl(storeName: string, url: string): string {
  const text = `Ya puedes pedir en ${storeName} desde tu celular. Mira la carta y haz tu pedido aquí: ${url}`
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}

/** The link as people read it: no scheme. */
export function shortLink(url: string): string {
  return url.replace(/^https?:\/\//, '')
}

/** WCAG AA for large text, the only size the name is ever set in. */
const AA_LARGE = 3

export interface KitColors {
  /** The one colour field of the piece. */
  field: string
  /** Text on the field. */
  ink: string
  /** The store's name on the field. */
  name: string
}

/**
 * A light brand paints the field with its main colour; a dark one keeps its
 * dark page and lets the main colour speak through the name. The name takes
 * the brand's second colour only where it can be read.
 */
export function kitColors(theme: StoreTheme): KitColors {
  const dark = relativeLuminance(theme.background) < 0.18
  const field = dark ? theme.background : theme.primary
  const pageInk =
    contrastRatio(theme.text, field) >= 4.5 ? theme.text : '#ffffff'
  const ink = dark ? pageInk : theme.onPrimary
  const highlight = dark ? theme.primary : theme.accent
  return {
    field,
    ink,
    name: contrastRatio(highlight, field) >= AA_LARGE ? highlight : ink,
  }
}

/** Advance of a character in em, for a typical sans; see FONT_WIDTH. */
function advance(char: string): number {
  // Emoji and other full-width characters.
  if (char > '\u2190') return 1.5
  if (/[mwMW]/.test(char)) return 0.92
  if (/[\sfijlrtI.,'’|!-]/.test(char)) return 0.36
  return /[A-ZÁÉÍÓÚÑÜ&]/.test(char) ? 0.72 : 0.59
}

function widthOf(text: string): number {
  return [...text].reduce((total, char) => total + advance(char), 0)
}

/**
 * How wide a heading runs against `advance`, measured in the browser at the
 * heaviest weight. The rest of the theme fonts stay under the default.
 */
const FONT_WIDTH: Partial<Record<ThemeFont, number>> = {
  Fraunces: 1.07,
  'Instrument Serif': 0.72,
}
const DEFAULT_FONT_WIDTH = 1.05

const MAX_LINES = 6
/** The store form's own limit; the column has none and the search below grows fast. */
const MAX_CHARS = 60

/** Words that must not end a line: "y Pescadería", "de Dios". */
const LINKING_WORD = /(?<=\s)(y|e|de|del|la|las|los|el|en|con|al|a|&)\s+/gi

export interface FittedText {
  lines: string[]
  size: number
}

/**
 * The largest size at which a text fits a box, and where it breaks. Neither
 * Satori nor print CSS can fit text, so the width is estimated from the
 * letters. Any unit works, as long as the box and the sizes share it.
 */
export function fitText(
  text: string,
  font: ThemeFont,
  box: { width: number; height: number; max: number; lineHeight: number },
): FittedText {
  const width = box.width / (FONT_WIDTH[font] ?? DEFAULT_FONT_WIDTH)
  const words = [...text.trim()]
    .slice(0, MAX_CHARS)
    .join('')
    .trim()
    .replace(LINKING_WORD, '$1\u00a0')
    .split(/[^\S\u00a0]+/)
    .map((word) => word.replaceAll('\u00a0', ' '))
  const known = new Map<string, string[]>()
  let best: FittedText = { lines: [], size: 0 }

  for (let count = 1; count <= Math.min(words.length, MAX_LINES); count += 1) {
    const lines = balancedLines(words, count, known)
    const size = Math.min(
      box.max,
      width / Math.max(...lines.map(widthOf)),
      box.height / (count * box.lineHeight),
    )
    if (size > best.size) best = { lines, size }
  }
  return best
}

/**
 * `count` lines (or fewer) with the shortest possible longest line. `words` is
 * always a tail of the same name, so its length identifies it in `known`.
 */
function balancedLines(
  words: string[],
  count: number,
  known: Map<string, string[]>,
): string[] {
  if (count === 1 || words.length === 1) return [words.join(' ')]
  const key = `${words.length}/${count}`
  const seen = known.get(key)
  if (seen) return seen
  let best: string[] = []
  let bestWidth = Infinity
  for (let cut = 1; cut <= words.length - count + 1; cut += 1) {
    const lines = [
      words.slice(0, cut).join(' '),
      ...balancedLines(words.slice(cut), count - 1, known),
    ]
    const width = Math.max(...lines.map(widthOf))
    if (width < bestWidth) [best, bestWidth] = [lines, width]
  }
  known.set(key, best)
  return best
}
