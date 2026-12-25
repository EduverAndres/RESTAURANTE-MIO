// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { placeOrder } from '@/app/(protected)/checkout/actions'
import { ORDER_CREATE_POLICY } from '@/lib/rate-limit/policy'
import type { CheckoutInput } from '@/lib/validations/checkout'

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/env', () => ({
  APP_NAME: 'Cerquita',
  env: { NEXT_PUBLIC_SITE_URL: 'https://cerquita.test' },
}))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: async () => {} }))
vi.mock('@/lib/companies/server', () => ({
  fetchMyCorporateBudget: async () => null,
}))
vi.mock('@/lib/orders/discounts-server', () => ({
  resolveDiscounts: async () => ({
    ok: true,
    merchantDiscount: 0,
    platformDiscount: 0,
  }),
}))
vi.mock('@/lib/env.server', () => ({
  serverEnv: { WOMPI_PUBLIC_KEY: 'pub_test_x', WOMPI_INTEGRITY_SECRET: 's' },
  wompiConfigured: () => true,
  mercadopagoConfigured: () => false,
  corporateAccountsEnabled: () => false,
  onlinePaymentsEnabled: () => true,
}))

const STORE_ID = '7f1c1d3e-8f5e-4c7a-9a39-5d5c2f6b1a10'
const PRODUCT_ID = '0b6f1a4e-2c3d-4e5f-8a9b-1c2d3e4f5a6b'
const ADDRESS_ID = '5b0f6a53-9d1c-4a5e-8a43-0d8f0f7c9d21'
const ORDER_ID = '3f2b8c1a-6d4e-4f7b-9c2d-1a2b3c4d5e6f'
const OTHER_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
/** `table.operation` that answers with a database error. */
let failing: Set<string>
let userId: string
let hits: Map<string, number>

/** A small in-memory database: filters, primary key and cascade are real. */
function from(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let operation = 'select'
  let payload: Row | Row[] = {}
  function run(): { data: Row[] | null; error: Row | null } {
    if (failing.has(`${table}.${operation}`))
      return { data: null, error: { code: 'XX000', message: 'boom' } }
    const matching = () =>
      tables[table].filter((row) => filters.every((filter) => filter(row)))
    if (operation === 'insert') {
      const rows = [payload].flat().map((row) => ({
        ...(table === 'orders' && {
          id: crypto.randomUUID(),
          short_code: `K${tables.orders.length}`,
          total: row.subtotal,
          payment_ref: null,
          created_at: new Date().toISOString(),
        }),
        ...row,
      }))
      const taken = rows.some(
        (row) => 'id' in row && tables[table].some(({ id }) => id === row.id),
      )
      if (taken) return { data: null, error: { code: '23505' } }
      tables[table].push(...rows)
      return { data: rows, error: null }
    }
    const rows = matching()
    if (operation === 'update')
      rows.forEach((row) => Object.assign(row, payload))
    if (operation === 'delete') {
      tables[table] = tables[table].filter((row) => !rows.includes(row))
      if (table === 'orders')
        tables.order_items = tables.order_items.filter(
          (item) => !rows.some((row) => row.id === item.order_id),
        )
    }
    return { data: rows, error: null }
  }
  const one = async () => {
    const { data, error } = run()
    return { data: data?.[0] ?? null, error }
  }
  const write = (name: string) => (values: Row | Row[]) => {
    operation = name
    payload = values
    return chain
  }
  const chain = {
    select: () => chain,
    insert: write('insert'),
    update: write('update'),
    delete: () => write('delete')({}),
    eq: (key: string, value: unknown) => {
      filters.push((row) => row[key] === value)
      return chain
    },
    is: (key: string, value: unknown) => chain.eq(key, value),
    in: (key: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[key]))
      return chain
    },
    maybeSingle: one,
    single: one,
    then: (resolve: (answer: unknown) => void) => resolve(run()),
  }
  return chain
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
    from,
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from,
    rpc: async (_: string, args: Record<string, string>) => {
      const key = `${args.p_bucket}:${args.p_identifier}`
      hits.set(key, (hits.get(key) ?? 0) + 1)
      return {
        data: [
          {
            hit_count: hits.get(key),
            window_start: new Date().toISOString(),
          },
        ],
        error: null,
      }
    },
  }),
}))

function order(overrides: Partial<CheckoutInput> = {}) {
  return placeOrder({
    orderId: ORDER_ID,
    storeId: STORE_ID,
    type: 'pickup',
    paymentMethod: 'cash',
    items: [{ productId: PRODUCT_ID, quantity: 2 }],
    ...overrides,
  })
}
const delivery = (phone?: string) =>
  order({ type: 'delivery', addressId: ADDRESS_ID, phone })

beforeEach(() => {
  vi.useRealTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  failing = new Set()
  hits = new Map()
  userId = 'u1'
  tables = {
    stores: [
      {
        id: STORE_ID,
        slug: 'arepa',
        name: 'Arepa',
        status: 'active',
        is_open: true,
        schedule: {},
        lat: null,
        lng: null,
      },
    ],
    products: [
      {
        id: PRODUCT_ID,
        name: 'Arepa',
        price: 10000,
        is_available: true,
        store_id: STORE_ID,
        product_options: [],
      },
    ],
    addresses: [
      {
        id: ADDRESS_ID,
        user_id: 'u1',
        line1: 'Cra 50 # 80-10',
        lat: null,
        lng: null,
      },
    ],
    profiles: [
      { id: 'u1', phone: null },
      { id: 'u2', phone: null },
    ],
    orders: [],
    order_items: [],
  }
})

describe('the phone of a delivery', () => {
  it.each([undefined, '', '6053001234', '300123456', '30012345678'])(
    'refuses a delivery with %j and writes nothing',
    async (phone) => {
      expect(await delivery(phone)).toMatchObject({ ok: false, field: 'phone' })
      expect(tables.orders).toEqual([])
      expect(tables.profiles[0].phone).toBeNull()
    },
  )

  it.each(['3001234567', '+57 300 123 4567', '57-300-123-4567'])(
    'takes %s and leaves it where the restaurant and the courier read it',
    async (phone) => {
      expect(await delivery(phone)).toMatchObject({ ok: true })
      expect(tables.profiles).toEqual([
        { id: 'u1', phone: '3001234567' },
        { id: 'u2', phone: null },
      ])
    },
  )

  it('refuses the delivery when the phone could not be saved', async () => {
    failing.add('profiles.update')
    expect(await delivery('3001234567')).toMatchObject({
      ok: false,
      field: 'phone',
    })
    expect(tables.orders).toEqual([])
  })

  it('does not ask for it, or touch the saved one, on a pickup', async () => {
    tables.profiles[0].phone = '+573200000021'
    expect(await order({ phone: 'no' })).toMatchObject({ ok: true })
    expect(tables.profiles[0].phone).toBe('+573200000021')
  })
})

describe('one order per attempt', () => {
  it('needs an id', async () => {
    expect(await order({ orderId: undefined })).toMatchObject({ ok: false })
    expect(tables.orders).toEqual([])
  })

  it('answers a repeated id with the first order, even once the store closed', async () => {
    const first = await order()
    expect(first).toMatchObject({ ok: true, orderId: ORDER_ID })
    tables.stores[0].is_open = false
    tables.orders[0].status = 'accepted'
    expect(await order()).toEqual({
      ok: true,
      orderId: ORDER_ID,
      repeated: true,
    })
    expect(tables.orders).toHaveLength(1)
    expect(tables.order_items).toHaveLength(1)
  })

  it('gives the payment page again when its answer was the one lost', async () => {
    const first = await order({ paymentMethod: 'wompi' })
    const again = await order({ paymentMethod: 'wompi' })
    expect(first).toMatchObject({ redirectUrl: expect.any(String) })
    expect(again).toMatchObject({
      ok: true,
      repeated: true,
      redirectUrl: expect.stringContaining('amount-in-cents=2000000'),
    })
    expect(tables.orders).toHaveLength(1)
  })

  it('writes one order when both taps arrive together', async () => {
    const results = await Promise.all([order(), order()])
    expect(tables.orders).toHaveLength(1)
    expect(tables.order_items).toHaveLength(1)
    expect(results.filter((result) => result.ok).length).toBeGreaterThan(0)
    // The other one never discards the id: that would open a second order.
    for (const result of results) expect(result).not.toHaveProperty('idSpent')
  })

  it('says nothing about an id taken by someone else, and never touches it', async () => {
    await order()
    const theirs = structuredClone(tables.orders)
    userId = 'u2'
    const result = await order()
    expect(result).toEqual({
      ok: false,
      error: 'No pudimos crear el pedido. Inténtalo de nuevo.',
      idSpent: true,
    })
    expect(tables.orders).toEqual(theirs)
    expect(tables.order_items).toHaveLength(1)
  })

  it('reuses the id after a first attempt that was cleaned up', async () => {
    failing.add('order_items.insert')
    const failed = await order()
    expect(failed).toMatchObject({ ok: false })
    expect(failed).not.toHaveProperty('idSpent')
    expect(tables.orders).toEqual([])
    failing.clear()
    expect(await order()).toMatchObject({ ok: true, orderId: ORDER_ID })
    expect(tables.order_items).toHaveLength(1)
  })

  it('never calls a half-written order a success', async () => {
    failing.add('order_items.insert').add('orders.delete')
    expect(await order()).toMatchObject({ ok: false })
    expect(tables.orders).toHaveLength(1)
    failing.clear()

    // It may still be being written: wait, and keep the id.
    const waiting = await order()
    expect(waiting).toMatchObject({ ok: false })
    expect(waiting).not.toHaveProperty('idSpent')
    expect(tables.orders[0].status).toBe('pending')

    // A minute later nobody is: it is cancelled and a new id goes through.
    tables.orders[0].created_at = new Date(Date.now() - 61_000).toISOString()
    expect(await order()).toMatchObject({ ok: false, idSpent: true })
    expect(tables.orders[0].status).toBe('cancelled')
    expect(await order({ orderId: OTHER_ID })).toMatchObject({
      ok: true,
      orderId: OTHER_ID,
    })
  })

  it.each(['cancelled', 'delivered'])(
    'asks for a new id once the order under it is %s',
    async (status) => {
      await order()
      tables.orders[0].status = status
      expect(await order()).toMatchObject({ ok: false, idSpent: true })
      expect(tables.orders).toHaveLength(1)
    },
  )

  it('writes nothing when it cannot tell whether the id was used', async () => {
    failing.add('orders.select')
    const result = await order()
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('idSpent')
    expect(tables.orders).toEqual([])
  })
})

describe('the order limit of an account', () => {
  it('stops one account and leaves the others alone', async () => {
    for (let index = 0; index < ORDER_CREATE_POLICY.limit; index += 1)
      expect(await order({ orderId: crypto.randomUUID() })).toMatchObject({
        ok: true,
      })
    const refused = await order({ orderId: OTHER_ID })
    expect(refused).toMatchObject({
      ok: false,
      error: expect.stringMatching(/muchos pedidos.*60 minutos/),
    })
    expect(tables.orders).toHaveLength(ORDER_CREATE_POLICY.limit)

    userId = 'u2'
    expect(await order({ orderId: OTHER_ID })).toMatchObject({ ok: true })
  })

  it('does not count a retry of the same order or a refused form', async () => {
    await order()
    await order()
    await delivery('')
    expect([...hits.values()]).toEqual([1])
  })
})

it('does not call the restaurant unavailable when the read failed', async () => {
  failing.add('stores.select')
  await expect(order()).rejects.toThrow()
  expect(tables.orders).toEqual([])
})
