import { describe, expect, it } from 'vitest'
import { firstSteps, type FirstStepsInput } from '@/lib/store/first-steps'
import { DEFAULT_STORE_THEME } from '@/types/app'

const EMPTY: FirstStepsInput = {
  logo_url: null,
  cover_url: null,
  schedule: {},
  whatsapp_phone: null,
  theme: DEFAULT_STORE_THEME,
  products: [],
}

const photo = { image_url: 'https://images.unsplash.com/a' }
const noPhoto = { image_url: null }

const COMPLETE: FirstStepsInput = {
  logo_url: 'logo',
  cover_url: 'cover',
  schedule: { mon: { open: '08:00', close: '18:00' } },
  whatsapp_phone: '+573001112233',
  theme: { ...DEFAULT_STORE_THEME, primary: '#15803d' },
  products: [photo, photo, photo, noPhoto, noPhoto],
}

const pending = (input: Partial<FirstStepsInput>) =>
  firstSteps({ ...COMPLETE, ...input })
    .filter((step) => !step.done)
    .map((step) => step.label)

describe('firstSteps', () => {
  it('leaves every step pending for an empty store', () => {
    expect(firstSteps(EMPTY).every((step) => !step.done)).toBe(true)
  })

  it('has nothing pending for a complete store', () => {
    expect(pending({})).toEqual([])
  })

  it('accepts the logo and the cover set from the theme editor', () => {
    const theme = {
      ...DEFAULT_STORE_THEME,
      primary: '#15803d',
      logoUrl: 'logo',
      banner: { ...DEFAULT_STORE_THEME.banner, imageUrl: 'cover' },
    }
    expect(pending({ logo_url: null, cover_url: null, theme })).toEqual([])
  })

  it('asks for five products and for photos on more than half of them', () => {
    expect(pending({ products: [photo, photo, photo, photo] })).toEqual([
      'Ten al menos 5 productos disponibles',
    ])
    expect(
      pending({ products: [photo, photo, photo, noPhoto, noPhoto, noPhoto] }),
    ).toEqual(['Ponles foto a la mayoría de tus productos'])
  })

  it('does not take the untouched theme or a broken schedule as done', () => {
    // The database stores the default palette in lowercase.
    expect(
      pending({ theme: { primary: '#c2410c' }, schedule: { mon: 'x' } }),
    ).toEqual(['Define tu horario', 'Elige el estilo de tu página'])
  })
})
