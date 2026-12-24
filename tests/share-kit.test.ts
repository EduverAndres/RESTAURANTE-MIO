import { describe, expect, it, vi } from 'vitest'
import { contrastRatio } from '@/lib/color/contrast'
import { fitText, kitColors, shareWhatsAppUrl } from '@/lib/store/share-kit'
import { ensureReadable } from '@/lib/theme'
import { THEME_PRESETS } from '@/lib/theme/presets'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({
  env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.co' },
}))
const { isStorePhotoUrl } = await import('@/lib/store/story-assets')

const BOX = { width: 900, height: 400, max: 240, lineHeight: 1 }

describe('fitText', () => {
  it('keeps linking words with the word they introduce', () => {
    const { lines, size } = fitText(
      'Restaurante y Pescadería La Bendición de Dios',
      'Inter',
      BOX,
    )
    expect(lines.join(' ')).toBe(
      'Restaurante y Pescadería La Bendición de Dios',
    )
    for (const line of lines) expect(line).not.toMatch(/ (y|La|de)$/)
    expect(lines.length * size).toBeLessThanOrEqual(BOX.height)
  })

  it('never goes over the maximum and gives a narrow face more size', () => {
    expect(fitText('Oa', 'Inter', BOX).size).toBe(240)
    const name = 'Pescadería'
    expect(fitText(name, 'Instrument Serif', BOX).size).toBeGreaterThan(
      fitText(name, 'Fraunces', BOX).size,
    )
  })
})

it('fits emoji, and a name saved past the form limit, without stalling', () => {
  const emoji = fitText('🍔🍔🍔🍔🍔🍔', 'Inter', BOX)
  expect(emoji.size * 6).toBeLessThanOrEqual(BOX.width)
  const start = performance.now()
  const { lines } = fitText('b '.repeat(500), 'Inter', BOX)
  expect(lines.join(' ').length).toBeLessThanOrEqual(60)
  expect(performance.now() - start).toBeLessThan(500)
})

describe('kitColors', () => {
  const themes = [
    ...THEME_PRESETS.map((preset) => preset.theme),
    ...['#f9c6d7', '#ffffff', '#000000', '#777777', '#facc15'].map(
      (primary) => ({ ...THEME_PRESETS[2].theme, primary, accent: primary }),
    ),
  ]

  it('stays readable for every preset and for difficult brand colours', () => {
    for (const saved of themes) {
      const colors = kitColors(ensureReadable(saved).theme)
      expect(contrastRatio(colors.ink, colors.field)).toBeGreaterThan(4.4)
      expect(contrastRatio(colors.name, colors.field)).toBeGreaterThan(3)
    }
  })
})

describe('shareWhatsAppUrl', () => {
  it('opens a message with the name and the link', () => {
    const url = new URL(shareWhatsAppUrl('Pan & Café', 'https://x.co/t/pan'))
    expect(url.host).toBe('wa.me')
    expect(url.searchParams.get('text')).toContain('Pan & Café')
    expect(url.searchParams.get('text')).toContain('https://x.co/t/pan')
  })
})

describe('isStorePhotoUrl', () => {
  it('only lets the server request the known image hosts', () => {
    const path = '/storage/v1/object/public/stores/a.webp'
    expect(isStorePhotoUrl(`https://db.example.co${path}`)).toBe(true)
    expect(isStorePhotoUrl('https://images.unsplash.com/a')).toBe(true)
    for (const url of [
      'http://169.254.169.254/latest/meta-data',
      'https://db.example.co/rest/v1/orders',
      `https://abc.supabase.co${path}`,
      `https://evil.co${path}`,
      'https://images.unsplash.com.evil.co/a',
      'nope',
    ])
      expect(isStorePhotoUrl(url)).toBe(false)
  })
})
