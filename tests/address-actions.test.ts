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
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: (table: 'addresses') => {
      const chain = db.client.from(table).select()
      return Object.assign(chain, { single: chain.maybeSingle })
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
  expect(db.tables.addresses).toHaveLength(2)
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

it('saves an address once when the first answer was lost', async () => {
  const again = await saveAddress({ ...FORM, is_default: false })
  expect(again).toMatchObject({ ok: true, address: { id: 'home' } })
  expect(db.tables.addresses).toHaveLength(2)
  // Another name or another door is another address.
  await saveAddress({ ...FORM, label: 'Mamá' })
  await saveAddress({ ...FORM, line2: 'Apto 2' })
  expect(db.tables.addresses).toHaveLength(4)
})

it.each([
  // The form did save: checkout needs the address, not a failure.
  ['the star', () => setDefaultAddress('work'), 'error', false],
  ['the form', () => saveAddress(FORM, 'work'), 'notice', true],
] as const)(
  'says when two defaults are left, and %s repairs it',
  async (_, choose, key, ok) => {
    // The new default is written; the previous one cannot be cleared.
    db.before('addresses', 'update', () =>
      db.before('addresses', 'update', () =>
        db.failOnce('addresses', 'update'),
      ),
    )
    expect(await choose()).toMatchObject({
      ok,
      [key]: expect.stringMatching(
        /quedó guardada.*también sigue marcada.*«Mi cuenta»/,
      ),
    })
    expect(defaults()).toEqual(['home', 'work'])
    expect((await choose()).ok).toBe(true)
    expect(defaults()).toEqual(['work'])
  },
)

it('never speaks of a previous default when there was none', async () => {
  db.tables.addresses = []
  db.failOnce('addresses', 'update')
  const saved = await saveAddress(FORM)
  expect(saved).toMatchObject({ ok: true, address: { is_default: true } })
  expect(saved).not.toHaveProperty('notice')
})

it('hands the default to the newest address when it is deleted', async () => {
  db.order.status = 'delivered'
  const at = (day: number) => ({ created_at: `2026-12-0${day}T00:00:00Z` })
  const [first, work] = db.tables.addresses
  Object.assign(first, at(1))
  Object.assign(work, at(2))
  const other = { ...work, is_default: false }
  db.tables.addresses.push(
    { ...other, id: 'newest', ...at(4) },
    { ...other, id: 'middle', ...at(3) },
    { ...other, id: 'stranger', user_id: 'u2', ...at(5) },
  )
  expect((await deleteAddress('work')).ok).toBe(true)
  expect(defaults()).toEqual(['home'])
  expect((await deleteAddress('home')).ok).toBe(true)
  expect(defaults()).toEqual(['newest'])
})
