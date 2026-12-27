// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { setStoreStatus } from '@/app/admin/actions'
import { setStoreOpen } from '@/app/dashboard/store/actions'
import { FakePaymentsDb, STORE_ID } from './helpers/fake-payments-db'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('@/lib/auth', () => ({ requireRole: async () => ({}) }))
vi.mock('@/lib/ads/server', () => ({ syncStoreCampaigns: async () => {} }))
vi.mock('@/lib/notifications/send', () => ({ notify: () => {} }))
let db: FakePaymentsDb
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from: (table: 'stores') => db.client.from(table),
  }),
}))

const store = () => db.tables.stores[0]
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db = new FakePaymentsDb()
  Object.assign(store(), { owner_id: 'owner', address: null, is_open: false })
})

const NO_ADDRESS = {
  ok: false,
  error: expect.stringMatching(/dirección.*«Ubicación y entregas»/),
}

it('does not open a store without an address, and says where to add it', async () => {
  expect(await setStoreOpen(STORE_ID, true)).toEqual(NO_ADDRESS)
  expect(store().is_open).toBe(false)

  store().address = 'Cra 50 # 80-10'
  expect(await setStoreOpen(STORE_ID, true)).toEqual({ ok: true })
  expect(store().is_open).toBe(true)
})

it('always lets the owner pause', async () => {
  store().is_open = true
  expect(await setStoreOpen(STORE_ID, false)).toEqual({ ok: true })
  expect(store().is_open).toBe(false)
})

it('does not publish a store that would open without an address', async () => {
  Object.assign(store(), { status: 'pending', is_open: true })
  expect(await setStoreStatus(STORE_ID, 'active')).toEqual(NO_ADDRESS)
  // Unable to tell is not a yes.
  db.failOnce('stores', 'select')
  expect((await setStoreStatus(STORE_ID, 'active')).ok).toBe(false)
  expect(store().status).toBe('pending')
  expect((await setStoreStatus(STORE_ID, 'suspended')).ok).toBe(true)

  // Paused, it takes no orders: it may be published meanwhile.
  store().is_open = false
  expect((await setStoreStatus(STORE_ID, 'active')).ok).toBe(true)
})
