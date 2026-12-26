import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyGatewayStatus,
  type GatewayOrder,
} from '@/lib/payments/wompi/apply-status'
import type { PaymentStatus } from '@/types/app'
import { FakePaymentsDb, orderRow } from './helpers/fake-payments-db'

/** The row as stored and the snapshot the caller read before deciding. */
function setup(overrides: Record<string, unknown> = {}) {
  const db = new FakePaymentsDb(orderRow(overrides))
  const snapshot = {
    ...db.order,
    stores: db.tables.stores[0],
  } as unknown as GatewayOrder
  const apply = (to: PaymentStatus, transactionId: string | null = 'tx_1') =>
    applyGatewayStatus(db.client, snapshot, to, transactionId)
  return { db, apply }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('applyGatewayStatus', () => {
  it('stores an approved payment without touching the order status', async () => {
    const { db, apply } = setup()
    expect(await apply('paid')).toEqual({
      outcome: 'applied',
      reopened: false,
      newlyPaid: true,
    })
    expect(db.orderWrites).toEqual([
      { payment_status: 'paid', payment_ref: 'tx_1' },
    ])
  })

  it('decides again when another writer moved the order after the read', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { db, apply } = setup()
    // The same charge got there first: nothing left to write or announce.
    Object.assign(db.order, { payment_status: 'paid', payment_ref: 'tx_1' })
    expect(await apply('paid')).toEqual({ outcome: 'skipped' })
    expect(db.orderWrites).toEqual([])
  })

  it('gives up as a failed write when it keeps losing the race', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, apply } = setup()
    const flip = () => {
      db.order.status = db.order.status === 'accepted' ? 'pending' : 'accepted'
    }
    for (let i = 0; i < 3; i++) db.before('orders', 'update', flip)
    expect(await apply('paid')).toEqual({ outcome: 'write_failed' })
  })

  it('does not announce a payment that was already confirmed', async () => {
    const { db, apply } = setup({
      payment_status: 'paid',
      payment_ref: 'tx_1',
    })
    expect(await apply('paid')).toEqual({ outcome: 'skipped' })
    expect(db.orderWrites).toEqual([])
  })

  it('reopens an auto-cancelled order when a late approval arrives', async () => {
    const { db, apply } = setup({
      status: 'cancelled',
      payment_status: 'failed',
    })
    expect(await apply('paid')).toEqual({
      outcome: 'applied',
      reopened: true,
      newlyPaid: true,
    })
    expect(db.orderWrites).toEqual([
      { payment_status: 'paid', payment_ref: 'tx_1', status: 'pending' },
    ])
  })

  it('leaves a delivered order alone when the payment is approved', async () => {
    const { db, apply } = setup({ status: 'delivered' })
    // Not waiting for the restaurant any more: nobody to tell.
    expect(await apply('paid')).toEqual({
      outcome: 'applied',
      reopened: false,
      newlyPaid: false,
    })
    expect(db.order.status).toBe('delivered')
  })

  it('reports write_failed rather than a silent no-reopen when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, apply } = setup({
      status: 'cancelled',
      payment_status: 'failed',
    })
    db.failOnce('orders', 'update')
    expect(await apply('paid')).toEqual({ outcome: 'write_failed' })
  })

  it('cancels a still-pending order when the payment failed', async () => {
    const { db, apply } = setup()
    await apply('failed')
    expect(db.orderWrites).toEqual([
      { payment_status: 'failed', status: 'cancelled' },
    ])
  })

  it('does not re-cancel an order that already moved past pending', async () => {
    const { db, apply } = setup({ status: 'accepted' })
    await apply('failed')
    expect(db.orderWrites).toEqual([{ payment_status: 'failed' }])
  })

  it('skips a forbidden transition and never writes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, apply } = setup({
      status: 'delivered',
      payment_status: 'paid',
      payment_ref: 'tx_1',
    })
    expect(await apply('failed')).toEqual({ outcome: 'skipped' })
    expect(db.orderWrites).toEqual([])
    expect(log).toHaveBeenCalled()
  })

  it('logs a database error without throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, apply } = setup()
    db.failOnce('orders', 'update')
    await expect(apply('paid')).resolves.toEqual({ outcome: 'write_failed' })
    const record = JSON.parse(log.mock.calls[0]?.[0] as string) as {
      event: string
      error?: { message?: string }
    }
    expect(record.event).toBe('payments.gateway_status.write_failed')
    expect(record.error?.message).toBe('outage')
  })
})
