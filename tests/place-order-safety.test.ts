// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { placeOrder } from '@/app/(protected)/checkout/actions'
import { placeTableOrder } from '@/app/(public)/t/[slug]/mesa/[token]/actions'
import { ORDER_CREATE_POLICY } from '@/lib/rate-limit/policy'
import { wompiProvider } from '@/lib/payments/wompi/provider'
import type { CheckoutInput } from '@/lib/validations/checkout'

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({ after: (callback: () => void) => callback() }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
const remembered = vi.hoisted(() => vi.fn())
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: remembered }),
}))
vi.mock('@/lib/http/secure-cookie', () => ({
  secureCookieFlag: async () => false,
}))
vi.mock('@/lib/tables/server', () => ({
  fetchTableByToken: async () => ({
    store: tables.stores[0],
    table: { id: 't1', number: tableNumber, token: 'tok' },
  }),
}))
vi.mock('@/lib/env', () => ({
  APP_NAME: 'Cerquita',
  env: { NEXT_PUBLIC_SITE_URL: 'https://cerquita.test' },
}))
const notifyStore = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: notifyStore }))
vi.mock('@/lib/companies/server', () => ({
  fetchMyCorporateBudget: async () => null,
}))
vi.mock('@/lib/orders/discounts-server', () => ({
  resolveDiscounts: async () => ({ ok: true, ...discounts }),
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
/** Runs just before `table.operation`: what somebody else did meanwhile. */
let meanwhile: Record<string, () => void>
let discounts: Row
let userId: string | null
let tableNumber: number
let hits: Map<string, number>
let windowOpened: number

/** A small in-memory database: filters, primary key and cascade are real. */
function from(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let operation = 'select'
  let payload: Row | Row[] = {}
  function run(): { data: Row[] | null; error: Row | null } {
    meanwhile[`${table}.${operation}`]?.()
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
    match: (values: Row) => {
      Object.entries(values).forEach(([key, value]) => chain.eq(key, value))
      return chain
    },
    neq: (key: string, value: unknown) => {
      filters.push((row) => row[key] !== value)
      return chain
    },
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
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null } }),
    },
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
            window_start: new Date(windowOpened).toISOString(),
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
  notifyStore.mockClear()
  remembered.mockClear()
  failing = new Set()
  meanwhile = {}
  discounts = { merchantDiscount: 0, platformDiscount: 0 }
  tableNumber = 4
  hits = new Map()
  windowOpened = Date.now()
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
        delivery_fee: 3000,
        lat: 11,
        lng: -74.8,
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
    customer_credits: [{ id: 'credit-1', used_order_id: null }],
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

describe('a store without a location', () => {
  const REFUSAL = {
    ok: false,
    error: expect.stringMatching(/no hace domicilios.*Recoger/),
    field: 'type',
  }

  it.each(['lat', 'lng'])(
    'refuses a delivery when %s is missing, and writes nothing',
    async (missing) => {
      tables.stores[0][missing] = null
      expect(await delivery('3001234567')).toEqual(REFUSAL)
      expect(tables.orders).toEqual([])
      expect(tables.profiles[0].phone).toBeNull()
    },
  )

  it('says so before a dish or an address they would fix for nothing', async () => {
    tables.stores[0].lat = null
    tables.products[0].is_available = false
    tables.addresses = []
    expect(await delivery('3001234567')).toEqual(REFUSAL)
    // Closed comes first: nobody could pick the order up either.
    tables.stores[0].is_open = false
    expect(await delivery('3001234567')).toMatchObject({ field: 'scheduledAt' })
  })

  it('still takes the pickup, without a delivery fee', async () => {
    tables.stores[0].lat = null
    expect(await order()).toMatchObject({ ok: true })
    expect(tables.orders[0]).toMatchObject({ type: 'pickup', delivery_fee: 0 })
  })

  it('answers a delivery placed before the location was removed', async () => {
    await delivery('3001234567')
    expect(tables.orders[0]).toMatchObject({
      type: 'delivery',
      delivery_fee: 3000,
    })
    tables.stores[0].lat = null
    expect(await delivery('3001234567')).toMatchObject({
      ok: true,
      repeated: true,
    })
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

  it('asks for a new id once the order under it is cancelled', async () => {
    await order()
    tables.orders[0].status = 'cancelled'
    expect(await order()).toMatchObject({ ok: false, idSpent: true })
    expect(tables.orders).toHaveLength(1)
  })

  it('leads to an order that was already delivered, and spends its id', async () => {
    await order()
    tables.orders[0].status = 'delivered'
    expect(await order()).toEqual({
      ok: true,
      orderId: ORDER_ID,
      repeated: true,
      idSpent: true,
    })
    expect(tables.orders).toHaveLength(1)
  })

  it('writes nothing when it cannot tell whether the id was used', async () => {
    failing.add('orders.select')
    const result = await order()
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('idSpent')
    expect(tables.orders).toEqual([])
  })
})

describe('an attempt that ends after somebody closed its order', () => {
  it('stops: no payment on it, no redirect, no notice to the store', async () => {
    meanwhile['order_items.insert'] = () => {
      tables.orders[0].status = 'cancelled'
    }
    for (const paymentMethod of ['cash', 'wompi'] as const) {
      tables.orders = []
      const result = await order({ paymentMethod })
      expect(result).toMatchObject({ ok: false, idSpent: true })
      expect(result).not.toHaveProperty('redirectUrl')
      expect(tables.orders[0]).toMatchObject({
        status: 'cancelled',
        payment_ref: null,
      })
    }
    expect(notifyStore).not.toHaveBeenCalled()
  })

  it('goes on when the restaurant was quick to accept it', async () => {
    meanwhile['order_items.insert'] = () => {
      tables.orders[0].status = 'accepted'
    }
    expect(await order()).toMatchObject({ ok: true })
    expect(tables.orders[0]).toMatchObject({
      status: 'accepted',
      payment_ref: 'cash_K0',
    })
  })

  it('never announces an order whose payment could not be recorded', async () => {
    failing.add('orders.update')
    const result = await order()
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('idSpent')
    expect(notifyStore).not.toHaveBeenCalled()
  })

  it('leaves the announcing to the retry that finds the order', async () => {
    // The write arrived; only its answer did not.
    meanwhile['orders.update'] = () => {
      tables.orders[0].payment_ref = 'cash_K0'
    }
    failing.add('orders.update')
    expect(await order()).toMatchObject({ ok: false, unconfirmed: true })
    expect(await order()).toMatchObject({ ok: true, repeated: true })
    expect(notifyStore).toHaveBeenCalledTimes(1)
  })

  it('announces a finished one, and a late retry leaves it alone', async () => {
    await order()
    expect(notifyStore).toHaveBeenCalledTimes(1)
    tables.orders[0].created_at = new Date(Date.now() - 61_000).toISOString()
    expect(await order()).toMatchObject({ ok: true, repeated: true })
    expect(tables.orders[0].status).toBe('pending')
  })
})

describe('a referral credit claimed by an attempt that died', () => {
  beforeEach(async () => {
    discounts = {
      merchantDiscount: 0,
      platformDiscount: 5000,
      creditId: 'credit-1',
    }
    meanwhile['orders.update'] = () => {
      throw new Error('process killed')
    }
    await expect(order()).rejects.toThrow('process killed')
    expect(tables.customer_credits[0].used_order_id).toBe(ORDER_ID)
    meanwhile = {}
    tables.orders[0].created_at = new Date(Date.now() - 61_000).toISOString()
  })

  it('comes back when the half-written order is cancelled', async () => {
    expect(await order()).toMatchObject({ ok: false, idSpent: true })
    expect(tables.customer_credits[0].used_order_id).toBeNull()
  })

  it('comes back too when somebody cancelled that order first', async () => {
    tables.orders[0].status = 'cancelled'
    expect(await order()).toMatchObject({ ok: false, idSpent: true })
    expect(tables.customer_credits[0].used_order_id).toBeNull()
  })

  it('comes back from an attempt that was only slow', async () => {
    tables.orders = []
    tables.customer_credits[0].used_order_id = null
    meanwhile['order_items.insert'] = () => {
      tables.orders[0].status = 'cancelled'
    }
    expect(await order()).toMatchObject({ ok: false, idSpent: true })
    expect(tables.customer_credits[0].used_order_id).toBeNull()
  })

  it('stays put, and the failure is logged, when it could not be', async () => {
    failing.add('orders.update')
    const result = await order()
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('idSpent')
    expect(console.error).toHaveBeenCalledWith(
      'Failed to cancel an unfinished order',
      expect.objectContaining({ message: 'boom' }),
    )
    expect(tables.customer_credits[0].used_order_id).toBe(ORDER_ID)
  })
})

it('keeps the credit with an order that could not be cancelled', async () => {
  discounts = { merchantDiscount: 0, platformDiscount: 1, creditId: 'credit-1' }
  vi.spyOn(wompiProvider, 'createPayment').mockImplementationOnce(async () => {
    failing.add('orders.update')
    return { status: 'failed', reference: 'r' }
  })
  expect(await order({ paymentMethod: 'wompi' })).not.toHaveProperty('idSpent')
  expect(tables.customer_credits[0].used_order_id).toBe(ORDER_ID)
})

describe('one order per attempt at a table', () => {
  const tableOrder = (
    orderId = ORDER_ID,
    paymentMethod: 'cash' | 'wompi' = 'cash',
  ) =>
    placeTableOrder(
      { slug: 'arepa', token: 'tok' },
      {
        orderId,
        guestName: 'Ana',
        paymentMethod,
        items: [{ productId: PRODUCT_ID, quantity: 1 }],
      },
    )
  beforeEach(() => {
    userId = null
  })

  it('answers a guest who repeats it with the first order', async () => {
    expect(await tableOrder()).toMatchObject({ ok: true })
    remembered.mockClear()
    expect(await tableOrder()).toMatchObject({
      ok: true,
      repeated: true,
    })
    // The lost answer also carried the cookie that lets a guest open it.
    expect(remembered).toHaveBeenCalledTimes(1)
    expect(tables.orders).toHaveLength(1)
    expect(tables.order_items).toHaveLength(1)
  })

  it('tells the restaurant once nobody has to wait on the payment', async () => {
    expect(await tableOrder(ORDER_ID, 'wompi')).toMatchObject({ ok: true })
    expect(notifyStore).not.toHaveBeenCalled()
    expect(await tableOrder(OTHER_ID)).toMatchObject({ ok: true })
    expect(notifyStore).toHaveBeenCalledTimes(1)
  })

  it('gives nothing to somebody who only has its link', async () => {
    await tableOrder()
    const id = String(tables.orders[0].id)
    remembered.mockClear()
    expect(await tableOrder(id)).not.toHaveProperty('repeated')
    expect(String(remembered.mock.calls)).not.toContain(id)
  })

  it.each([
    ['another table', () => void (tableNumber = 5)],
    ['a signed-in customer', () => void (userId = 'u2')],
  ])('does not hand it over to %s', async (_, change) => {
    await tableOrder()
    remembered.mockClear()
    change()
    expect(await tableOrder()).toMatchObject({ ok: false, idSpent: true })
    expect(remembered).not.toHaveBeenCalled()
    expect(tables.orders).toHaveLength(1)
  })

  it('does not hand a customer order over to a guest', async () => {
    userId = 'u2'
    await tableOrder()
    userId = null
    expect(await tableOrder()).toMatchObject({ ok: false, idSpent: true })
  })

  it('stops when its order was cancelled meanwhile', async () => {
    meanwhile['order_items.insert'] = () => {
      tables.orders[0].status = 'cancelled'
    }
    expect(await tableOrder()).toMatchObject({ ok: false, idSpent: true })
    expect(notifyStore).not.toHaveBeenCalled()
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

  it('says one minute in the singular', async () => {
    windowOpened = Date.now() - (ORDER_CREATE_POLICY.windowSeconds - 30) * 1000
    for (let index = 0; index < ORDER_CREATE_POLICY.limit; index += 1)
      await order({ orderId: crypto.randomUUID() })
    expect(await order({ orderId: OTHER_ID })).toMatchObject({
      error: expect.stringMatching(/en 1 minuto\.$/),
    })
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
