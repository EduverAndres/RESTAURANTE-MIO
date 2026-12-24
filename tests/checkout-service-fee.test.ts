// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The price the customer confirms is the price charged. The fee can change
// between the summary they read and the order the database stamps, so the
// action compares both; any difference stops before anybody is charged.

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: async () => {} }))

const STORE_ID = '20000000-0000-4000-8000-000000000001'
const PRODUCT_ID = '40000000-0000-4000-8000-000000000001'

/** The setting the action reads, and the one the insert trigger stamps. */
let setting: number
let stamped: number
let writes: string[]
let charged: number[]

vi.mock('@/lib/payments', () => ({
  getPaymentProvider: (method: string) => ({
    method,
    createPayment: async ({ amount }: { amount: number }) => {
      charged.push(amount)
      return { status: 'pending', reference: 'ref-1' }
    },
  }),
}))
vi.mock('@/lib/orders/build-order', async (original) => ({
  ...(await original<typeof import('@/lib/orders/build-order')>()),
  fetchCatalogue: async () => ({}),
  priceCartItems: () => ({
    ok: true,
    items: [
      {
        product_id: PRODUCT_ID,
        name: 'Hamburguesa',
        unit_price: 20000,
        quantity: 2,
        options: [],
        notes: '',
      },
    ],
  }),
  recordPaymentResult: async () => ({ failed: false }),
}))
vi.mock('@/lib/orders/discounts-server', () => ({
  resolveDiscounts: async () => ({
    ok: true,
    merchantDiscount: 0,
    platformDiscount: 0,
  }),
}))
vi.mock('@/lib/site-url', () => ({ absoluteUrl: (path: string) => path }))
vi.mock('@/lib/companies/server', () => ({}))

const STORE = {
  id: STORE_ID,
  slug: 'la-parrilla',
  name: 'La Parrilla',
  is_open: true,
  min_order: 0,
  delivery_fee: 5000,
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from(table: string) {
      const read = {
        select: () => read,
        eq: () => read,
        maybeSingle: async () => ({
          data:
            table === 'platform_settings'
              ? { service_fee: setting, courier_fee: 0 }
              : STORE,
          error: null,
        }),
      }
      return read
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: () => {
        writes.push(`insert ${table}`)
        const inserted = {
          data: { id: 'order-1', short_code: 'AB12', service_fee: stamped },
          error: null,
        }
        return {
          error: null,
          select: () => ({ single: async () => inserted }),
        }
      },
      delete: () => ({
        eq: async () => {
          writes.push(`delete ${table}`)
          return { error: null }
        },
      }),
    }),
  }),
}))

async function place(serviceFee: number | undefined) {
  const { placeOrder } = await import('@/app/(protected)/checkout/actions')
  return placeOrder({
    storeId: STORE_ID,
    type: 'pickup',
    paymentMethod: 'wompi',
    items: [{ productId: PRODUCT_ID, quantity: 2 }],
    serviceFee,
  })
}

describe('the service fee between the quote and the order', () => {
  beforeEach(() => {
    setting = 1500
    stamped = 1500
    writes = []
    charged = []
  })

  it('charges the gateway the total the customer confirmed', async () => {
    expect(await place(1500)).toMatchObject({ ok: true, orderId: 'order-1' })
    expect(charged).toEqual([41500])
  })

  it('creates nothing when the fee changed since the summary was shown', async () => {
    for (const quoted of [0, 1000, undefined]) {
      expect(await place(quoted)).toMatchObject({
        ok: false,
        field: 'serviceFee',
      })
    }
    expect(writes).toEqual([])
    expect(charged).toEqual([])
  })

  it('drops the order when the fee changed right before the insert', async () => {
    stamped = 2000
    expect(await place(1500)).toMatchObject({ ok: false, field: 'serviceFee' })
    expect(writes).toEqual(['insert orders', 'delete orders'])
    expect(charged).toEqual([])
  })

  it('charges what it always did while the fee is off', async () => {
    setting = 0
    stamped = 0
    expect(await place(undefined)).toMatchObject({ ok: true })
    expect(charged).toEqual([40000])
  })
})
