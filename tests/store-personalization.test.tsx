import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canvasToFile,
  cropToCanvas,
  shrinkToLimit,
} from '@/components/dashboard/theme/image-canvas'
import { InfoSection } from '@/components/store/sections/info-section'
import { SocialSection } from '@/components/store/sections/social-section'
import { StoreAnnouncement } from '@/components/store/store-announcement'
import type { StorefrontContext } from '@/components/store/storefront-context'
import { normalizeTheme } from '@/lib/theme'
import {
  isOwnStoreImage,
  overrideThemeImage,
  themeImages,
  withStoreImages,
} from '@/lib/theme/images'
import { checkThemeForPlan } from '@/lib/theme/plan-gate'
import {
  decodePreviewTheme,
  encodePreviewTheme,
  structureSignature,
} from '@/lib/theme/preview-message'
import { applyPreset, THEME_PRESETS } from '@/lib/theme/presets'
import { MAX_IMAGE_BYTES, validateImageFile } from '@/lib/uploads/image'
import { storeSettingsSchema } from '@/lib/validations/store'
import { storeThemeSchema, withSection } from '@/lib/validations/theme'
import { DEFAULT_STORE_THEME } from '@/types/app'

vi.mock('@/components/store/store-map', () => ({ StoreMap: () => null }))

afterEach(cleanup)

const STORE_ID = '11111111-1111-4111-8111-111111111111'
const BASE = 'https://proyecto.supabase.co'
const own = (name: string, id = STORE_ID) =>
  `${BASE}/storage/v1/object/public/store-assets/${id}/${name}`

describe('theme texts', () => {
  it('adds nothing to a theme saved before they existed', () => {
    expect(normalizeTheme({ primary: '#c2410c' })).not.toHaveProperty('texts')
    expect(normalizeTheme({ texts: { menuTitle: '   ' } })).not.toHaveProperty(
      'texts',
    )
  })

  it('keeps known texts, on one line and capped, and drops the rest', () => {
    const { texts } = normalizeTheme({
      texts: {
        menuTitle: ' Las\n brasas ',
        infoTitle: 'x'.repeat(99),
        evil: 1,
      },
    })
    expect(texts).toEqual({
      menuTitle: 'Las brasas',
      infoTitle: 'x'.repeat(60),
    })
  })

  it('refuses a text over its limit and an unknown one on the server', () => {
    const parse = (texts: object) =>
      storeThemeSchema.safeParse({ ...DEFAULT_STORE_THEME, texts }).success
    expect(parse({ menuTitle: 'x'.repeat(60) })).toBe(true)
    expect(parse({ menuTitle: 'x'.repeat(61) })).toBe(false)
    expect(parse({ evil: 'x' })).toBe(false)
  })

  it('survives a preset and is content on every plan', () => {
    const current = normalizeTheme({ texts: { menuTitle: 'Las brasas' } })
    expect(applyPreset(current, THEME_PRESETS[0]).texts).toEqual(current.texts)
    const plain = normalizeTheme({})
    expect(checkThemeForPlan(current, plain, 'normal').ok).toBe(true)
  })

  it('replaces the fixed headings only when written', () => {
    const show = (texts?: object) => {
      cleanup()
      const theme = normalizeTheme({
        texts,
        social: { instagram: '@brasas' },
      })
      const context = {
        store: { name: 'Brasas', schedule: {}, lat: null, lng: null },
        hours: { label: 'Abierto' },
        theme,
      } as unknown as StorefrontContext
      render(
        <>
          <StoreAnnouncement theme={theme} />
          <InfoSection context={context} />
          <SocialSection context={context} />
        </>,
      )
    }
    show()
    expect(screen.getByRole('heading', { name: 'Visítanos' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Síguenos' })).toBeVisible()
    expect(screen.queryByText('Hoy 2x1')).toBeNull()

    // Markup is shown as the words it is, never run or linked.
    const evil = '<script>x()</script><a href="javascript:x()">y</a>'
    show({ announcement: evil, infoTitle: 'Ven', socialTitle: evil })
    expect(screen.getAllByText(evil)).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Ven' })).toBeVisible()
    expect(document.querySelector('script, a[href^="javascript"]')).toBeNull()
    // And a store without an address offers no map or directions.
    expect(
      document.querySelector('a[href*="maps"], .maplibregl-map'),
    ).toBeNull()
    expect(screen.queryByText('Visítanos')).toBeNull()
  })
})

describe('store images', () => {
  const columns = { logo_url: own('logo-1.png'), cover_url: own('cover-1.png') }

  it('shows the editor the logo and cover the page is really using', () => {
    const theme = normalizeTheme({ logoUrl: own('logo-2.png') })
    const shown = withStoreImages(theme, columns)
    expect(shown.logoUrl).toBe(own('logo-2.png'))
    expect(shown.banner.imageUrl).toBe(columns.cover_url)
  })

  it('moves the theme copy along when Tienda replaces the image', () => {
    const raw = { logoUrl: own('a.png'), banner: { imageUrl: null }, extra: 1 }
    expect(overrideThemeImage(raw, 'logo', own('b.png'))).toEqual({
      ...raw,
      logoUrl: own('b.png'),
    })
    // Nothing hides the column, so the theme is left alone.
    expect(overrideThemeImage(raw, 'cover', own('b.png'))).toBeNull()
    expect(overrideThemeImage(null, 'logo', own('b.png'))).toBeNull()
  })

  it('accepts only files from the store folder', () => {
    const ok = (url: string) => isOwnStoreImage(url, STORE_ID, BASE)
    expect(ok(own('gallery-1.jpg'))).toBe(true)
    expect(ok(own('a.jpg', '22222222-2222-4222-8222-222222222222'))).toBe(false)
    expect(ok(own('../otra/a.jpg'))).toBe(false)
    expect(ok(own('%2e%2e/otra/a.jpg'))).toBe(false)
    expect(ok('https://evil.example/a.jpg')).toBe(false)
    expect(ok('no es una url')).toBe(false)
    expect(isOwnStoreImage(own('a.jpg'), STORE_ID, undefined)).toBe(false)
  })

  it('lists every image a theme carries', () => {
    const theme = normalizeTheme({
      logoUrl: own('1'),
      banner: { imageUrl: own('2') },
      story: { imageUrl: own('3') },
      experience: { images: [{ url: own('4') }] },
      gallery: { images: [{ url: own('5') }] },
    })
    expect(themeImages(theme)).toEqual(
      ['1', '2', '3', '4', '5'].map((n) => own(n)),
    )
  })
})

describe('preview', () => {
  it('refreshes for the photo bands and the texts', () => {
    const before = structureSignature(DEFAULT_STORE_THEME)
    for (const patch of [
      { gallery: { title: 'Fotos', images: [] } },
      { experience: { title: 'Local', text: '', images: [] } },
      { texts: { menuTitle: 'Carta' } },
    ])
      expect(structureSignature({ ...DEFAULT_STORE_THEME, ...patch })).not.toBe(
        before,
      )
  })

  it('still fits the cookie with a full gallery', () => {
    const theme = normalizeTheme({
      gallery: {
        images: Array.from({ length: 12 }, (_, i) => ({
          url: own(`gallery-170000000000${i}.jpg`),
        })),
      },
    })
    const encoded = encodePreviewTheme(theme)
    expect(encoded).not.toBeNull()
    // Hex colours come back in lowercase, so compare through the same gate.
    expect(normalizeTheme(decodePreviewTheme(encoded))).toEqual(
      normalizeTheme(theme),
    )
  })
})

describe('what is saved is what shows', () => {
  it('switches a band on once, at the end', () => {
    expect(withSection(['hero', 'menu'], 'story')).toEqual([
      'hero',
      'menu',
      'story',
    ])
    expect(withSection(['story', 'menu'], 'story')).toEqual(['story', 'menu'])
  })

  it('refuses CSS that would outgrow the limit once scoped, instead of losing it', () => {
    const css = '.a{color:red}'.repeat(200)
    expect(css.length).toBeLessThan(4096)
    const result = storeThemeSchema.safeParse({
      ...DEFAULT_STORE_THEME,
      customCss: css,
    })
    expect(result.success).toBe(false)
  })
})

describe('store settings without a location yet', () => {
  const base = {
    name: 'Brasas',
    slug: 'brasas',
    category: 'Parrilla',
    description: '',
    delivery_radius_km: 5,
    delivery_fee: 0,
    min_order: 0,
    prep_time_min: 20,
    schedule: {},
  }
  const parse = (location: object) =>
    storeSettingsSchema.safeParse({ ...base, ...location })

  it('lets the name be saved, and keeps the location empty', () => {
    const result = parse({ address: '', lat: Number.NaN, lng: Number.NaN })
    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({ address: null, lat: null, lng: null })
  })

  it('never accepts half a location', () => {
    expect(parse({ address: '', lat: 10.9, lng: -74.8 }).success).toBe(false)
    expect(
      parse({ address: 'Calle 1 # 2-3', lat: null, lng: null }).success,
    ).toBe(false)
    expect(parse({ address: 'Calle 1 # 2-3', lat: 95, lng: 0 }).success).toBe(
      false,
    )
  })
})

describe('photos before they are uploaded', () => {
  it('crops at the resolution of the photo, not of the crop box', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const crop = (naturalWidth: number) =>
      cropToCanvas({ naturalWidth } as HTMLImageElement, {
        offsetX: 0,
        offsetY: 0,
        drawWidth: 320,
        drawHeight: 180,
        boxWidth: 320,
        boxHeight: 180,
      })
    expect(crop(4000).width).toBe(1600)
    expect(crop(4000).height).toBe(900)
    expect(crop(800).width).toBe(800)
  })

  it('caps the height of a portrait photo too', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const { width, height } = cropToCanvas(
      { naturalWidth: 3000 } as HTMLImageElement,
      {
        ...{ offsetX: 0, offsetY: 0, drawWidth: 3000, drawHeight: 6000 },
        ...{ boxWidth: 3000, boxHeight: 6000 },
      },
    )
    expect([width, height]).toEqual([1000, 2000])
  })

  it.each([
    // [size as PNG, size as WebP, what WebP comes out as, the result]
    [1, 1, 'image/webp', 'image/png'],
    [MAX_IMAGE_BYTES + 1, 1, 'image/webp', 'image/webp'],
    // Safari cannot write WebP and answers with a PNG.
    [MAX_IMAGE_BYTES + 1, MAX_IMAGE_BYTES + 1, 'image/png', 'image/jpeg'],
  ])(
    'keeps the transparency of a PNG while it fits: %#',
    async (png, webp, webpType, expected) => {
      const fillRect = vi.fn()
      const canvas = {
        getContext: () => ({ fillRect }),
        toBlob: (done: BlobCallback, type: string) => {
          const size = { 'image/png': png, 'image/webp': webp }[type] ?? 1
          done(
            new Blob([new Uint8Array(size)], {
              type: type === 'image/webp' ? webpType : type,
            }),
          )
        },
      } as unknown as HTMLCanvasElement
      const file = await canvasToFile(canvas, 'logo.png', 'image/png')
      expect(file.type).toBe(expected)
      expect(fillRect).toHaveBeenCalledTimes(expected === 'image/jpeg' ? 1 : 0)
    },
  )

  it('puts white behind a transparent image only when it becomes a JPEG', async () => {
    const context = { fillRect: vi.fn() } as Partial<CanvasRenderingContext2D>
    const canvas = {
      width: 8,
      height: 4,
      getContext: () => context,
      toBlob: (done: BlobCallback) => done(new Blob(['x'])),
    } as unknown as HTMLCanvasElement
    await canvasToFile(canvas, 'a.png', 'image/png')
    expect(context.fillRect).not.toHaveBeenCalled()
    await canvasToFile(canvas, 'a.jpg', 'image/webp')
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 8, 4)
    expect(context).toMatchObject({
      fillStyle: '#ffffff',
      globalCompositeOperation: 'destination-over',
    })
  })

  it('leaves a photo that already fits untouched', async () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
    expect(await shrinkToLimit(file)).toBe(file)
    const pdf = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'a.pdf', {
      type: 'application/pdf',
    })
    expect(await shrinkToLimit(pdf)).toBe(pdf)
  })

  describe('from a phone', () => {
    const decode = (event: 'onload' | 'onerror') => {
      vi.stubGlobal(
        'Image',
        class {
          naturalWidth = 4000
          naturalHeight = 3000
          onload = () => {}
          onerror = () => {}
          set src(_: string) {
            queueMicrotask(() => this[event]())
          }
        },
      )
      URL.createObjectURL = () => 'blob:x'
      URL.revokeObjectURL = () => {}
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        (done, type) => done(new Blob(['x'], { type })),
      )
    }
    const heavy = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'a.jpg', {
      type: 'image/jpeg',
    })
    const heic = new File(['x'], 'IMG_1.HEIC', { type: '' })

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it.each([heavy, heic])(
      'comes out as a JPEG that fits: %#',
      async (file) => {
        decode('onload')
        const small = await shrinkToLimit(file)
        expect(small.type).toBe('image/jpeg')
        expect(validateImageFile(small)).toEqual({ ok: true })
      },
    )

    it('is refused when the browser cannot open it', async () => {
      decode('onerror')
      await expect(shrinkToLimit(heic)).rejects.toThrow()
    })
  })
})
