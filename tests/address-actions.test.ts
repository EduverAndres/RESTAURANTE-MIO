// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import {
  deleteAddress,
  saveAddress,
  setDefaultAddress,
} from '@/app/(protected)/account/address-actions'
import { FakePaymentsDb, orderRow } from './helpers/fake-payments-db'

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
let db: FakePaymentsDb
let deleted = false
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: (table: 'addresses') => {
      const chain = db.client.from(table).select()
      const remove = () => ((deleted = true), chain)
      return Object.assign(chain, { delete: remove, single: chain.maybeSingle })
    },
  }),
}))

const PLACE = { line1: 'Cra 50 # 80-10', line2: '', lat: 11, lng: -74.8 }
const FORM = { ...PLACE, label: 'Casa', is_default: true }
const home = { ...FORM, line2: null, id: 'home', user_id: 'u1' }
const defaults = () =>
  db.tables.addresses.filter((row) => row.is_default).map((row) => row.id)
const save = async (change: object, id: string) =>
  (await saveAddress({ ...FORM, ...change }, id)).ok

beforeEach(() => {
  deleted = false
  db = new FakePaymentsDb(orderRow({ address_id: 'home', status: 'ready' }))
  const work = { ...home, id: 'work', is_default: false }
  db.tables.addresses = [{ ...home }, work]
})

it('keeps the destination of an order in progress', async () => {
  const error = expect.stringMatching(/pedido en curso/)
  expect(await deleteAddress('home')).toEqual({ ok: false, error })
  for (const change of [{ line1: 'Calle 1 # 2' }, { line2: 'B' }, { lat: 1 }])
    expect(await save(change, 'home')).toBe(false)
  // Unable to tell is not a yes.
  db.failOnce('orders', 'select')
  expect((await deleteAddress('work')).ok).toBe(false)
  expect(deleted).toBe(false)
  expect(db.tables.addresses[0]).toEqual(home)

  // Its name is only for the customer; the other address is not involved.
  expect(await save({ label: 'Mamá' }, 'home')).toBe(true)
  expect((await deleteAddress('work')).ok).toBe(true)
})

it.each([
  { status: 'delivered' },
  { status: 'cancelled' },
  { payment_status: 'refunded' },
])('lets go of the address once the order is over: %o', async (over) => {
  Object.assign(db.order, over)
  expect(await save({ lat: 10.9 }, 'home')).toBe(true)
  expect((await deleteAddress('home')).ok).toBe(true)
})

it('never leaves the customer without a default address', async () => {
  // The first write fails, or the address no longer exists.
  db.failOnce('addresses', 'update')
  expect((await setDefaultAddress('work')).ok).toBe(false)
  expect((await setDefaultAddress('gone')).ok).toBe(false)
  db.failOnce('addresses', 'update')
  expect(await save({}, 'work')).toBe(false)
  expect(await save({ is_default: false }, 'home')).toBe(true)
  expect(defaults()).toEqual(['home'])

  expect((await setDefaultAddress('work')).ok).toBe(true)
  expect(defaults()).toEqual(['work'])
  expect(await save({}, 'home')).toBe(true)
  expect(defaults()).toEqual(['home'])
})
