// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { advanceOrder } from '@/app/courier/actions'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/push/send', () => ({ sendPushToUsers: async () => {} }))
vi.mock('@/lib/orders/delivery-events', () => ({}))
vi.mock('@/lib/routing', () => ({
  estimateRoute: async () => ({ durationMin: 10 }),
}))
vi.mock('@/lib/courier/server', () => ({
  fetchAddressesById: async () => new Map([['a1', { lat: 11, lng: -74.81 }]]),
  fetchCourierPosition: async () => null,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({ upsert: async () => ({ error: null }) }),
  }),
}))

let estimatedAt: string
const patches: Record<string, unknown>[] = []
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'courier-1' } } }) },
    from() {
      let columns = ''
      const chain = {
        select: (list: string) => ((columns = list), chain),
        update: (patch: Record<string, unknown>) => (
          patches.push(patch),
          chain
        ),
        eq: () => chain,
        maybeSingle: async () => ({
          data: {
            status: 'ready',
            type: 'delivery',
            address_id: 'a1',
            stores: { lat: 11, lng: -74.8 },
            // Only what the action asked for, as the database does.
            ...(columns.includes('estimated_at') && {
              estimated_at: estimatedAt,
            }),
          },
        }),
        then: (resolve: (answer: unknown) => void) =>
          resolve({ data: [{ id: 'o1' }], error: null }),
      }
      return chain
    },
  }),
}))

const ORDER_ID = '7f1c1d3e-8f5e-4c7a-9a39-5d5c2f6b1a10'
beforeEach(() => {
  patches.length = 0
})

it('replaces an ordinary ETA with the route when the courier picks up', async () => {
  estimatedAt = '2026-12-24T17:30:00.123Z'
  expect(await advanceOrder(ORDER_ID, 'picked_up')).toEqual({ ok: true })
  expect(patches).toEqual([
    { status: 'picked_up', estimated_at: expect.any(String) },
  ])
})

it('keeps the time the customer chose', async () => {
  estimatedAt = '2026-12-25T00:30:00+00:00'
  expect(await advanceOrder(ORDER_ID, 'picked_up')).toEqual({ ok: true })
  expect(patches).toEqual([{ status: 'picked_up' }])
})
