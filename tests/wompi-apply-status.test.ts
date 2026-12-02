import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyGatewayStatus } from '@/lib/payments/wompi/apply-status'
import type { Database } from '@/types/database'

interface Written {
  payload: Record<string, unknown>
  value: string
}

/**
 * Minimal service-role client: records the update and its filters, and
 * answers `error`, or no row when another writer got there first (`raced`).
 */
function fakeAdmin(
  error: { message: string } | null = null,
  { raced = false }: { raced?: boolean } = {},
) {
  const writes: Written[] = []
  const filters: [string, unknown][] = []
  const admin = {
    from() {
      return {
        update(payload: Record<string, unknown>) {
          const chain = {
            eq: (column: string, value: string) => {
              filters.push([column, value])
              if (column === 'id') writes.push({ payload, value })
              return chain
            },
            select: async () => ({
              data: error || raced ? [] : [{ id: 'order-1' }],
              error,
            }),
          }
          return chain
        },
      }
    },
  }
  return {
    admin: admin as unknown as SupabaseClient<Database>,
    writes,
    filters,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('applyGatewayStatus', () => {
  it('stores an approved payment without touching the order status', async () => {
    const { admin, writes } = fakeAdmin()
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'pending', payment_status: 'pending' },
      'paid',
    )
    expect(result).toEqual({
      outcome: 'applied',
      reopened: false,
      newlyPaid: true,
    })
    expect(writes).toEqual([
      { payload: { payment_status: 'paid' }, value: 'order-1' },
    ])
  })

  it('writes only over the payment status it read', async () => {
    const { admin, filters } = fakeAdmin()
    await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'pending', payment_status: 'pending' },
      'paid',
    )
    expect(filters).toEqual([
      ['id', 'order-1'],
      ['payment_status', 'pending'],
    ])
  })

  it('lets the first of two racing writers win, so the merchant hears once', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { admin } = fakeAdmin(null, { raced: true })
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'pending', payment_status: 'pending' },
      'paid',
    )
    expect(result).toEqual({ outcome: 'skipped' })
  })

  it('does not announce a payment that was already confirmed', async () => {
    const { admin } = fakeAdmin()
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'pending', payment_status: 'paid' },
      'paid',
    )
    expect(result).toEqual({
      outcome: 'applied',
      reopened: false,
      newlyPaid: false,
    })
  })

  it('reopens an auto-cancelled order when a late approval arrives', async () => {
    const { admin, writes } = fakeAdmin()
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'cancelled', payment_status: 'failed' },
      'paid',
    )
    expect(result).toEqual({
      outcome: 'applied',
      reopened: true,
      newlyPaid: true,
    })
    expect(writes).toEqual([
      {
        payload: { payment_status: 'paid', status: 'pending' },
        value: 'order-1',
      },
    ])
  })

  it('leaves a delivered order alone when the payment is approved', async () => {
    const { admin, writes } = fakeAdmin()
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'delivered', payment_status: 'pending' },
      'paid',
    )
    // Not waiting for the restaurant any more: nobody to tell.
    expect(result).toEqual({
      outcome: 'applied',
      reopened: false,
      newlyPaid: false,
    })
    expect(writes).toEqual([
      { payload: { payment_status: 'paid' }, value: 'order-1' },
    ])
  })

  it('reports write_failed rather than a silent no-reopen when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin } = fakeAdmin({ message: 'permission denied' })
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'cancelled', payment_status: 'failed' },
      'paid',
    )
    expect(result).toEqual({ outcome: 'write_failed' })
  })

  it('cancels a still-pending order when the payment failed', async () => {
    const { admin, writes } = fakeAdmin()
    await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'pending', payment_status: 'pending' },
      'failed',
    )
    expect(writes).toEqual([
      {
        payload: { payment_status: 'failed', status: 'cancelled' },
        value: 'order-1',
      },
    ])
  })

  it('does not re-cancel an order that already moved past pending', async () => {
    const { admin, writes } = fakeAdmin()
    await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'accepted', payment_status: 'pending' },
      'failed',
    )
    expect(writes).toEqual([
      { payload: { payment_status: 'failed' }, value: 'order-1' },
    ])
  })

  it('skips a forbidden transition and never writes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin, writes } = fakeAdmin()
    const result = await applyGatewayStatus(
      admin,
      { id: 'order-1', status: 'delivered', payment_status: 'paid' },
      'failed',
    )
    expect(result).toEqual({ outcome: 'skipped' })
    expect(writes).toEqual([])
    expect(log).toHaveBeenCalled()
  })

  it('logs a database error without throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = { message: 'permission denied' }
    const { admin } = fakeAdmin(error)
    await expect(
      applyGatewayStatus(
        admin,
        { id: 'order-1', status: 'pending', payment_status: 'pending' },
        'paid',
      ),
    ).resolves.toEqual({ outcome: 'write_failed' })
    const record = JSON.parse(log.mock.calls[0]?.[0] as string) as {
      event: string
      error?: { message?: string }
    }
    expect(record.event).toBe('payments.gateway_status.write_failed')
    expect(record.error?.message).toBe(error.message)
  })
})
