import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MenuManager } from '@/components/dashboard/menu/menu-manager'
import type { MenuCategoryWithProducts, ProductWithOptions } from '@/types/app'

// Radix sheets render slowly on a loaded machine.
configure({ asyncUtilTimeout: 10_000 })

const actions = vi.hoisted(() => ({
  createProduct: vi.fn(),
  uploadProductImage: vi.fn(),
  removeProductImage: vi.fn(),
  updateProduct: vi.fn(),
  saveProductOptions: vi.fn(),
}))
const shrinkToLimit = vi.hoisted(() => vi.fn())
vi.mock('@/components/dashboard/theme/image-canvas', () => ({ shrinkToLimit }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))

vi.mock('@/app/dashboard/menu/actions', () => ({
  ...actions,
  createCategory: vi.fn(),
  deleteCategory: vi.fn(),
  deleteProduct: vi.fn(),
  renameCategory: vi.fn(),
  reorderCategories: vi.fn(),
  reorderProducts: vi.fn(),
  setCategoryVisibility: vi.fn(),
  setProductAvailability: vi.fn(),
}))
vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

// jsdom ships no ResizeObserver, which the switches measure themselves with.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const CATEGORY_ID = '33333333-3333-4333-8333-333333333333'

const PRODUCT = {
  id: 'p1',
  category_id: CATEGORY_ID,
  name: 'Arepa',
  description: null,
  price: 9000,
  image_url: '/arepa.jpg',
  is_available: true,
  tags: [],
  product_options: [],
} as unknown as ProductWithOptions

const CATEGORY = {
  id: CATEGORY_ID,
  name: 'Arepas',
  is_visible: true,
  position: 0,
  products: [PRODUCT],
} as unknown as MenuCategoryWithProducts

const photo = () => new File(['x'], 'arepa.jpg', { type: 'image/jpeg' })
const pick = async (file: File) => {
  fireEvent.change(document.getElementById('product-image')!, {
    target: { files: [file] },
  })
  await waitFor(() => {})
}

function openNew() {
  render(
    <MenuManager storeId="s1" categories={[CATEGORY]} uncategorized={[]} />,
  )
  fillNew()
}
function fillNew() {
  fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }))
  fireEvent.change(screen.getByLabelText('Nombre'), {
    target: { value: 'Arepa de huevo' },
  })
  fireEvent.change(screen.getByLabelText('Precio (COP)'), {
    target: { value: '8000' },
  })
}
const create = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }))

beforeEach(() => {
  vi.clearAllMocks()
  shrinkToLimit.mockImplementation(async (file: File) => file)
  URL.createObjectURL = vi.fn(() => 'blob:foto')
  URL.revokeObjectURL = vi.fn()
  actions.createProduct.mockResolvedValue({
    ok: true,
    id: 'p2',
    product: { ...PRODUCT, id: 'p2', image_url: null },
  })
  actions.uploadProductImage.mockResolvedValue({ ok: true, url: '/nueva.jpg' })
  actions.removeProductImage.mockResolvedValue({ ok: true })
  // A real save takes a moment, and the sheet renders in between.
  actions.saveProductOptions.mockImplementation(
    () => new Promise((done) => setTimeout(() => done({ ok: true }), 50)),
  )
})
afterEach(cleanup)

describe('photo of a new product', () => {
  it('previews the photo and uploads it with the product it creates', async () => {
    openNew()
    await pick(photo())
    await waitFor(() =>
      expect(document.querySelector('img[src="blob:foto"]')).not.toBeNull(),
    )
    expect(actions.uploadProductImage).not.toHaveBeenCalled()

    create()
    await waitFor(() =>
      expect(actions.uploadProductImage).toHaveBeenCalledTimes(1),
    )
    const form = actions.uploadProductImage.mock.calls[0][0] as FormData
    expect(form.get('productId')).toBe('p2')
    expect((form.get('file') as File).name).toBe('arepa.jpg')
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Producto creado.'),
    )
  })

  it('uploads nothing after the merchant takes the photo off', async () => {
    openNew()
    await pick(photo())
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar foto' }))
    create()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(actions.uploadProductImage).not.toHaveBeenCalled()
  })

  it('keeps the product and says so when only the photo fails', async () => {
    actions.uploadProductImage.mockRejectedValue(new Error('offline'))
    openNew()
    // Another category moves the list behind the sheet; the form must survive.
    fireEvent.change(document.querySelector('select')!, {
      target: { value: 'none' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Grupo' }))
    for (const label of ['Nombre del grupo', 'Nombre de la opción'])
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: 'Queso' },
      })
    await pick(photo())
    create()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('El producto quedó creado'),
      ),
    )
    expect(toast.success).not.toHaveBeenCalled()
    // Still open, now editing the row that exists: a retry cannot duplicate it.
    expect(
      await screen.findByRole('button', { name: 'Guardar cambios' }),
    ).toBeVisible()
    // With its options: saving again without them would delete them.
    await waitFor(() =>
      expect(actions.saveProductOptions).toHaveBeenCalledTimes(1),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Guardar cambios' }),
      ).toBeEnabled(),
    )
    expect(screen.getByLabelText('Nombre del grupo')).toHaveValue('Queso')

    actions.uploadProductImage.mockResolvedValue({ ok: true, url: '/n.jpg' })
    fireEvent.click(screen.getByRole('button', { name: /^Reintentar/ }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    const retry = actions.uploadProductImage.mock.calls[1][0] as FormData
    expect(retry.get('productId')).toBe('p2')
    expect((retry.get('file') as File).name).toBe('arepa.jpg')
    expect(actions.createProduct).toHaveBeenCalledTimes(1)
  })

  it('cannot be created while its photo is still being prepared', async () => {
    let finish: (file: File) => void = () => {}
    shrinkToLimit.mockReturnValue(new Promise((done) => (finish = done)))
    openNew()
    await pick(photo())
    const wait = await screen.findByRole('button', { name: /^Preparando/ })
    expect(wait).toBeDisabled()
    // Closed before it was ready: the next new product starts without it.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await act(async () => finish(photo()))
    fillNew()
    create()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(actions.uploadProductImage).not.toHaveBeenCalled()
  })

  it('refuses a file that is not a photo', async () => {
    openNew()
    await pick(new File(['x'], 'menu.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Quitar foto' })).toBeNull()
  })
})

describe('photo of an existing product', () => {
  it('stays when the merchant changes their mind', async () => {
    vi.stubGlobal('confirm', () => false)
    render(
      <MenuManager storeId="s1" categories={[CATEGORY]} uncategorized={[]} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Editar Arepa' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar foto' }))
    expect(actions.removeProductImage).not.toHaveBeenCalled()
  })

  it('can be removed', async () => {
    vi.stubGlobal('confirm', () => true)
    render(
      <MenuManager storeId="s1" categories={[CATEGORY]} uncategorized={[]} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Editar Arepa' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar foto' }))
    await waitFor(() =>
      expect(actions.removeProductImage).toHaveBeenCalledWith('s1', 'p1'),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Quitar foto' })).toBeNull(),
    )
  })
})
