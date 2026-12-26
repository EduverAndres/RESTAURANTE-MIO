import { cleanup, renderHook, waitFor, act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCheckout } from '@/app/(protected)/checkout/use-checkout'
import { useCartStore } from '@/stores/cart.store'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
const placeOrder = vi.fn()
let schedule: unknown
vi.mock('@/app/(protected)/checkout/actions', () => ({
  getCheckoutStore: async () => ({
    id: 'store-1',
    name: 'Arepa',
    isOpen: true,
    schedule,
    minOrder: 0,
    deliveryFee: 0,
    deliveryRadiusKm: 5,
    prepTimeMin: 20,
    lat: null,
    lng: null,
  }),
  getCheckoutPerks: async () => ({ loyalty: null, credits: [] }),
  checkCoupon: async () => ({ ok: false }),
  placeOrder: (...args: unknown[]) => placeOrder(...args),
}))

const cash = { method: 'cash' as const, label: 'Efectivo', description: '' }

beforeEach(() => {
  // Thursday, 08:00 in Bogotá.
  vi.useFakeTimers({
    toFake: ['Date'],
    now: new Date('2026-12-24T13:00:00.000Z'),
  })
  useCartStore.setState({ storeId: 'store-1' })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const addresses: never[] = []
async function checkout() {
  const { result } = renderHook(() =>
    useCheckout({
      addresses,
      phone: '',
      paymentOptions: [cash],
      corporateOption: null,
    }),
  )
  await waitFor(() => expect(result.current.ready).toBe(true))
  act(() => result.current.setType('pickup'))
  return result
}

it('does not offer an order the server would refuse for the hour', async () => {
  schedule = { thu: { open: '11:00', close: '22:00' } }
  const result = await checkout()
  // Closed right now: it starts on "Programar".
  expect(result.current.schedule).toBe('scheduled')

  act(() => result.current.setSchedule('asap'))
  expect(result.current.timeIssue).toMatch(/cerrado a esta hora/)
  act(() => result.current.submit())
  expect(placeOrder).not.toHaveBeenCalled()

  act(() => result.current.setSchedule('scheduled'))
  act(() => result.current.setScheduledAt(''))
  expect(result.current.timeIssue).toBe('Elige el día y la hora.')
})

it('has no opinion on a store without a schedule', async () => {
  schedule = {}
  const result = await checkout()
  expect(result.current.schedule).toBe('asap')
  expect(result.current.timeIssue).toBeNull()
})
