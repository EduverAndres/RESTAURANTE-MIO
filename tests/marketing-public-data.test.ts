// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { fetchActiveDeliveryFees } from '@/lib/marketing/public-data'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [
            { delivery_fee: 5000, lat: 11, lng: -74.8 },
            { delivery_fee: 9000, lat: null, lng: null },
          ],
          error: null,
        }),
      }),
    }),
  }),
}))

it('leaves out the fee of a store that does not deliver', async () => {
  expect(await fetchActiveDeliveryFees()).toEqual([5000])
})
