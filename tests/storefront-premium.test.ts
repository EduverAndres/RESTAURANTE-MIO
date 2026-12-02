import { describe, expect, it } from 'vitest'
import { normalizeTheme } from '@/lib/theme'
import { THEME_PRESETS, applyPreset, findPreset } from '@/lib/theme/presets'
import { directionsHref, telHref, whatsappUrl } from '@/lib/store/contact'
import { pickFeaturedReview } from '@/lib/store/reviews-summary'
import {
  SECTION_ANCHORS,
  resolveSections,
  sectionLinks,
} from '@/lib/store/sections'
import { linkedAssetColumn, STORE_ASSET_KINDS } from '@/lib/validations/store'
import { storeThemeSchema } from '@/lib/validations/theme'
import {
  DEFAULT_STORE_THEME,
  THEME_EXPERIENCE_MAX_IMAGES,
  THEME_GALLERY_MAX_IMAGES,
  THEME_SECTIONS,
} from '@/types/app'

const photo = (n: number) => ({
  url: `https://example.supabase.co/storage/v1/object/public/store-assets/s/gallery-${n}.jpg`,
  alt: `Foto ${n}`,
})

describe('theme photo sections: normalizeTheme', () => {
  it('fills experience and gallery from the defaults on a theme without them', () => {
    const theme = normalizeTheme({ primary: '#112233' })
    expect(theme.experience).toEqual(DEFAULT_STORE_THEME.experience)
    expect(theme.gallery).toEqual(DEFAULT_STORE_THEME.gallery)
  })

  it('keeps valid photos in order with their alt text', () => {
    const theme = normalizeTheme({
      gallery: { title: 'Nuestros platos', images: [photo(1), photo(2)] },
    })
    expect(theme.gallery).toEqual({
      title: 'Nuestros platos',
      images: [photo(1), photo(2)],
    })
  })

  it('drops non-http URLs, malformed entries and repeated URLs', () => {
    const theme = normalizeTheme({
      gallery: {
        images: [
          photo(1),
          { url: 'javascript:alert(1)', alt: 'x' },
          { url: 'data:image/png;base64,AAAA', alt: 'x' },
          'https://example.com/plain-string.jpg',
          null,
          { alt: 'sin url' },
          { ...photo(1), alt: 'duplicada' },
          photo(2),
        ],
      },
    })
    expect(theme.gallery.images).toEqual([photo(1), photo(2)])
  })

  it('caps each band at its photo limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => photo(i))
    const theme = normalizeTheme({
      experience: { images: many },
      gallery: { images: many },
    })
    expect(theme.experience.images).toHaveLength(THEME_EXPERIENCE_MAX_IMAGES)
    expect(theme.gallery.images).toHaveLength(THEME_GALLERY_MAX_IMAGES)
  })

  it('trims alt text, caps it at 120 characters and defaults it to empty', () => {
    const theme = normalizeTheme({
      gallery: {
        images: [
          { url: photo(1).url, alt: `  ${'a'.repeat(200)}  ` },
          { url: photo(2).url },
        ],
      },
    })
    expect(theme.gallery.images[0].alt).toHaveLength(120)
    expect(theme.gallery.images[1].alt).toBe('')
  })

  it('caps the experience text at 600 characters and keeps a blank title at its default', () => {
    const theme = normalizeTheme({
      experience: { title: '   ', text: 'x'.repeat(900), images: [] },
    })
    expect(theme.experience.title).toBe(DEFAULT_STORE_THEME.experience.title)
    expect(theme.experience.text).toHaveLength(600)
  })
})

describe('theme photo sections: storeThemeSchema', () => {
  it('accepts a theme with photos', () => {
    const parsed = storeThemeSchema.safeParse({
      ...DEFAULT_STORE_THEME,
      experience: {
        title: 'El salón',
        text: 'Luz cálida.',
        images: [photo(1)],
      },
      gallery: { title: 'Galería', images: [photo(1), photo(2)] },
    })
    expect(parsed.success, parsed.error?.message).toBe(true)
  })

  it('accepts a stored theme that predates the photo sections', () => {
    const { experience, gallery, ...legacy } = DEFAULT_STORE_THEME
    void experience
    void gallery
    const parsed = storeThemeSchema.safeParse(legacy)
    expect(parsed.success, parsed.error?.message).toBe(true)
    expect(parsed.data?.gallery.images).toEqual([])
  })

  it('rejects more photos than a band holds', () => {
    const parsed = storeThemeSchema.safeParse({
      ...DEFAULT_STORE_THEME,
      gallery: {
        title: 'Galería',
        images: Array.from({ length: THEME_GALLERY_MAX_IMAGES + 1 }, (_, i) =>
          photo(i),
        ),
      },
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects a photo whose URL is not a URL', () => {
    const parsed = storeThemeSchema.safeParse({
      ...DEFAULT_STORE_THEME,
      gallery: { title: 'Galería', images: [{ url: 'foto.jpg', alt: '' }] },
    })
    expect(parsed.success).toBe(false)
  })

  it('accepts the new sections and the signature layout', () => {
    const parsed = storeThemeSchema.safeParse({
      ...DEFAULT_STORE_THEME,
      sectionOrder: [...THEME_SECTIONS],
      featured: { ...DEFAULT_STORE_THEME.featured, layout: 'signature' },
    })
    expect(parsed.success, parsed.error?.message).toBe(true)
  })
})

describe('the Autor preset', () => {
  const autor = findPreset('autor')

  it('exists and lays out the full restaurant experience', () => {
    expect(autor).not.toBeNull()
    expect(autor?.theme.sectionOrder).toEqual([
      'hero',
      'story',
      'featured',
      'menu',
      'experience',
      'gallery',
      'reviews',
      'reservations',
      'info',
    ])
    expect(autor?.theme.featured.layout).toBe('signature')
    expect(autor?.theme.banner.layout).toBe('full')
  })

  it('carries no photos of its own', () => {
    for (const preset of THEME_PRESETS) {
      expect(preset.theme.experience.images).toEqual([])
      expect(preset.theme.gallery.images).toEqual([])
    }
  })

  it('keeps the merchant photos when applied', () => {
    const current = normalizeTheme({
      experience: { title: 'El salón', text: 'Hola', images: [photo(1)] },
      gallery: { title: 'Platos', images: [photo(2), photo(3)] },
    })
    const next = applyPreset(current, autor!)
    expect(next.experience).toEqual(current.experience)
    expect(next.gallery).toEqual(current.gallery)
    // A copy, not the same arrays: undo history must not share references.
    expect(next.gallery.images).not.toBe(current.gallery.images)
    expect(next.primary).toBe(autor!.theme.primary)
  })
})

describe('storefront sections with photos and bookings', () => {
  const order = [
    'hero',
    'story',
    'featured',
    'menu',
    'experience',
    'gallery',
    'reviews',
    'reservations',
    'info',
  ] as const

  it('drops the photo bands and the booking band when they have nothing to show', () => {
    expect(
      resolveSections(order, {
        experience: false,
        gallery: false,
        reservations: false,
      }),
    ).toEqual(['hero', 'story', 'featured', 'menu', 'reviews', 'info'])
  })

  it('keeps them, in the merchant order, when they do', () => {
    expect(
      resolveSections(order, {
        experience: true,
        gallery: true,
        reservations: true,
      }),
    ).toEqual([...order])
  })

  it('gives every section a distinct anchor', () => {
    const anchors = THEME_SECTIONS.map((section) => SECTION_ANCHORS[section])
    expect(new Set(anchors).size).toBe(anchors.length)
    expect(SECTION_ANCHORS.info).toBe('informacion')
    expect(SECTION_ANCHORS.menu).toBe('menu')
  })

  it('builds nav links in page order, without the hero and the social band', () => {
    expect(sectionLinks(['hero', 'menu', 'social', 'gallery', 'info'])).toEqual(
      [
        { section: 'menu', href: '#menu', label: 'Menú' },
        { section: 'gallery', href: '#galeria', label: 'Galería' },
        { section: 'info', href: '#informacion', label: 'Ubicación' },
      ],
    )
  })
})

describe('storefront contact links', () => {
  it('sends WhatsApp digits only, with an optional prefilled message', () => {
    expect(whatsappUrl('+57 300 123 4567')).toBe('https://wa.me/573001234567')
    expect(whatsappUrl('3001234567', 'Hola, una mesa')).toBe(
      'https://wa.me/3001234567?text=Hola%2C%20una%20mesa',
    )
  })

  it('keeps the leading plus of an international number in tel: links', () => {
    expect(telHref('+57 (300) 123-4567')).toBe('tel:+573001234567')
    expect(telHref('300 123 4567')).toBe('tel:3001234567')
  })

  it('prefers coordinates for directions and falls back to the address', () => {
    expect(directionsHref(4.7, -74.03, 'Calle 1')).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=4.7,-74.03',
    )
    expect(directionsHref(null, null, 'Cra 6 #119-24, Usaquén')).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=Cra%206%20%23119-24%2C%20Usaqu%C3%A9n',
    )
    expect(directionsHref(null, null, null)).toBeNull()
  })
})

describe('pickFeaturedReview', () => {
  const long =
    'Una noche espectacular, el servicio atento y la carne en su punto exacto.'

  it('promotes the best rated, most developed comment', () => {
    const reviews = [
      {
        id: 'a',
        rating: 4,
        comment: `${long} Volveremos pronto con la familia.`,
      },
      { id: 'b', rating: 5, comment: long },
      { id: 'c', rating: 5, comment: `${long} El postre, inolvidable.` },
    ]
    expect(pickFeaturedReview(reviews)?.id).toBe('c')
  })

  it('never promotes a short comment or one under four stars', () => {
    expect(
      pickFeaturedReview([
        { id: 'a', rating: 5, comment: 'Muy rico.' },
        { id: 'b', rating: 3, comment: long },
        { id: 'c', rating: 5, comment: null },
      ]),
    ).toBeNull()
  })
})

describe('store asset kinds', () => {
  it('links only the logo and the cover to a stores column', () => {
    expect(STORE_ASSET_KINDS).toEqual([
      'logo',
      'cover',
      'story',
      'experience',
      'gallery',
    ])
    expect(linkedAssetColumn('logo')).toBe('logo_url')
    expect(linkedAssetColumn('cover')).toBe('cover_url')
    expect(linkedAssetColumn('story')).toBeNull()
    expect(linkedAssetColumn('experience')).toBeNull()
    expect(linkedAssetColumn('gallery')).toBeNull()
  })
})
