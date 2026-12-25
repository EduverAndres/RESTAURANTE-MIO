// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/pending-orders/[storeId]/route'

const STORE = '6f1c2b8e-3d4a-4e5f-9a0b-1c2d3e4f5a6b'
const db = vi.hoisted(() => ({
  auth: {} as { user: { id: string } | null; status?: number },
  store: {} as { data: unknown; error: unknown },
  filters: [] as unknown[],
  orders: vi.fn(),
}))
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
