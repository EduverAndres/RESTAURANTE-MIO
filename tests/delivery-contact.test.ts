// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const STORE = 'store-1'
let userId: string | null = 'owner-1'
let failure: { message: string } | null = null

type Row = Record<string, unknown>
const BASE: Row = {
  id: 'accepted',
  store_id: STORE,
  'stores.owner_id': 'owner-1',
  type: 'delivery',
  status: 'accepted',
  courier_id: null,
  address_id: 'addr-1',
  customer: { phone: '3001234567' },
}
const ROWS: Row[] = [
  BASE,
  { ...BASE, id: 'on-its-way', status: 'picked_up' },
  { ...BASE, id: 'not-accepted-yet', status: 'pending' },
  { ...BASE, id: 'closed', status: 'delivered' },
  { ...BASE, id: 'cancelled', status: 'cancelled' },
  { ...BASE, id: 'with-courier', courier_id: 'c1' },
  { ...BASE, id: 'pickup', type: 'pickup' },
  { ...BASE, id: 'other-store', store_id: 'store-2' },
]

// Applies the filters for real: dropping one in the code leaks a row here.
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null } }),
    },
    from() {
      let rows = ROWS
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => {
          rows = rows.filter((row) => row[key] === value)
          return chain
        },
        is: (key: string, value: unknown) => chain.eq(key, value),
        in: (key: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[key]))
          return chain
        },
        then: (resolve: (answer: unknown) => void) =>
          resolve({ data: failure ? null : rows, error: failure }),
      }
      return chain
    },
  }),
}))

const fetchAddressesById = vi.fn(async (ids: readonly (string | null)[]) =>
  ids.includes('addr-1')
    ? new Map([
        [
          'addr-1',
          {
            id: 'addr-1',
            label: 'Casa',
            line1: 'Cra 50 # 80-10',
            line2: 'Apto 301, portería azul',
            lat: null,
            lng: null,
          },
        ],
      ])
    : new Map(),
)
vi.mock('@/lib/courier/server', () => ({
  fetchAddressesById: (ids: readonly (string | null)[]) =>
    fetchAddressesById(ids),
}))

describe('fetchDeliveryContacts', () => {
  beforeEach(() => {
    userId = 'owner-1'
    failure = null
    fetchAddressesById.mockClear()
  })

  it('gives the owner only active deliveries without a Cerquita courier', async () => {
    const { fetchDeliveryContacts } =
      await import('@/lib/orders/delivery-contact')
    const contacts = await fetchDeliveryContacts(STORE)
    expect([...contacts.keys()]).toEqual(['accepted', 'on-its-way'])
    expect(contacts.get('accepted')).toEqual({
      phone: '3001234567',
      address: 'Casa: Cra 50 # 80-10, Apto 301, portería azul',
    })
  })

  it('logs a failed read and leaves the board without contacts', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    failure = { message: 'boom' }
    const { fetchDeliveryContacts } =
      await import('@/lib/orders/delivery-contact')
    expect((await fetchDeliveryContacts(STORE)).size).toBe(0)
    expect(JSON.stringify(log.mock.calls)).toContain(
      'orders.delivery_contacts.load_failed',
    )
    log.mockRestore()
  })

  it.each([['owner-2'], [null]])(
    'gives nothing to %s, and never asks the service role for an address',
    async (id) => {
      userId = id
      const { fetchDeliveryContacts } =
        await import('@/lib/orders/delivery-contact')
      expect((await fetchDeliveryContacts(STORE)).size).toBe(0)
      expect(fetchAddressesById.mock.calls.flat(2)).toEqual([])
    },
  )
})
