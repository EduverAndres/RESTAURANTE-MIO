// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/pending-orders/[storeId]/route'

const STORE = '6f1c2b8e-3d4a-4e5f-9a0b-1c2d3e4f5a6b'
const db = vi.hoisted(() => ({
  auth: {} as { user: { id: string } | null; status?: number },
  store: {} as { data: unknown; error: unknown },
  filters: [] as unknown[],
  orders: vi.fn(),
  updates: [] as unknown[],
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/orders/delivery-events', () => ({}))
vi.mock('@/lib/push/send', () => ({}))
vi.mock('@/lib/refunds/record', () => ({}))
vi.mock('@/lib/orders/board-server', () => ({
  fetchPendingBoardOrders: db.orders,
}))
vi.mock('@/lib/log/logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const chain = {
      select: () => chain,
      eq: (...filter: unknown[]) => (db.filters.push(filter), chain),
      maybeSingle: async () => db.store,
      update: (patch: unknown) => (db.updates.push(patch), chain),
      then: (resolve: (answer: unknown) => void) =>
        resolve({ data: [{ id: STORE }], error: null }),
    }
    return {
      from: () => chain,
      auth: {
        getUser: async () => ({
          data: { user: db.auth.user },
          error: db.auth.user ? null : { status: db.auth.status },
        }),
      },
    }
  },
}))

const get = (storeId = STORE) =>
  GET(new Request('http://localhost'), { params: Promise.resolve({ storeId }) })

beforeEach(() => {
  db.auth = { user: { id: 'owner' } }
  db.store = { data: { id: STORE }, error: null }
  db.filters = []
  db.updates = []
  db.orders.mockReset().mockResolvedValue([{ id: 'o1' }])
})

it('gives the owner the pending orders, uncached', async () => {
  const response = await get()
  expect(await response.json()).toEqual({ orders: [{ id: 'o1' }] })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(db.filters).toEqual([
    ['id', STORE],
    ['owner_id', 'owner'],
  ])
})

it.each([
  ['no session', 401, () => (db.auth = { user: null, status: 400 })],
  ['Auth down', 503, () => (db.auth = { user: null, status: 0 })],
  ['Auth saturated', 503, () => (db.auth = { user: null, status: 429 })],
  ['a store of someone else', 403, () => (db.store.data = null)],
  ['a failed store read', 503, () => (db.store = { data: null, error: {} })],
])('answers %s with %i and no orders', async (_, status, arrange) => {
  arrange()
  const response = await get()
  expect(response.status).toBe(status)
  expect(await response.text()).toBe('')
  expect(db.orders).not.toHaveBeenCalled()
})

it('tells a bad address and a failed orders read apart', async () => {
  expect((await get('nope')).status).toBe(400)
  db.orders.mockRejectedValue(new Error('down'))
  expect((await get()).status).toBe(503)
})

const post = (to: string, type = 'application/json') =>
  POST(
    new Request('http://localhost', {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: JSON.stringify({ orderId: STORE, to }),
    }),
  )
const orderIs = (status: string, owner = 'owner') =>
  (db.store.data = {
    status,
    type: 'delivery',
    payment_method: 'cash',
    payment_status: 'pending',
    stores: { owner_id: owner },
  })

it('applies an answer to a pending order of the owner only', async () => {
  orderIs('pending')
  expect(await (await post('accepted')).json()).toEqual({ ok: true })
  expect(db.updates).toEqual([{ status: 'accepted' }])
  orderIs('pending', 'someone else')
  expect(await (await post('accepted')).json()).toMatchObject({ ok: false })
  expect(db.updates).toHaveLength(1)
})

it('never flips or repeats an answer already applied, and says which', async () => {
  orderIs('accepted')
  for (const to of ['accepted', 'cancelled']) {
    expect(await (await post(to)).json()).toMatchObject({
      ok: false,
      status: 'accepted',
    })
  }
  expect(db.updates).toEqual([])
})

it('takes only the two answers, and only from this site', async () => {
  orderIs('pending')
  expect((await post('delivered')).status).toBe(400)
  expect((await post('accepted', 'text/plain')).status).toBe(400)
  expect(db.updates).toEqual([])
})
