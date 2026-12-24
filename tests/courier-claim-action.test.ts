// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/push/send', () => ({ sendPushToUsers: async () => {} }))
// A courier who is online: their last fix reached the server a moment ago.
let position: { updatedAt: string } | null = null
vi.mock('@/lib/courier/server', () => ({
  fetchAddressesById: async () => new Map(),
  fetchCourierPosition: async () =>
    position && {
      lat: 11,
      lng: -74.8,
      heading: null,
      accuracyM: 10,
      ...position,
    },
}))
let released: unknown = null
let releaseError: { message: string } | null = null
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    if (claimedRow === null)
      throw new Error('claimOrder must not need the service role')
    const chain = {
      update: (values: unknown) => {
        released = values
        return chain
      },
      eq: () => chain,
      error: releaseError,
    }
    return { from: () => chain }
  },
}))

let role = 'courier'
vi.mock('@/lib/auth/resolve-role', () => ({
  resolveUserRole: async () => role,
}))

const tablesTouched: string[] = []
const APPROVED = {
  status: 'approved',
  vehicle_type: 'bicycle',
  license_expires_on: null,
  soat_expires_on: null,
}
let courierProfile: Record<string, unknown> | null = APPROVED
let claimedRow: Record<string, unknown> | null = null
let claimError: { message: string; code?: string } | null = null
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from(table: string) {
      tablesTouched.push(table)
      if (table === 'courier_profiles') {
        // select().eq().maybeSingle(): the courier's own row, under RLS.
        const read = {
          select: () => read,
          eq: () => read,
          maybeSingle: async () => ({ data: courierProfile, error: null }),
        }
        return read
      }
      // update().eq().is().eq().eq().select(): nothing matched, as when
      // another courier was faster.
      const chain = {
        update: () => chain,
        eq: () => chain,
        is: () => chain,
        select: async () => ({
          data: claimedRow ? [claimedRow] : [],
          error: claimError,
        }),
      }
      return chain
    },
  }),
}))

const ORDER_ID = '7f1c1d3e-8f5e-4c7a-9a39-5d5c2f6b1a10'

describe('claimOrder', () => {
  beforeEach(() => {
    tablesTouched.length = 0
    courierProfile = APPROVED
    claimError = null
    claimedRow = null
    released = null
    releaseError = null
    position = { updatedAt: new Date().toISOString() }
  })

  // /courier is open to admins, whose RLS lets them update any order: their
  // tap used to take the delivery away from the couriers.
  it('refuses an admin without touching the order', async () => {
    role = 'admin'
    const { claimOrder } = await import('@/app/courier/actions')
    expect(await claimOrder(ORDER_ID)).toEqual({
      ok: false,
      error: 'Solo los domiciliarios pueden tomar pedidos.',
    })
    expect(tablesTouched).toEqual([])
  })

  it('lets a courier try to claim the order', async () => {
    role = 'courier'
    const { claimOrder } = await import('@/app/courier/actions')
    expect(await claimOrder(ORDER_ID)).toEqual({
      ok: false,
      error: 'Otro domiciliario tomó este pedido.',
    })
    expect(tablesTouched).toEqual(['courier_profiles', 'orders'])
  })

  // The pool is closed by RLS until an admin approves the courier; the action
  // says why instead of reporting that someone else was faster.
  it('tells a courier in review why they cannot claim, without touching the order', async () => {
    role = 'courier'
    courierProfile = { ...APPROVED, status: 'pending' }
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(/en revisión/)
    expect(tablesTouched).toEqual(['courier_profiles'])
  })

  it('asks a courier without a profile to complete it', async () => {
    role = 'courier'
    courierProfile = null
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(!result.ok && result.error).toMatch(/Completa tu perfil/)
  })

  // guard_courier_cash_cap refuses a cash order over the courier's cap.
  it('explains the cash cap instead of a generic failure', async () => {
    role = 'courier'
    claimError = { message: 'courier_cash_cap' }
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(!result.ok && result.error).toMatch(
      /efectivo pendiente por consignar/,
    )
  })

  // Taking an order means being online: the customer will look for the
  // courier on the map. No fresh fix, no claim — and the order is untouched.
  it('asks a courier who is offline to go online first', async () => {
    role = 'courier'
    position = null
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(!result.ok && result.error).toMatch(/En línea/)
    expect(tablesTouched).toEqual(['courier_profiles'])
  })

  it('refuses a position older than three minutes', async () => {
    role = 'courier'
    position = { updatedAt: new Date(Date.now() - 4 * 60_000).toISOString() }
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(!result.ok && result.error).toMatch(/En línea/)
  })

  // The fee is stamped by the database at the claim: an admin may have raised
  // it after the card was shown.
  it('releases the order when the fee is higher than the card said', async () => {
    role = 'courier'
    claimedRow = { id: ORDER_ID, courier_fee: 500, stores: null }
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID, 0)
    expect(!result.ok && result.error).toMatch(/tarifa por entrega cambió/)
    expect(released).toEqual({ courier_id: null })
  })

  it('keeps the claim when it cannot be released', async () => {
    role = 'courier'
    releaseError = { message: 'timeout' }
    claimedRow = { id: ORDER_ID, courier_fee: 500, stores: null }
    const { claimOrder } = await import('@/app/courier/actions')
    expect(await claimOrder(ORDER_ID, 0)).toEqual({ ok: true })
  })

  it('keeps the claim when the fee is the one the card said', async () => {
    role = 'courier'
    claimedRow = { id: ORDER_ID, courier_fee: 500, stores: null }
    const { claimOrder } = await import('@/app/courier/actions')
    expect(await claimOrder(ORDER_ID, 500)).toEqual({ ok: true })
    expect(released).toBeNull()
  })

  // guard_order_transition refuses what the pool no longer offers, e.g. an
  // online payment still unconfirmed.
  it('explains a claim the database refused', async () => {
    role = 'courier'
    claimError = { message: 'Este pedido ya no se puede tomar', code: '42501' }
    const { claimOrder } = await import('@/app/courier/actions')
    const result = await claimOrder(ORDER_ID)
    expect(!result.ok && result.error).toMatch(/ya no está disponible/)
  })
})
