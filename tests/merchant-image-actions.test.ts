import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeTheme } from '@/lib/theme'
import type { StoreTheme } from '@/types/app'

const STORE_ID = '11111111-1111-4111-8111-111111111111'
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222'
const BASE = 'https://proyecto.supabase.co'
const file = (name: string, id = STORE_ID) =>
  `${BASE}/storage/v1/object/public/store-assets/${id}/${name}`

/** One fake `stores`/`products` table: reads give `row`, writes are recorded. */
const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  duringUpload: undefined as (() => void) | undefined,
  writes: [] as { values: Record<string, unknown>; filters: unknown[][] }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('@/lib/http/secure-cookie', () => ({ secureCookieFlag: vi.fn() }))
vi.mock('@/lib/notifications/send', () => ({ notify: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    storage: {
      from: () => ({
        upload: async () => {
          db.duringUpload?.()
          return { error: null }
        },
        getPublicUrl: () => ({ data: { publicUrl: `${file('nuevo.png')}` } }),
      }),
    },
    from: () => {
      const filters: unknown[][] = []
      const query = {
        select: () => query,
        eq: (...args: unknown[]) => {
          filters.push(args)
          return query
        },
        is: (column: string) => {
          if (db.row?.[column]) db.row = null
          return query
        },
        update: (values: Record<string, unknown>) => {
          db.writes.push({ values, filters })
          return query
        },
        maybeSingle: async () => ({ data: db.row, error: null }),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: db.row ? [db.row] : [], error: null }),
      }
      return query
    },
  }),
}))

const settings = await import('@/app/dashboard/settings/actions')
const opened = { logoUrl: file('logo-1.png'), coverUrl: file('cover-1.png') }
const updateStoreTheme = (id: string, theme: StoreTheme) =>
  settings.updateStoreTheme(id, theme, opened)
const { updateStore, uploadStoreAsset } =
  await import('@/app/dashboard/store/actions')
const { removeProductImage } = await import('@/app/dashboard/menu/actions')

const store = (theme: unknown = {}) => ({
  slug: 'brasas',
  theme,
  plan: 'vip',
  founder_until: null,
  logo_url: file('logo-1.png'),
  cover_url: file('cover-1.png'),
})

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE)
  db.writes = []
  db.duringUpload = undefined
  db.row = store()
})

describe('updateStoreTheme', () => {
  const shown = () =>
    normalizeTheme({
      logoUrl: file('logo-1.png'),
      banner: { imageUrl: file('cover-1.png') },
    })

  it('removes the logo everywhere when the merchant removes it', async () => {
    const result = await updateStoreTheme(STORE_ID, {
      ...shown(),
      logoUrl: null,
    })
    expect(result).toEqual({ ok: true })
    expect(db.writes[0].values).toMatchObject({ logo_url: null })
    expect(db.writes[0].values).not.toHaveProperty('cover_url')
  })

  it('copies a new cover to the listings and leaves the logo', async () => {
    const imageUrl = file('cover-2.png')
    const theme = { ...shown(), banner: { ...shown().banner, imageUrl } }
    expect(await updateStoreTheme(STORE_ID, theme)).toEqual({ ok: true })
    expect(db.writes[0].values).toMatchObject({ cover_url: imageUrl })
    expect(db.writes[0].values).not.toHaveProperty('logo_url')
  })

  it('leaves both columns alone when only the look changes', async () => {
    await updateStoreTheme(STORE_ID, { ...shown(), primary: '#123456' })
    expect(Object.keys(db.writes[0].values)).toEqual(['theme'])
  })

  it('keeps an image Tienda replaced while the editor was open', async () => {
    const newer = file('nueva.png')
    db.row = { ...store(), logo_url: newer, cover_url: newer }
    await updateStoreTheme(STORE_ID, { ...shown(), primary: '#123456' })
    expect(Object.keys(db.writes[0].values)).toEqual(['theme'])
    expect(db.writes[0].values.theme).toMatchObject({
      logoUrl: newer,
      banner: { imageUrl: newer },
    })
  })

  it('refuses a new image from outside the store folder', async () => {
    for (const url of [
      'https://evil.example/a.jpg',
      file('a.jpg', PRODUCT_ID),
    ]) {
      const result = await updateStoreTheme(STORE_ID, {
        ...shown(),
        gallery: { title: 'Galería', images: [{ url, alt: '' }] },
      })
      expect(result.ok).toBe(false)
    }
    expect(db.writes).toHaveLength(0)
  })

  it('keeps an outside image the store already had', async () => {
    const old = { url: 'https://images.unsplash.com/a.jpg', alt: '' }
    db.row = store({ gallery: { images: [old] } })
    const result = await updateStoreTheme(STORE_ID, {
      ...shown(),
      gallery: { title: 'Galería', images: [old] },
    })
    expect(result.ok).toBe(true)
  })
})

describe('custom CSS 3 bytes under the limit', () => {
  const rule = '[data-store-theme] .a { color: red }'
  const base = Array(100).fill(rule).join('\n') + '\n'
  const pad = 'a'.repeat(4093 - base.length - rule.length)
  const customCss = base + rule.replace('.a', `.a${pad}`)

  it('survives saves that do not touch it, and refuses one more rule', async () => {
    db.row = store({ customCss })
    const theme = normalizeTheme({ customCss })
    expect(theme.customCss).toBe(customCss)
    for (const change of [
      {},
      { primary: '#123456' },
      { texts: { menuTitle: 'Carta' } },
    ]) {
      const next = { ...theme, ...change }
      expect(await updateStoreTheme(STORE_ID, next)).toEqual({ ok: true })
      expect(db.writes.pop()?.values.theme).toMatchObject({ customCss })
    }
    const more = {
      ...theme,
      customCss: `.b{top:0}${base}` + '.c{top:0}'.repeat(40),
    }
    expect((await updateStoreTheme(STORE_ID, more)).ok).toBe(false)
    expect(db.writes).toHaveLength(0)
  })
})

describe('updateStore without an address', () => {
  const details = {
    name: 'Brasas',
    slug: 'brasas',
    category: 'Parrilla',
    description: '',
    address: '',
    lat: Number.NaN,
    lng: Number.NaN,
    delivery_radius_km: 5,
    delivery_fee: 0,
    min_order: 0,
    prep_time_min: 20,
    schedule: {},
  }

  it('renames, and never activates the store', async () => {
    // Half a pin is stored as none.
    const sneaky = { ...details, lat: 10.9, status: 'active', plan: 'vip' }
    expect(await updateStore(STORE_ID, sneaky)).toEqual({ ok: true })
    expect(db.writes[0].values).toMatchObject({ name: 'Brasas', lat: null })
    expect(db.writes[0].values).not.toHaveProperty('status')
    expect(db.writes[0].values).not.toHaveProperty('plan')
  })

  it('cannot clear a location that is already set', async () => {
    for (const set of [{ address: 'Calle 1 # 2-3' }, { lat: 10.9 }]) {
      for (const half of [{}, { lat: 10.9 }, { lng: -74.8 }]) {
        db.row = { ...store(), ...set }
        const result = await updateStore(STORE_ID, { ...details, ...half })
        expect(result.ok).toBe(false)
      }
    }
  })
})

describe('uploadStoreAsset', () => {
  const upload = (extra: Record<string, string> = {}) => {
    const form = new FormData()
    form.set('storeId', STORE_ID)
    form.set('kind', 'logo')
    form.set('file', new File(['x'], 'a.png', { type: 'image/png' }))
    for (const [key, value] of Object.entries(extra)) form.set(key, value)
    return uploadStoreAsset(form)
  }

  it('replaces the logo the page shows, not only the one it hides', async () => {
    db.row = store({ logoUrl: file('viejo.png'), primary: '#123456' })
    expect((await upload()).ok).toBe(true)
    expect(db.writes[0].values).toEqual({
      logo_url: file('nuevo.png'),
      theme: { logoUrl: file('nuevo.png'), primary: '#123456' },
    })
  })

  it('keeps a design saved while the file was uploading', async () => {
    db.row = store({ logoUrl: file('viejo.png'), primary: '#123456' })
    db.duringUpload = () => {
      db.row = store({ logoUrl: file('viejo.png'), primary: '#abcdef' })
    }
    expect((await upload()).ok).toBe(true)
    expect(db.writes[0].values.theme).toMatchObject({ primary: '#abcdef' })
  })

  it('publishes nothing while the editor holds a draft', async () => {
    expect((await upload({ draft: 'true' })).ok).toBe(true)
    expect(db.writes).toHaveLength(0)
  })
})

describe('removeProductImage', () => {
  it('clears the photo of that product in that store only', async () => {
    expect(await removeProductImage(STORE_ID, PRODUCT_ID)).toEqual({ ok: true })
    expect(db.writes[0].values).toEqual({ image_url: null })
    expect(db.writes[0].filters).toEqual([
      ['id', PRODUCT_ID],
      ['store_id', STORE_ID],
    ])
  })

  it('refuses a bad id and a store that is not theirs', async () => {
    expect((await removeProductImage(STORE_ID, 'x')).ok).toBe(false)
    db.row = null
    expect((await removeProductImage(STORE_ID, PRODUCT_ID)).ok).toBe(false)
    expect(db.writes).toHaveLength(0)
  })
})
