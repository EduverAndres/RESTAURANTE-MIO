import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CheckoutForm } from '@/app/(protected)/checkout/checkout-form'
import { useCheckout } from '@/app/(protected)/checkout/use-checkout'
import { useCartStore } from '@/stores/cart.store'
import type { Address } from '@/types/app'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: () => {} }),
}))
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}))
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
  lat: 11,
  lng: -74.8,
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
  return render(checkoutForm([ADDRESS], phone))
}
const checkoutForm = (addresses: Address[], phone = '3001234567') => (
  <CheckoutForm
    addresses={addresses}
    phone={phone}
    paymentOptions={[{ method: 'cash', label: 'Efectivo', description: '' }]}
    corporateOption={null}
  />
)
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
  toast.info.mockClear()
  useCartStore.getState().clear()
  addToCart()
})
afterEach(cleanup)

describe('how the order is received', () => {
  const total = () =>
    screen.getByText('Total').nextElementSibling?.textContent ?? ''

  it('starts on pickup, without a fee, when the store has no location', async () => {
    getCheckoutStore.mockResolvedValue({ ...STORE, lat: null, lng: null })
    renderCheckout('')
    const pickup = await screen.findByRole('radio', { name: /Recoger/ })
    expect(pickup).toBeChecked()
    expect(pickup).toHaveTextContent(/solo recibe pedidos para recoger/)
    expect(screen.queryByText(/domicilio/i)).toBeNull()
    expect(screen.queryByText('Dirección')).toBeNull()
    expect(screen.queryByLabelText('Celular')).toBeNull()
    expect(total()).toMatch(/10\.000/)

    await confirm()
    expect(placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'pickup', addressId: null, phone: '' }),
    )
  })

  it('never passes through a delivery while that store loads', async () => {
    getCheckoutStore.mockResolvedValue({ ...STORE, lat: null, lng: null })
    const seen: string[] = []
    const addresses = [ADDRESS]
    const { result } = renderHook(() => {
      const checkout = useCheckout({
        addresses,
        phone: '',
        paymentOptions: [],
        corporateOption: null,
      })
      if (checkout.ready)
        seen.push(`${checkout.type} ${checkout.totals.deliveryFee}`)
      return checkout
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(new Set(seen)).toEqual(new Set(['pickup 0']))
  })

  it('starts on delivery, with its fee, when the store has one', async () => {
    renderCheckout()
    expect(
      await screen.findByRole('radio', { name: /A domicilio/ }),
    ).toBeChecked()
    expect(screen.getByRole('radio', { name: /Recoger/ })).toHaveTextContent(
      'Sin costo de envío',
    )
    expect(total()).toMatch(/13\.000/)
  })
})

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

  it('lists the address a refresh brings', async () => {
    const { rerender } = renderCheckout()
    await screen.findByRole('radio', { name: /Casa/ })
    const office = { ...ADDRESS, id: 'address-2', label: 'Oficina' }
    rerender(checkoutForm([ADDRESS, office]))
    expect(screen.getByRole('radio', { name: /Oficina/ })).toBeVisible()
    expect(screen.getByRole('radio', { name: /Casa/ })).toBeChecked()
  })

  it('chooses the first address when a refresh brings it', async () => {
    const { rerender } = render(checkoutForm([], '3001234567'))
    await screen.findByRole('radio', { name: /A domicilio/ })
    rerender(checkoutForm([ADDRESS], '3001234567'))
    expect(screen.getByRole('radio', { name: /Casa/ })).toBeChecked()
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
    // Their phone and notes do not stay behind on a shared device.
    expect(localStorage.getItem('tienda-cart')).not.toContain('3001234567')
    expect(screen.getByRole('status')).toHaveTextContent(SENDING)
    expect(screen.getByRole('link', { name: 'Ver mi pedido' })).toHaveAttribute(
      'href',
      '/orders/order-1',
    )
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
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/Falta el pago/),
    )
    expect(screen.getByRole('status')).toHaveTextContent(SENDING)
    // The browser restores the page exactly as it was left.
    expect(screen.getByRole('link', { name: 'Ir al pago' })).toHaveAttribute(
      'href',
      '#pago',
    )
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
    const { orderId } = useCartStore.getState().claimOrderId('a')
    addToCart()
    expect(useCartStore.getState().claimOrderId('b').orderId).toBe(orderId)
    addToCart('store-2')
    expect(useCartStore.getState().orderId).toBeUndefined()
  })

  const REPEATED = { ok: true, orderId: 'order-1', repeated: true }
  const LOST = () => Promise.reject(new Error('offline'))
  /** They are shown that order, told so, and can still order the rest. */
  const expectKept = async (sent: string) => {
    await waitFor(() => expect(push).toHaveBeenCalledWith('/orders/order-1'))
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringMatching(/carrito sigue guardado/),
      expect.anything(),
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(useCartStore.getState().items).toHaveLength(1)
    // Nothing to tap twice while the order opens.
    expect(
      screen.queryByRole('button', { name: 'Confirmar pedido' }),
    ).toBeNull()
    expect(useCartStore.getState().claimOrderId('x').orderId).not.toBe(sent)
  }

  it.each([
    ['the cart', () => addToCart()],
    [
      'the way to receive it',
      () => fireEvent.click(screen.getByRole('radio', { name: /Recoger/ })),
    ],
    [
      'the phone',
      () =>
        fireEvent.change(screen.getByLabelText('Celular'), {
          target: { value: '3009999999' },
        }),
    ],
  ])(
    'keeps the cart when %s changed after a lost answer',
    async (_, change) => {
      placeOrder.mockImplementationOnce(LOST).mockResolvedValue(REPEATED)
      renderCheckout()
      await confirm()
      act(() => void change())
      await confirm()
      expect(sentId(1)).toBe(sentId(0))
      await expectKept(sentId(0))
    },
  )

  it('stays careful when the change was lost too: either one may be the order', async () => {
    placeOrder
      .mockImplementationOnce(LOST)
      .mockImplementationOnce(LOST)
      .mockResolvedValue(REPEATED)
    renderCheckout()
    await confirm()
    act(() => addToCart())
    await confirm()
    await confirm()
    await expectKept(sentId(0))
  })

  it('places a changed cart normally when the first one never arrived', async () => {
    placeOrder.mockImplementationOnce(LOST)
    renderCheckout()
    await confirm()
    act(() => addToCart())
    await confirm()
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/enviado/))
    expect(useCartStore.getState().items).toEqual([])
  })

  it('leads to the payment of the earlier order when it is unpaid', async () => {
    placeOrder
      .mockImplementationOnce(LOST)
      .mockResolvedValue({ ...REPEATED, redirectUrl: '#pago' })
    renderCheckout()
    await confirm()
    act(() => addToCart())
    await confirm()
    expect(screen.getByRole('status')).toHaveTextContent(/sin pagar.*distinto/)
    const link = screen.getByRole('link', { name: 'Ir al pago' })
    expect(link).toHaveAttribute('href', '#pago')
    expect(useCartStore.getState().items).toHaveLength(1)
  })

  it.each([
    [{ ok: false, error: 'Cerrado' }, 0],
    [{ ok: false, error: 'x', unconfirmed: true }, 1],
  ])('after %j an edited cart is kept %d times', async (refusal, kept) => {
    placeOrder.mockResolvedValueOnce(refusal).mockResolvedValue(REPEATED)
    renderCheckout()
    await confirm()
    act(() => addToCart())
    await confirm()
    expect(useCartStore.getState().items).toHaveLength(kept)
  })

  it('keeps the cart when the order it finds was already delivered', async () => {
    placeOrder.mockResolvedValue({ ...REPEATED, idSpent: true })
    renderCheckout()
    await confirm()
    await expectKept(sentId(0))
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
