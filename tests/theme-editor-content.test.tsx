import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateMetadata } from '@/app/(public)/t/[slug]/page'
import ThemeEditor from '@/components/dashboard/theme/theme-editor'
import { normalizeTheme } from '@/lib/theme'
import { exportTheme } from '@/lib/theme/io'
import type { StoreTheme } from '@/types/app'

const STORE_ID = '11111111-1111-4111-8111-111111111111'
const BASE = 'https://proyecto.supabase.co'
const updateStoreTheme = vi.hoisted(() => vi.fn())
const row = vi.hoisted(() => ({ theme: {} as unknown }))

vi.mock('@/app/dashboard/settings/actions', () => ({ updateStoreTheme }))
vi.mock('@/app/dashboard/store/actions', () => ({ uploadStoreAsset: vi.fn() }))
vi.mock('@/components/dashboard/theme/preview-pane', () => ({
  PreviewPane: () => null,
}))
vi.mock('@/components/dashboard/theme/image-field', () => ({
  ImageField: (props: { kind: string; onChange: (url: string) => void }) => (
    <button onClick={() => props.onChange(`https://x.co/${props.kind}.jpg`)}>
      {props.kind}
    </button>
  ),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: vi.fn(),
}))
vi.mock('@/app/(public)/t/[slug]/storefront', () => ({
  Storefront: () => null,
  fetchStore: async () => ({
    name: 'Brasas',
    slug: 'brasas',
    description: 'Parrilla de barrio',
    theme: row.theme,
  }),
}))
vi.mock('@/lib/reservations/server', () => ({}))
vi.mock('@/lib/site-url', () => ({ storeUrl: (slug: string) => `/t/${slug}` }))

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
vi.stubGlobal('matchMedia', () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
}))

function openEditor(plan: 'normal' | 'vip', theme = normalizeTheme({})) {
  render(
    <ThemeEditor
      storeId={STORE_ID}
      storeSlug="brasas"
      storeName="Brasas"
      theme={theme}
      products={[]}
      suggestedPresetId={null}
      plan={plan}
    />,
  )
}
const group = (name: RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))
async function save(): Promise<StoreTheme> {
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(updateStoreTheme).toHaveBeenCalled())
  return updateStoreTheme.mock.calls[0][1]
}

beforeEach(() => {
  updateStoreTheme.mockReset().mockResolvedValue({ ok: true })
})
afterEach(cleanup)

describe('theme editor content', () => {
  it('lets the smallest plan rewrite a fixed title, and put it back', async () => {
    openEditor('normal')
    group(/^Textos/)
    const field = screen.getByLabelText('Menú: título')
    expect(field).toHaveAttribute('placeholder', 'Nuestro menú')
    fireEvent.change(field, { target: { value: 'Las brasas' } })
    fireEvent.change(screen.getByLabelText('Redes: título'), {
      target: { value: 'Ven' },
    })
    fireEvent.change(screen.getByLabelText('Redes: título'), {
      target: { value: '' },
    })
    expect((await save()).texts).toEqual({ menuTitle: 'Las brasas' })
  })

  it('switches the story band on together with the story', async () => {
    openEditor('vip')
    group(/^Secciones/)
    fireEvent.click(screen.getByRole('switch', { name: 'Contar tu historia' }))
    expect((await save()).sectionOrder).toContain('story')
  })

  it.each(['experience', 'gallery'])(
    'switches %s on with its first photo',
    async (kind) => {
      openEditor('vip')
      group(/^Secciones/)
      fireEvent.click(screen.getByRole('button', { name: kind }))
      expect((await save()).sectionOrder).toContain(kind)
    },
  )

  it('asks before leaving for Tienda with unsaved work', () => {
    vi.stubGlobal('confirm', () => false)
    openEditor('vip')
    const link = document.body.appendChild(document.createElement('a'))
    link.href = '/dashboard/store'
    group(/^Secciones/)
    fireEvent.click(screen.getByRole('button', { name: 'gallery' }))
    expect(fireEvent.click(link)).toBe(false)
    link.remove()
  })

  it.each([
    ['photos of another store', 'https://otra.example/logo.png'],
    ['no photos', null],
  ])('takes only the look of a theme with %s', async (_, foreignLogo) => {
    const logoUrl = 'https://x.co/logo.png'
    const other = normalizeTheme({
      primary: '#123456',
      logoUrl: foreignLogo,
      texts: { menuTitle: 'Ajeno' },
    })
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { readText: async () => exportTheme(other) },
    })
    openEditor('vip', normalizeTheme({ logoUrl, texts: { menuTitle: 'Mío' } }))
    group(/^Extras/)
    fireEvent.click(screen.getByRole('button', { name: /Pegar/ }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled(),
    )
    expect(await save()).toMatchObject({
      primary: '#123456',
      logoUrl,
      texts: { menuTitle: 'Mío' },
    })
    expect(updateStoreTheme.mock.calls[0][2]).toMatchObject({ logoUrl })
  })
})

describe('a design of this very store', () => {
  it('keeps the logo and cover when the pasted design has none', async () => {
    const own = `${BASE}/storage/v1/object/public/store-assets/${STORE_ID}/g.png`
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE)
    const images = [{ url: own, alt: '' }]
    const design = normalizeTheme({
      primary: '#123456',
      gallery: { title: 'Galería', images },
    })
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { readText: async () => exportTheme(design) },
    })
    const logoUrl = 'https://x.co/logo.png'
    const imageUrl = 'https://x.co/cover.png'
    openEditor('vip', normalizeTheme({ logoUrl, banner: { imageUrl } }))
    group(/^Extras/)
    fireEvent.click(screen.getByRole('button', { name: /Pegar/ }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled(),
    )
    expect(await save()).toMatchObject({
      primary: '#123456',
      gallery: { images },
      logoUrl,
      banner: { imageUrl },
    })
  })
})

describe('store page metadata', () => {
  const metadata = () =>
    generateMetadata({ params: Promise.resolve({ slug: 'brasas' }) })

  it('uses the name and description until the merchant writes its own', async () => {
    row.theme = {}
    expect(await metadata()).toMatchObject({
      title: 'Brasas',
      description: 'Parrilla de barrio',
    })
    row.theme = {
      texts: { seoTitle: 'Brasas al carbón', seoDescription: 'Ven' },
    }
    expect(await metadata()).toMatchObject({
      title: 'Brasas al carbón',
      description: 'Ven',
      openGraph: { title: 'Brasas al carbón', description: 'Ven' },
      twitter: { title: 'Brasas al carbón', description: 'Ven' },
    })
  })
})
