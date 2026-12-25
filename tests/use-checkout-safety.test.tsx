import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CheckoutForm } from '@/app/(protected)/checkout/checkout-form'
import { useCartStore } from '@/stores/cart.store'
import type { Address } from '@/types/app'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: () => {} }),
}))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/address/address-form', () => ({
  AddressFormDialog: () => null,
}))
const getCheckoutStore = vi.fn()
const placeOrder = vi.fn()
vi.mock('@/app/(protected)/checkout/actions', () => ({
  getCheckoutStore: () => getCheckoutStore(),
  getCheckoutPerks: async () => {
    throw new Error('offline')
  },
  checkCoupon: async () => {
    throw new Error('offline')
  },
  placeOrder: (input: unknown) => placeOrder(input),
}))

const STORE = {
  id: 'store-1',
  slug: 'arepa',
  name: 'Arepa',
  isOpen: true,
  schedule: {},
  minOrder: 0,
  deliveryFee: 3000,
  deliveryRadiusKm: 5,
  prepTimeMin: 20,
  lat: null,
  lng: null,
}
const ADDRESS = {
  id: 'address-1',
  label: 'Casa',
  line1: 'Cra 50 # 80-10',
  is_default: true,
} as Address
const ITEM = {
  productId: 'p1',
  name: 'Arepa',
  unitPrice: 10000,
  imageUrl: null,
  options: [],
  optionValueIds: [],
  notes: '',
}
const addToCart = (storeId = 'store-1') =>
  useCartStore.getState().add({ storeId, storeSlug: 'arepa' }, ITEM, 1)

function renderCheckout(phone = '3001234567') {
  render(
    <CheckoutForm
      addresses={[ADDRESS]}
      phone={phone}
      paymentOptions={[{ method: 'cash', label: 'Efectivo', description: '' }]}
      corporateOption={null}
    />,
  )
}
const confirm = async () => {
  const button = await screen.findByRole('button', { name: 'Confirmar pedido' })
  await act(async () => {
    fireEvent.click(button)
  })
}
const sentId = (call: number) => placeOrder.mock.calls[call]?.[0].orderId

beforeEach(() => {
  window.scrollTo = () => {}
  getCheckoutStore.mockReset().mockResolvedValue(STORE)
  placeOrder.mockReset().mockResolvedValue({ ok: true, orderId: 'order-1' })
  push.mockClear()
  toast.error.mockClear()
  toast.success.mockClear()
  useCartStore.getState().clear()
  addToCart()
})
afterEach(cleanup)

describe('a checkout that cannot read the restaurant', () => {
  it('says so, never calls the cart empty, and recovers on retry', async () => {
    getCheckoutStore.mockRejectedValueOnce(new Error('offline'))
    renderCheckout()
    expect(await screen.findByText(/No pudimos cargar/)).toBeVisible()
    expect(screen.queryByText(/carrito está vacío/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(
      await screen.findByRole('button', { name: 'Confirmar pedido' }),
    ).toBeEnabled()
  })

  it('tells a closed-down restaurant from an empty cart', async () => {
    getCheckoutStore.mockResolvedValue(null)
    renderCheckout()
    expect(await screen.findByText(/ya no está disponible/)).toBeVisible()
    cleanup()

    useCartStore.getState().clear()
    renderCheckout()
    expect(await screen.findByText(/carrito está vacío/)).toBeVisible()
  })

  it('survives a coupon check that never answered', async () => {
    renderCheckout()
    fireEvent.change(await screen.findByLabelText(/cupón/i), {
      target: { value: 'HOLA' },
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Aplicar/ }))
    })
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('No pudimos revisar el cupón'),
    )
    expect(
      screen.getByRole('button', { name: 'Confirmar pedido' }),
    ).toBeEnabled()
  })
})

describe('the phone in the form', () => {
  it('sends the saved one', async () => {
    renderCheckout('+573001234567')
    expect(await screen.findByLabelText('Celular')).toHaveValue('+573001234567')
    await confirm()
    expect(placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'delivery', phone: '+573001234567' }),
    )
  })

  it('is asked for before a delivery is sent, never for a pickup', async () => {
    renderCheckout('')
    await confirm()
    expect(placeOrder).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/celular colombiano/),
    )
    expect(screen.getByLabelText('Celular')).toBeInvalid()

    fireEvent.click(screen.getByRole('radio', { name: /Recoger/ }))
    expect(screen.queryByLabelText('Celular')).toBeNull()
    await confirm()
    expect(placeOrder).toHaveBeenCalledTimes(1)
  })
})

describe('after a successful order', () => {
  const SENDING = /Enviando tu pedido/

  it('keeps saying it is being sent, never that the cart is empty', async () => {
    const seen: string[] = []
    const observer = new MutationObserver(() =>
      seen.push(document.body.textContent),
    )
    observer.observe(document.body, { childList: true, subtree: true })
    renderCheckout()
    await confirm()
    await waitFor(() => expect(push).toHaveBeenCalledWith('/orders/order-1'))
    observer.disconnect()

    expect(useCartStore.getState().items).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent(SENDING)
    expect(seen.filter((text) => /vacío/.test(text))).toEqual([])
  })

  it('does not stay there when they come back from the payment page', async () => {
    placeOrder.mockResolvedValue({
      ok: true,
      orderId: 'order-1',
      redirectUrl: '#pago',
    })
    renderCheckout()
    await confirm()
    expect(screen.getByRole('status')).toHaveTextContent(SENDING)
    // The browser restores the page exactly as it was left.
    act(() => void window.dispatchEvent(new Event('pageshow')))
    expect(screen.queryByText(SENDING)).toBeNull()
  })
})

describe('the id of an order', () => {
  it('survives a lost answer, a reload and an edited cart', async () => {
    placeOrder.mockRejectedValueOnce(new Error('offline'))
    renderCheckout()
    await confirm()
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/no se creará dos veces/),
    )
    expect(useCartStore.getState().items).toHaveLength(1)

    cleanup()
    useCartStore.setState({ orderId: undefined })
    // What was written before the tap is what a reload reads back.
    localStorage.setItem(
      'tienda-cart',
      JSON.stringify({
        state: { ...useCartStore.getState(), orderId: sentId(0) },
        version: 0,
      }),
    )
    await act(async () => useCartStore.persist.rehydrate())
    addToCart()
    renderCheckout()
    await confirm()
    expect(sentId(0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/)
    expect(sentId(1)).toBe(sentId(0))
  })

  it('is on disk before the order is sent', async () => {
    let stored: string | null = null
    placeOrder.mockImplementation(async () => {
      stored = localStorage.getItem('tienda-cart')
      return { ok: true, orderId: 'order-1' }
    })
    renderCheckout()
    await confirm()
    expect(stored).toContain(sentId(0))
  })

  it('changes with a new cart, another store, or a spent id', async () => {
    placeOrder.mockResolvedValueOnce({ ok: false, error: 'x', idSpent: true })
    renderCheckout()
    await confirm()
    await confirm()
    expect(sentId(1)).not.toBe(sentId(0))

    // That one went through, so the cart is empty: start another.
    await waitFor(() => expect(push).toHaveBeenCalledWith('/orders/order-1'))
    expect(useCartStore.getState().orderId).toBeUndefined()

    addToCart()
    const id = useCartStore.getState().claimOrderId()
    addToCart()
    expect(useCartStore.getState().claimOrderId()).toBe(id)
    addToCart('store-2')
    expect(useCartStore.getState().orderId).toBeUndefined()
  })

  it('says the order was already registered instead of celebrating a new one', async () => {
    placeOrder.mockResolvedValue({
      ok: true,
      orderId: 'order-1',
      repeated: true,
    })
    renderCheckout()
    await confirm()
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/ya estaba registrado/),
    )
  })
})
