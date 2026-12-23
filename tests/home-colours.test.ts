import { describe, expect, it } from 'vitest'
import { contrastRatio } from '@/lib/color/contrast'
import {
  DAY_PLANS,
  barranquillaHour,
  planForHour,
} from '@/lib/marketplace/plans-of-day'
import { cardSkin } from '@/lib/theme/card-skin'

describe('day plans', () => {
  it.each(DAY_PLANS)('$key reads at AA on its own ground', ({ bg, fg }) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5)
  })

  it('opens on the plan that fits the hour, wrapping past midnight', () => {
    expect([3, 4, 11, 15, 18, 22].map(planForHour)).toEqual([
      'noche',
      'fresco',
      'rapido',
      'pizza',
      'fino',
      'noche',
    ])
    expect(barranquillaHour(new Date('2026-12-22T02:30:00Z'))).toBe(21)
    expect(barranquillaHour(new Date('2026-12-22T17:00:00Z'))).toBe(12)
  })
})

describe('cardSkin', () => {
  it('wears the store background and keeps the brand apart', () => {
    expect(
      cardSkin({ background: '#1f0509', text: '#f6dcc8', primary: '#b3261e' }),
    ).toMatchObject({ bg: '#1f0509', fg: '#f6dcc8', brand: '#b3261e' })
  })

  it.each([null, 'broken', { background: '#777777', text: '#888888' }])(
    'stays readable with a missing, invalid or illegible theme (%j)',
    (saved) => {
      const skin = cardSkin(saved)
      expect(contrastRatio(skin.fg, skin.bg)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(skin.onBrand, skin.brand)).toBeGreaterThanOrEqual(3)
    },
  )
})
