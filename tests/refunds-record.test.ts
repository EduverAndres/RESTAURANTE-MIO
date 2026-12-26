// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REFUND_REJECTION_MESSAGES, type RefundOrder } from '@/lib/refunds/plan'

vi.mock('server-only', () => ({}))

// ---------------------------------------------------------------------------
// Recording a refund used to be two writes with a compensating delete between
// them. When that delete also failed, a refund row stayed committed on an
// order that still read as paid — payout generation then settled the sale in
// full and the refund produced no clawback, because it predated every payout.
// The two writes are now one transaction, and this suite is what keeps them
// from drifting back apart.
// ---------------------------------------------------------------------------

interface RpcCall {
  name: string
  args: Record<string, unknown>
}

function fakeAdmin(result: {
  data?: unknown
  error?: { message: string } | null
}) {
  const calls: RpcCall[] = []
  const closed: {
    payload: Record<string, unknown>
    filters: [string, unknown][]
  }[] = []
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args })
      return { data: result.data ?? null, error: result.error ?? null }
    },
    // Read-only for the order; only the queued gateway event is written.
    from(table: string) {
      const filters: [string, unknown][] = []
      const chain = {
        select: () => chain,
        update: (payload: Record<string, unknown>) => {
          if (table !== 'payment_events')
            throw new Error(
              `recordRefund must not write "${table}" directly: the refund and the order move together`,
            )
          closed.push({ payload, filters })
          return chain
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value])
          return chain
        },
        is: (column: string, value: unknown) => {
          filters.push([column, value])
          return chain
        },
        maybeSingle: async () => ({
          data: { payment_ref: 'tx_1' },
          error: null,
        }),
        then: (resolve: (value: { error: null }) => unknown) =>
          resolve({ error: null }),
      }
      return chain
    },
  }
  return { admin, calls, closed }
}

let current: ReturnType<typeof fakeAdmin>

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => current.admin,
}))

function order(overrides: Partial<RefundOrder> = {}): RefundOrder {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    store_id: '22222222-2222-4222-8222-222222222222',
    total: 42500,
    status: 'delivered',
    payment_status: 'paid',
    payment_method: 'wompi',
    ...overrides,
  }
}

const INPUT = {
  reason: 'customer_request',
  method: 'cash',
  note: null,
} as const

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function record(overrides: Partial<RefundOrder> = {}, by?: 'admin') {
  const { recordRefund } = await import('@/lib/refunds/record')
  return recordRefund({
    order: order(overrides),
    input: { ...INPUT },
    issuedBy: '33333333-3333-4333-8333-333333333333',
    actor: by ?? 'merchant',
  })
}

describe('recordRefund', () => {
  it('writes the refund and moves the order in one atomic call', async () => {
    current = fakeAdmin({ data: 'ok' })

    expect(await record()).toEqual({ ok: true })
    expect(current.calls).toEqual([
      {
        name: 'record_refund',
        args: {
          p_order_id: '11111111-1111-4111-8111-111111111111',
          p_expected_payment_status: 'paid',
          p_amount: 42500,
          p_reason: 'customer_request',
          p_method: 'cash',
          p_note: null,
          p_issued_by: '33333333-3333-4333-8333-333333333333',
        },
      },
    ])
  })

  it('takes the refunded charge, and only that one, out of the admin queue', async () => {
    current = fakeAdmin({ data: 'ok' })
    await record({ status: 'cancelled' }, 'admin')
    expect(current.closed).toEqual([
      {
        payload: { applied_at: expect.any(String) },
        filters: [
          ['order_id', '11111111-1111-4111-8111-111111111111'],
          ['event_id', 'tx_1'],
          ['applied_at', null],
        ],
      },
    ])
  })

  it('never lets a merchant close what Cerquita owes the customer', async () => {
    current = fakeAdmin({ data: 'ok' })
    const owed = { status: 'cancelled', payment_method: 'wompi' } as const
    expect(await record(owed)).toEqual({
      ok: false,
      error: 'Cerquita devuelve el dinero de este pedido.',
    })
    expect(current.calls).toEqual([])
    expect(await record()).toEqual({ ok: true })
    expect(current.closed).toEqual([])
  })

  it('leaves the queue alone when the refund was not recorded', async () => {
    current = fakeAdmin({ data: 'status_changed' })
    await record()
    expect(current.closed).toEqual([])
  })

  it('pins the status the decision was made against', async () => {
    // FINDING 3's other half: the transaction refuses unless the order still
    // holds this status, so a plan decided on a stale read is never applied.
    // A delivered cash order is the one case still `pending` when refunded,
    // and only the platform records cash refunds.
    current = fakeAdmin({ data: 'ok' })
    const { recordRefund } = await import('@/lib/refunds/record')
    await recordRefund({
      order: order({ payment_status: 'pending', payment_method: 'cash' }),
      input: { ...INPUT },
      issuedBy: '33333333-3333-4333-8333-333333333333',
      actor: 'admin',
    })
    expect(current.calls[0].args.p_expected_payment_status).toBe('pending')
  })

  it('asks the person to look again when the order moved underneath them', async () => {
    current = fakeAdmin({ data: 'status_changed' })

    expect(await record()).toEqual({
      ok: false,
      error: REFUND_REJECTION_MESSAGES.status_changed,
    })
  })

  it('reports a second refund as already refunded', async () => {
    current = fakeAdmin({ data: 'already_refunded' })

    expect(await record()).toEqual({
      ok: false,
      error: REFUND_REJECTION_MESSAGES.already_refunded,
    })
  })

  it('treats a vanished order as not refundable', async () => {
    current = fakeAdmin({ data: 'order_not_found' })

    expect(await record()).toEqual({
      ok: false,
      error: REFUND_REJECTION_MESSAGES.not_refundable,
    })
  })

  it('fails closed on a transport error rather than reporting success', async () => {
    current = fakeAdmin({ error: { message: 'connection reset' } })

    const result = await record()

    expect(result.ok).toBe(false)
  })

  it('never reaches the database for a merchant refund on a cash order', async () => {
    current = fakeAdmin({ data: 'ok' })

    expect(
      await record({ payment_status: 'pending', payment_method: 'cash' }),
    ).toEqual({
      ok: false,
      error: REFUND_REJECTION_MESSAGES.cash_admin_only,
    })
    expect(current.calls).toEqual([])
  })

  it('records the same cash refund when the platform issues it', async () => {
    current = fakeAdmin({ data: 'ok' })
    const { recordRefund } = await import('@/lib/refunds/record')

    const result = await recordRefund({
      order: order({ payment_status: 'pending', payment_method: 'cash' }),
      input: { ...INPUT },
      issuedBy: '33333333-3333-4333-8333-333333333333',
      actor: 'admin',
    })

    expect(result).toEqual({ ok: true })
    expect(current.calls).toHaveLength(1)
  })

  it('refuses an unrefundable order before reaching the database', async () => {
    current = fakeAdmin({ data: 'ok' })

    expect(await record({ payment_status: 'refunded' })).toEqual({
      ok: false,
      error: REFUND_REJECTION_MESSAGES.already_refunded,
    })
    expect(current.calls).toEqual([])
  })
})
