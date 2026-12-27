// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
// Work scheduled after the response (the notifications) is collected and
// run by hand, so a test can see who was told.
const scheduled: Array<Promise<unknown> | (() => unknown)> = []
vi.mock('next/server', () => ({
  after: (task: Promise<unknown> | (() => unknown)) => {
    scheduled.push(task)
  },
}))
vi.mock('@/lib/auth', () => ({
  requireRole: async () => ({ user: { id: 'admin-1' }, role: 'admin' }),
}))

const told = vi.hoisted(() => ({
  notify: vi.fn<(target: unknown, message: unknown) => Promise<void>>(
    async () => {},
  ),
  announcePoolOrder: vi.fn<(input: unknown) => Promise<void>>(async () => {}),
}))
vi.mock('@/lib/notifications/send', () => ({ notify: told.notify }))
vi.mock('@/lib/orders/delivery-events', () => ({
  announcePoolOrder: told.announcePoolOrder,
}))

const ORDER_ID = '11111111-1111-4111-8111-111111111111'
const OLD_COURIER = '22222222-2222-4222-8222-222222222222'
const NEW_COURIER = '33333333-3333-4333-8333-333333333333'

interface Update {
  payload: Record<string, unknown>
  filters: Array<[string, string, unknown]>
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    short_code: 'K7P2Q9',
    status: 'ready',
    type: 'delivery',
    courier_id: OLD_COURIER,
    customer_id: 'customer-1',
    store_id: 'store-1',
    stores: { name: 'La Parrilla' },
    ...overrides,
  }
}

const ACTIVE_PROFILE = {
  status: 'approved',
  vehicle_type: 'motorcycle',
  license_expires_on: '2099-01-01',
  soat_expires_on: '2099-01-01',
}

/**
 * Service-role client: answers the order and the target courier's profile,
 * records each update with its filters, and matches the update (a row back)
 * unless the order moved in between (`raced`).
 */
function fakeAdmin({
  row = order(),
  target = ACTIVE_PROFILE as Record<string, unknown> | null,
  raced = false,
}: {
  row?: Record<string, unknown> | null
  target?: Record<string, unknown> | null
  raced?: boolean
} = {}) {
  const updates: Update[] = []
  const selects: string[] = []
  const admin = {
    from(table: string) {
      if (table === 'courier_profiles') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: target, error: null }),
        }
        return chain
      }
      if (table !== 'orders') throw new Error(`unexpected table ${table}`)
      return {
        select: (columns: string) => {
          selects.push(columns)
          const chain = {
            eq: () => chain,
            maybeSingle: async () => ({ data: row, error: null }),
          }
          return chain
        },
        update: (payload: Record<string, unknown>) => {
          const entry: Update = { payload, filters: [] }
          updates.push(entry)
          const chain = {
            eq: (column: string, value: unknown) => {
              entry.filters.push(['eq', column, value])
              return chain
            },
            is: (column: string, value: unknown) => {
              entry.filters.push(['is', column, value])
              return chain
            },
            select: async () => ({
              data: raced ? [] : [{ id: ORDER_ID }],
              error: null,
            }),
          }
          return chain
        },
      }
    },
  }
  return { admin, updates, selects }
}

let current: ReturnType<typeof fakeAdmin>
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => current.admin,
}))

async function intervene(input: Record<string, unknown>) {
  const { intervenInDelivery } = await import('@/app/admin/actions')
  return intervenInDelivery(input as never)
}

async function runScheduled() {
  for (const task of scheduled.splice(0)) {
    await (typeof task === 'function' ? task() : task)
  }
}

/** Who got which notification kind, from the `notify` calls. */
function recipients() {
  return told.notify.mock.calls.map(([target, message]) => ({
    target,
    title: (message as { title: string }).title,
  }))
}

beforeEach(() => {
  vi.resetModules()
  scheduled.length = 0
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  told.notify.mockClear()
  told.announcePoolOrder.mockClear()
  vi.restoreAllMocks()
})

describe('intervenInDelivery: release', () => {
  it('gives a claimed order back to the pool, only if nothing moved', async () => {
    current = fakeAdmin()

    const result = await intervene({ action: 'release', orderId: ORDER_ID })

    expect(result).toEqual({ ok: true })
    expect(current.updates).toEqual([
      {
        payload: { courier_id: null, estimated_at: null },
        filters: [
          ['eq', 'id', ORDER_ID],
          ['eq', 'status', 'ready'],
          ['eq', 'courier_id', OLD_COURIER],
        ],
      },
    ])
    await runScheduled()
    expect(recipients().map((entry) => entry.target)).toEqual([
      { userIds: [OLD_COURIER] },
      { userIds: ['customer-1'] },
      { storeOwner: 'store-1' },
    ])
    // Back in the pool: the other couriers hear about it again.
    expect(told.announcePoolOrder).toHaveBeenCalledWith({
      shortCode: 'K7P2Q9',
      storeId: 'store-1',
    })
  })

  it('clears an ordinary ETA but keeps a time the customer chose', async () => {
    current = fakeAdmin({
      row: order({ estimated_at: '2026-12-24T17:30:00.123+00:00' }),
    })
    await intervene({ action: 'release', orderId: ORDER_ID })
    expect(current.updates[0]?.payload).toEqual({
      courier_id: null,
      estimated_at: null,
    })

    current = fakeAdmin({
      row: order({ estimated_at: '2026-12-25T00:30:00+00:00' }),
    })
    await intervene({ action: 'release', orderId: ORDER_ID })
    expect(current.updates).toEqual([
      {
        payload: { courier_id: null },
        filters: [
          ['eq', 'id', ORDER_ID],
          ['eq', 'status', 'ready'],
          ['eq', 'courier_id', OLD_COURIER],
        ],
      },
    ])
    expect(current.selects[0]).toMatch(/estimated_at/)
  })

  it('refuses an order already on its way', async () => {
    current = fakeAdmin({ row: order({ status: 'picked_up' }) })

    const result = await intervene({ action: 'release', orderId: ORDER_ID })

    expect(result.ok).toBe(false)
    expect(current.updates).toEqual([])
  })

  it('reports the change instead of overwriting it when the order moved', async () => {
    current = fakeAdmin({ raced: true })

    const result = await intervene({ action: 'release', orderId: ORDER_ID })

    expect(result).toEqual({
      ok: false,
      error:
        'El pedido cambió mientras lo revisabas. Recarga la página para ver su estado.',
    })
    expect(scheduled).toEqual([])
  })
})

describe('intervenInDelivery: reassign', () => {
  it('hands an order on its way to another active courier', async () => {
    current = fakeAdmin({ row: order({ status: 'picked_up' }) })

    const result = await intervene({
      action: 'reassign',
      orderId: ORDER_ID,
      courierId: NEW_COURIER,
    })

    expect(result).toEqual({ ok: true })
    expect(current.updates).toEqual([
      {
        payload: { courier_id: NEW_COURIER },
        filters: [
          ['eq', 'id', ORDER_ID],
          ['eq', 'status', 'picked_up'],
          ['eq', 'courier_id', OLD_COURIER],
        ],
      },
    ])
    await runScheduled()
    const targets = recipients().map((entry) => entry.target)
    expect(targets).toContainEqual({ userIds: [NEW_COURIER] })
    expect(targets).toContainEqual({ userIds: [OLD_COURIER] })
    expect(told.announcePoolOrder).not.toHaveBeenCalled()
  })

  it('assigns an unclaimed order waiting at the restaurant', async () => {
    current = fakeAdmin({ row: order({ courier_id: null }) })

    const result = await intervene({
      action: 'reassign',
      orderId: ORDER_ID,
      courierId: NEW_COURIER,
    })

    expect(result).toEqual({ ok: true })
    expect(current.updates[0]?.filters).toContainEqual([
      'is',
      'courier_id',
      null,
    ])
  })

  it('refuses a courier who is not approved or whose papers lapsed', async () => {
    for (const target of [
      null,
      { ...ACTIVE_PROFILE, status: 'suspended' },
      { ...ACTIVE_PROFILE, soat_expires_on: '2000-01-01' },
    ]) {
      current = fakeAdmin({ target })
      const result = await intervene({
        action: 'reassign',
        orderId: ORDER_ID,
        courierId: NEW_COURIER,
      })
      expect(result).toEqual({
        ok: false,
        error: 'Ese domiciliario no está aprobado o tiene documentos vencidos.',
      })
      expect(current.updates).toEqual([])
    }
  })

  it('refuses the courier who already has it, and closed orders', async () => {
    current = fakeAdmin()
    expect(
      (
        await intervene({
          action: 'reassign',
          orderId: ORDER_ID,
          courierId: OLD_COURIER,
        })
      ).ok,
    ).toBe(false)

    current = fakeAdmin({ row: order({ status: 'delivered' }) })
    expect(
      (
        await intervene({
          action: 'reassign',
          orderId: ORDER_ID,
          courierId: NEW_COURIER,
        })
      ).ok,
    ).toBe(false)
    expect(current.updates).toEqual([])
  })
})

describe('intervenInDelivery: cancel', () => {
  it('cancels an open order with the reason on record', async () => {
    current = fakeAdmin({ row: order({ status: 'picked_up' }) })
    const log = vi.spyOn(console, 'info')

    const result = await intervene({
      action: 'cancel',
      orderId: ORDER_ID,
      reason: 'El domiciliario no responde.',
    })

    expect(result).toEqual({ ok: true })
    expect(current.updates).toEqual([
      {
        payload: { status: 'cancelled' },
        filters: [
          ['eq', 'id', ORDER_ID],
          ['eq', 'status', 'picked_up'],
        ],
      },
    ])
    expect(JSON.stringify(log.mock.calls)).toContain(
      'El domiciliario no responde.',
    )
  })

  it('needs a reason and leaves closed orders alone', async () => {
    current = fakeAdmin()
    expect(
      (await intervene({ action: 'cancel', orderId: ORDER_ID, reason: 'no' }))
        .ok,
    ).toBe(false)

    current = fakeAdmin({ row: order({ status: 'cancelled' }) })
    expect(
      (
        await intervene({
          action: 'cancel',
          orderId: ORDER_ID,
          reason: 'Pedido duplicado por error.',
        })
      ).ok,
    ).toBe(false)
    expect(current.updates).toEqual([])
  })
})

describe('intervenInDelivery: input', () => {
  it('only handles delivery orders', async () => {
    current = fakeAdmin({ row: order({ type: 'pickup' }) })

    const result = await intervene({ action: 'release', orderId: ORDER_ID })

    expect(result).toEqual({
      ok: false,
      error: 'No encontramos ese domicilio.',
    })
  })

  it('rejects a malformed request before reading anything', async () => {
    current = fakeAdmin()

    const result = await intervene({ action: 'release', orderId: 'not-a-uuid' })

    expect(result.ok).toBe(false)
    expect(current.updates).toEqual([])
  })
})
