import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TableCheckoutForm } from '@/app/(public)/t/[slug]/mesa/[token]/checkout/table-checkout-form'
import { useCartStore } from '@/stores/cart.store'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}))
vi.mock('sonner', () => ({ toast }))
const placeTableOrder = vi.fn()
vi.mock('@/app/(public)/t/[slug]/mesa/[token]/actions', () => ({
  placeTableOrder: (_: unknown, input: unknown) => placeTableOrder(input),
}))

const addToCart = () =>
  useCartStore.getState().add(
    { storeId: 'store-1', storeSlug: 'arepa' },
    {
      productId: 'p1',
      name: 'Arepa',
      unitPrice: 10000,
      imageUrl: null,
      options: [],
      optionValueIds: [],
      notes: '',
    },
    1,
  )
const confirm = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar pedido' }))
  })
}
const sentId = (call: number) => placeTableOrder.mock.calls[call]?.[0].orderId

beforeEach(async () => {
  vi.clearAllMocks()
  useCartStore.getState().clear()
  addToCart()
  render(
    <TableCheckoutForm
      store={{
        id: 'store-1',
        slug: 'arepa',
        name: 'Arepa',
        closedReason: null,
        minOrder: 0,
        prepTimeMin: 20,
      }}
      table={{ number: 4, token: 'tok' }}
      paymentOptions={[
        { method: 'cash', label: 'En la mesa', description: '' },
      ]}
      defaultGuestName="Ana"
    />,
  )
  fireEvent.click(screen.getByRole('checkbox'))
  // The first answer never arrives, but the kitchen may have the order.
  placeTableOrder.mockRejectedValueOnce(new Error('offline'))
  await confirm()
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringMatching(/no se creará dos veces/),
  )
  placeTableOrder.mockResolvedValue({
    ok: true,
    orderId: 'order-1',
    repeated: true,
  })
})
afterEach(cleanup)

it('retries the same table order under the same id', async () => {
  await confirm()
  expect(sentId(0)).toEqual(expect.any(String))
  expect(sentId(1)).toBe(sentId(0))
  expect(push).toHaveBeenCalledWith('/t/arepa/mesa/tok/pedido/order-1')
  expect(useCartStore.getState().items).toEqual([])
  expect(screen.getByRole('status')).toHaveTextContent(/Enviando tu pedido/)
})

it('leads to the payment of the earlier order when it is unpaid', async () => {
  const paid = { ok: true, orderId: 'order-1', redirectUrl: '#pago' }
  placeTableOrder.mockResolvedValue({ ...paid, repeated: true })
  act(() => addToCart())
  await confirm()
  expect(screen.getByRole('status')).toHaveTextContent(/sin pagar/)
  expect(screen.getByRole('link', { name: 'Ir al pago' })).toBeVisible()
  expect(useCartStore.getState().items).toHaveLength(1)
})

it.each([
  [undefined, /Pedido enviado/],
  ['#pago', /Falta el pago/],
])(
  'says it is sent only once nothing is due: %s',
  async (redirectUrl, says) => {
    placeTableOrder.mockResolvedValue({
      ok: true,
      orderId: 'order-1',
      redirectUrl,
    })
    await confirm()
    expect(toast.success.mock.calls).toEqual([[expect.stringMatching(says)]])
  },
)

it('keeps the cart when a dish was added in between', async () => {
  act(() => addToCart())
  await confirm()
  expect(sentId(1)).toBe(sentId(0))
  expect(toast.info).toHaveBeenCalledWith(
    expect.stringMatching(/carrito sigue guardado/),
    expect.anything(),
  )
  expect(useCartStore.getState().items).toHaveLength(1)
  expect(useCartStore.getState().orderId).toBeUndefined()
})
