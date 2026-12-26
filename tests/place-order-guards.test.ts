// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { placeOrder } from '@/app/(protected)/checkout/actions'
import { placeTableOrder } from '@/app/(public)/t/[slug]/mesa/[token]/actions'
import { scheduledTime } from '@/lib/orders/schedule'
import type { CheckoutInput } from '@/lib/validations/checkout'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}))
vi.mock('@/lib/http/secure-cookie', () => ({
  secureCookieFlag: async () => false,
}))
vi.mock('@/lib/env', () => ({
  APP_NAME: 'Cerquita',
  env: { NEXT_PUBLIC_SITE_URL: 'https://cerquita.test' },
}))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: async () => {} }))
vi.mock('@/lib/companies/server', () => ({
  fetchMyCorporateBudget: async () => null,
}))
vi.mock('@/lib/rate-limit/table-orders', () => ({
  checkTableOrderRateLimit: async () => ({ allowed: true }),
}))
vi.mock('@/lib/orders/discounts-server', () => ({
  resolveDiscounts: async () => ({
    ok: true,
    merchantDiscount: 0,
    platformDiscount: 0,
  }),
}))

// Both gateways hold every key: only the switch keeps them off.
let onlinePayments = false
vi.mock('@/lib/env.server', () => ({
  serverEnv: { WOMPI_PUBLIC_KEY: 'pub_test_x', WOMPI_INTEGRITY_SECRET: 's' },
  wompiConfigured: () => true,
  mercadopagoConfigured: () => true,
  corporateAccountsEnabled: () => false,
  onlinePaymentsEnabled: () => onlinePayments,
}))

const STORE_ID = '7f1c1d3e-8f5e-4c7a-9a39-5d5c2f6b1a10'
const PRODUCT_ID = '0b6f1a4e-2c3d-4e5f-8a9b-1c2d3e4f5a6b'
/** Open every day from 11:00 to 22:00. */
const HOURS = Object.fromEntries(
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [
    day,
    { open: '11:00', close: '22:00' },
  ]),
)
let store: Record<string, unknown>
let inserted: Record<string, unknown>[]

function from(table: string) {
  const row =
    table === 'stores'
      ? store
      : { id: 'order-1', short_code: 'K7Q2', payment_status: 'pending' }
  const list = [
    {
      id: PRODUCT_ID,
      name: 'Arepa',
      price: 10000,
      is_available: true,
      store_id: STORE_ID,
      product_options: [],
    },
  ]
  // Every order here is a first attempt: its id finds no earlier one.
  let earlierAttempt = false
  const chain = {
    select: () => chain,
    update: () => chain,
    eq: (key: string) => {
      earlierAttempt ||= table === 'orders' && key === 'customer_id'
      return chain
    },
    neq: () => chain,
    match: () => chain,
    in: () => chain,
    insert: (values: Record<string, unknown>) => {
      if (table === 'orders') inserted.push(values)
      return chain
    },
    maybeSingle: async () => ({
      data: earlierAttempt ? null : row,
      error: null,
    }),
    single: async () => ({ data: row, error: null }),
    then: (resolve: (answer: unknown) => void) =>
      resolve({ data: list, error: null }),
  }
  return chain
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from,
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from }) }))
vi.mock('@/lib/tables/server', () => ({
  fetchTableByToken: async () => ({
    store,
    table: { id: 't1', number: 4, token: 'tok' },
  }),
}))

const items = [{ productId: PRODUCT_ID, quantity: 1 }]
function order(overrides: Partial<CheckoutInput> = {}) {
  return placeOrder({
    orderId: crypto.randomUUID(),
    storeId: STORE_ID,
    type: 'pickup',
    paymentMethod: 'cash',
    items,
    ...overrides,
  })
}
function tableOrder(paymentMethod: 'cash' | 'wompi' = 'cash') {
  return placeTableOrder(
    { slug: 'arepa', token: 'tok' },
    { orderId: crypto.randomUUID(), guestName: 'Ana', paymentMethod, items },
  )
}
/** Thursday 24 December 2026 at that Bogotá time. */
const at = (time: string) => new Date(`2026-12-24T${time}:00.123-05:00`)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: at('12:00') })
  onlinePayments = false
  inserted = []
  store = {
    id: STORE_ID,
    slug: 'arepa',
    name: 'Arepa',
    is_open: true,
    schedule: HOURS,
  }
})
afterEach(() => vi.useRealTimers())

describe('orders outside the opening hours', () => {
  it('takes an immediate order while the store is open', async () => {
    expect(await order()).toMatchObject({ ok: true })
    expect(
      scheduledTime(inserted[0] as Parameters<typeof scheduledTime>[0]),
    ).toBeNull()
    expect(await tableOrder()).toMatchObject({ ok: true })
  })

  it('refuses an immediate order before opening and after closing', async () => {
    for (const time of ['10:59', '22:00']) {
      vi.setSystemTime(at(time))
      const refusal = {
        ok: false,
        error:
          'El restaurante está cerrado a esta hora. Hoy atiende de 11:00 a 22:00.',
      }
      expect(await order()).toMatchObject(refusal)
      expect(await tableOrder()).toMatchObject(refusal)
    }
    expect(inserted).toEqual([])
  })

  it('judges a scheduled order by the time it is for', async () => {
    vi.setSystemTime(at('08:00'))
    expect(
      await order({
        schedule: 'scheduled',
        scheduledAt: '2026-12-24T19:30:00-05:00',
      }),
    ).toMatchObject({ ok: true })
    expect(
      scheduledTime(inserted[0] as Parameters<typeof scheduledTime>[0]),
    ).toEqual(new Date('2026-12-25T00:30:00Z'))

    expect(
      await order({
        schedule: 'scheduled',
        scheduledAt: '2026-12-24T23:00:00-05:00',
      }),
    ).toMatchObject({ ok: false, field: 'scheduledAt' })
    expect(inserted).toHaveLength(1)
  })

  it('leaves a store without a schedule to its own switch', async () => {
    vi.setSystemTime(at('03:00'))
    store.schedule = {}
    expect(await order()).toMatchObject({ ok: true })
    expect(await tableOrder()).toMatchObject({ ok: true })
    store.is_open = false
    expect(await order()).toMatchObject({ ok: false })
    expect(await tableOrder()).toMatchObject({ ok: false })
  })
})

describe('online payment while it is switched off', () => {
  it('refuses every online method on the server and writes nothing', async () => {
    const refusal = {
      ok: false,
      error: 'Ese método de pago no está disponible.',
      field: 'paymentMethod',
    }
    expect(await order({ paymentMethod: 'wompi' })).toEqual(refusal)
    expect(await order({ paymentMethod: 'mercadopago' })).toEqual(refusal)
    expect(await tableOrder('wompi')).toEqual(refusal)
    expect(inserted).toEqual([])
  })

  it('accepts it again once the switch is on', async () => {
    onlinePayments = true
    expect(await order({ paymentMethod: 'wompi' })).toMatchObject({
      ok: true,
      redirectUrl: expect.stringContaining('wompi'),
    })
  })
})
