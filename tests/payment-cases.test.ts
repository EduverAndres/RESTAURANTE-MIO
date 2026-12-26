// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeAbandonedPayments } from '@/lib/payments/abandoned'
import { reconcileMercadoPagoPayment } from '@/lib/payments/mercadopago/reconcile'
import type { PaymentResult } from '@/lib/payments/types'
import {
  classifyUnappliedEvent,
  isActionableUnappliedReason,
} from '@/lib/payments/unapplied-events'
import type { WompiTransactionData } from '@/lib/payments/wompi/provider'
import { reconcileWompiTransaction } from '@/lib/payments/wompi/reconcile'
import type { WompiEvent } from '@/lib/payments/wompi/signature'
import { handleWompiEvent } from '@/lib/payments/wompi/webhook'
import type { OrderStatus, PaymentStatus } from '@/types/app'
import {
  CREDIT_ID,
  CUSTOMER_ID,
  FakePaymentsDb,
  ORDER_ID,
  REFERENCE,
  minutesAgo,
  orderRow,
} from './helpers/fake-payments-db'

// What must hold before online payments are switched on: nobody pays for food
// that never comes, nobody cooks food nobody waits for, and no charge is ever
// lost without a person being told.

const state = vi.hoisted(() => ({
  admin: null as unknown,
  push: vi.fn(async (): Promise<void> => {}),
  notify: vi.fn(async (): Promise<void> => {}),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({
  after: (task: () => unknown) => void task(),
}))
vi.mock('@/lib/env.server', () => ({
  serverEnv: {},
  wompiConfigured: () => true,
  mercadopagoConfigured: () => true,
}))
vi.mock('@/lib/site-url', () => ({
  siteUrl: () => 'https://tienda.app',
  absoluteUrl: (path: string) => `https://tienda.app${path}`,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.admin,
}))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: state.push }))
vi.mock('@/lib/notifications/send', () => ({ notify: state.notify }))

function setup(...orders: Record<string, unknown>[]) {
  const db = new FakePaymentsDb(...orders)
  state.admin = db.client
  return db
}

function transaction(
  id: string,
  status = 'APPROVED',
  amount = 4_900_000,
): WompiTransactionData {
  return {
    id,
    status,
    reference: REFERENCE,
    amount_in_cents: amount,
    currency: 'COP',
  }
}

function deliver(db: FakePaymentsDb, id = 'tx_1', status = 'APPROVED', at = 1) {
  const event: WompiEvent = {
    event: 'transaction.updated',
    environment: 'test',
    timestamp: at,
    signature: { properties: [], checksum: '' },
    data: { transaction: transaction(id, status) },
  }
  return handleWompiEvent(db.client, event)
}

function mpPayment(overrides: Partial<PaymentResult> = {}): PaymentResult {
  return {
    status: 'paid',
    reference: 'A1B2',
    amountCents: 4_900_000,
    ...overrides,
  }
}

function reconcileMp(id: string, overrides: Partial<PaymentResult> = {}) {
  return reconcileMercadoPagoPayment(ORDER_ID, id, {
    verifyPayment: async () => mpPayment(overrides),
  })
}

/** What the admin queue says about each event still waiting for somebody. */
function queue(db: FakePaymentsDb): string[] {
  return db.events
    .filter((event) => event.applied_at === null)
    .map((event) =>
      classifyUnappliedEvent({
        event_id: String(event.event_id),
        gateway_status: String(event.status),
        amount_in_cents: event.amount_in_cents as number,
        order: {
          status: db.order.status as OrderStatus,
          payment_status: db.order.payment_status as PaymentStatus,
          payment_ref: db.order.payment_ref as string,
          total: Number(db.order.total),
        },
      }),
    )
}

let errors: ReturnType<typeof vi.spyOn>
function reported(event: string): number {
  return errors.mock.calls.filter((call: unknown[]) =>
    String(call[0]).includes(`"${event}"`),
  ).length
}

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  state.push.mockClear()
  state.notify.mockClear()
})

describe('case 1: which cancelled orders a late approval reopens', () => {
  it('reopens the order its own declined payment cancelled', async () => {
    const db = setup(orderRow())
    await deliver(db, 'tx_1', 'DECLINED')
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'failed',
    })

    const outcome = await deliver(db, 'tx_2')

    expect(outcome).toMatchObject({ outcome: 'applied', reopened: true })
    expect(db.order).toMatchObject({
      status: 'pending',
      payment_status: 'paid',
      payment_ref: 'tx_2',
    })
    expect(queue(db)).toEqual([])
    expect(state.push).toHaveBeenCalledTimes(1)
  })

  it('never reopens an order a person cancelled', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    await deliver(db)
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'paid',
    })
    expect(state.push).not.toHaveBeenCalled()
  })

  it('still knows a person cancelled it after a declined attempt', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    await deliver(db, 'tx_1', 'DECLINED')
    await deliver(db, 'tx_2')
    expect(db.order.status).toBe('cancelled')
  })

  it('still reopens when a PENDING notice lands between the two attempts', async () => {
    const db = setup(
      orderRow({ status: 'cancelled', payment_status: 'failed' }),
    )
    await deliver(db, 'tx_2', 'PENDING')
    await deliver(db, 'tx_2')
    expect(db.order.status).toBe('pending')
  })

  it('keeps the cancellation when the customer cancels between the read and the write', async () => {
    const db = setup(orderRow())
    db.before('orders', 'update', () => {
      db.order.status = 'cancelled'
    })
    const outcome = await deliver(db)
    expect(outcome).toEqual({ outcome: 'refund_due' })
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'paid',
    })
  })

  const DECLINED = { status: 'cancelled', payment_status: 'failed' }

  it('does not reopen an order paid long after it was placed', async () => {
    const db = setup(orderRow({ ...DECLINED, created_at: minutesAgo(61) }))
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(db.order.status).toBe('cancelled')
  })

  it.each([
    ['closed', { is_open: false }],
    ['suspended', { status: 'suspended' }],
  ])('does not reopen when the restaurant is %s', async (_name, store) => {
    const db = setup(orderRow(DECLINED))
    Object.assign(db.tables.stores[0], store)
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(db.order.status).toBe('cancelled')
  })

  it('does not reopen when the customer already ordered again there', async () => {
    const db = setup(
      orderRow(DECLINED),
      orderRow({ id: 'newer', created_at: minutesAgo(1) }),
    )
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(db.order.status).toBe('cancelled')
  })

  it('does not send a forgotten order to the kitchen hours later', async () => {
    const db = setup(orderRow({ created_at: minutesAgo(180) }))
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'paid',
    })
    expect(state.push).not.toHaveBeenCalled()
  })

  it.each([175, 90])('judges notices by approval, %i min ago', async (ago) => {
    const status = ago === 175 ? 'pending' : 'cancelled'
    const approvedAt = Date.now() - ago * 60_000
    const late = { created_at: minutesAgo(180) }
    const db = setup(orderRow(late))
    await deliver(db, 'tx_1', 'APPROVED', approvedAt / 1000)
    expect(db.order).toMatchObject({ status, payment_status: 'paid' })
    const mp = setup(orderRow({ ...late, payment_method: 'mercadopago' }))
    const payment = mpPayment()
    await reconcileMercadoPagoPayment(ORDER_ID, '900', {
      verifyPayment: async () => payment,
      findPayments: async () => [{ id: '900', payment, approvedAt }],
    })
    expect(mp.order).toMatchObject({ status, payment_status: 'paid' })
  })

  it('accepts a late payment for an order scheduled for later', async () => {
    const inTwoHours = Math.ceil(Date.now() / 60_000 + 120) * 60_000
    const db = setup(
      orderRow({
        created_at: minutesAgo(180),
        estimated_at: new Date(inTwoHours).toISOString(),
      }),
    )
    expect(await deliver(db)).toMatchObject({ outcome: 'applied' })
    expect(db.order.status).toBe('pending')
  })

  it('asks for a retry instead of guessing when it cannot check', async () => {
    const db = setup(orderRow(DECLINED))
    // The order was read; the look for a newer one is what fails.
    db.before('payment_events', 'insert', () => db.failOnce('orders', 'select'))
    expect(await deliver(db)).toEqual({ outcome: 'apply_failed' })
    expect(db.order.payment_status).toBe('failed')
  })
})

describe('case 2: money taken for an order that stays cancelled', () => {
  it('is paid, queued to be refunded, reported and told to the customer', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(queue(db)).toEqual(['refund_due'])
    expect(isActionableUnappliedReason('refund_due')).toBe(true)
    expect(reported('payments.settle.refund_due')).toBe(1)
    expect(state.notify).toHaveBeenCalledTimes(1)
    expect(state.notify).toHaveBeenCalledWith(
      { userIds: [CUSTOMER_ID] },
      expect.objectContaining({ kind: 'order_update' }),
    )
  })

  it('stays queued on a redelivery, and tells the customer once', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    await deliver(db)
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(queue(db)).toEqual(['refund_due'])
    expect(state.notify).toHaveBeenCalledTimes(1)
  })

  it('leaves the queue when the gateway reports the money went back', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    await deliver(db)
    await deliver(db, 'tx_1', 'VOIDED')
    expect(db.order.payment_status).toBe('refunded')
    expect(queue(db)).toEqual([])
  })

  it('does the same for Mercado Pago', async () => {
    const db = setup(
      orderRow({ status: 'cancelled', payment_method: 'mercadopago' }),
    )
    await reconcileMp('900')
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'paid',
      payment_ref: '900',
    })
    expect(queue(db)).toEqual(['refund_due'])
  })

  it('is queued too when only the return page saw the payment', async () => {
    const db = setup(orderRow({ status: 'cancelled' }))
    await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction: async () => transaction('tx_1'),
    })
    expect(queue(db)).toEqual(['refund_due'])
  })
})

describe('case 3: two charges for one order', () => {
  it('keeps the second charge visible and the order paid', async () => {
    const db = setup(orderRow())
    await deliver(db, 'tx_1')
    expect(await deliver(db, 'tx_2')).toEqual({ outcome: 'extra_charge' })
    expect(db.order).toMatchObject({
      status: 'pending',
      payment_status: 'paid',
      payment_ref: 'tx_1',
    })
    expect(queue(db)).toEqual(['charged_twice'])
    expect(isActionableUnappliedReason('charged_twice')).toBe(true)
    expect(reported('payments.settle.extra_charge')).toBe(1)
    expect(state.push).toHaveBeenCalledTimes(1)
  })

  it('shrugs off a repeated delivery of the same transaction', async () => {
    const db = setup(orderRow())
    await deliver(db, 'tx_1')
    expect(await deliver(db, 'tx_1')).toEqual({ outcome: 'duplicate' })
    expect(queue(db)).toEqual([])
    expect(errors).not.toHaveBeenCalled()
  })

  it('recognises its own charge when the first delivery died before the stamp', async () => {
    const db = setup(orderRow())
    db.failOnce('payment_events', 'update')
    await deliver(db, 'tx_1')
    await deliver(db, 'tx_2')
    await deliver(db, 'tx_1')
    expect(queue(db)).toEqual(['charged_twice'])
    expect(db.events.find((event) => event.applied_at === null)?.event_id).toBe(
      'tx_2',
    )
  })

  it('flags exactly one of two different charges racing each other', async () => {
    const db = setup(orderRow())
    const outcomes = await Promise.all([
      deliver(db, 'tx_1'),
      deliver(db, 'tx_2'),
    ])
    expect(outcomes.map((result) => result.outcome).sort()).toEqual([
      'applied',
      'extra_charge',
    ])
    expect(queue(db)).toEqual(['charged_twice'])
    expect(state.push).toHaveBeenCalledTimes(1)
  })

  it('announces once when the webhook and the return page race', async () => {
    const db = setup(orderRow())
    await Promise.all([
      deliver(db, 'tx_1'),
      reconcileWompiTransaction(ORDER_ID, 'tx_1', {
        fetchTransaction: async () => transaction('tx_1'),
      }),
    ])
    expect(state.push).toHaveBeenCalledTimes(1)
    expect(queue(db)).toEqual([])
    expect(db.orderWrites).toHaveLength(1)
  })

  it('refunding the extra charge clears it and leaves the order paid', async () => {
    const db = setup(orderRow())
    await deliver(db, 'tx_1')
    await deliver(db, 'tx_2')
    await deliver(db, 'tx_2', 'VOIDED')
    expect(db.order.payment_status).toBe('paid')
    expect(queue(db)).toEqual([])
  })

  it('knows the only charge of an order paid before its id was kept', async () => {
    const db = setup(orderRow({ payment_status: 'paid' }))
    db.failOnce('payment_events', 'update')
    expect(await deliver(db)).toMatchObject({ outcome: 'applied' })
    expect(queue(db)).toEqual(['apply_pending'])
    await deliver(db, 'tx_1', 'VOIDED')
    expect(db.order.payment_status).toBe('refunded')
  })

  it('works for Mercado Pago, whose payments left no trace before', async () => {
    const db = setup(orderRow({ payment_method: 'mercadopago' }))
    await reconcileMp('900')
    await reconcileMp('900')
    expect(queue(db)).toEqual([])
    await reconcileMp('901')
    expect(db.order.payment_ref).toBe('900')
    expect(queue(db)).toEqual(['charged_twice'])
    await reconcileMp('901', { status: 'refunded' })
    expect(db.order.payment_status).toBe('paid')
    expect(queue(db)).toEqual([])
  })
})

describe('case 4: a charge on a refunded order', () => {
  const REFUNDED = { payment_status: 'refunded', payment_ref: 'tx_1' }

  it('stays visible and never turns the order paid again', async () => {
    const db = setup(orderRow(REFUNDED))
    expect(await deliver(db, 'tx_2')).toEqual({ outcome: 'extra_charge' })
    expect(db.order.payment_status).toBe('refunded')
    expect(queue(db)).toEqual(['charged_twice'])
    expect(reported('payments.settle.extra_charge')).toBe(1)
  })

  it('ignores a late notice of the charge that was refunded', async () => {
    const db = setup(orderRow(REFUNDED))
    await deliver(db, 'tx_1')
    expect(db.order.payment_status).toBe('refunded')
    expect(queue(db)).toEqual([])
  })
})

describe('case 5: an outage is not a missing order', () => {
  it('asks Wompi to retry when the order cannot be read', async () => {
    const db = setup(orderRow())
    db.failOnce('orders', 'select')
    expect(await deliver(db)).toEqual({ outcome: 'store_failed' })
    expect(await deliver(db)).toMatchObject({ outcome: 'applied' })
  })

  it('asks Wompi to retry when the stored event cannot be read back', async () => {
    const db = setup(orderRow())
    db.failOnce('orders', 'update')
    expect(await deliver(db)).toEqual({ outcome: 'apply_failed' })
    db.failOnce('payment_events', 'select')
    expect(await deliver(db)).toEqual({ outcome: 'store_failed' })
    expect(await deliver(db)).toMatchObject({ outcome: 'applied' })
  })

  it('tells the Mercado Pago webhook to retry as well', async () => {
    const db = setup(orderRow({ payment_method: 'mercadopago' }))
    db.failOnce('orders', 'select')
    expect(await reconcileMp('900')).toMatchObject({ writeFailed: true })
    db.failOnce('payment_events', 'insert')
    expect(await reconcileMp('900')).toMatchObject({ writeFailed: true })
    expect(await reconcileMp('900')).toEqual({ paymentStatus: 'paid' })
  })
})

describe('case 7: online payments nobody finished', () => {
  const old = (overrides = {}) =>
    orderRow({ created_at: minutesAgo(90), ...overrides })
  const sweep = (found: WompiTransactionData[] | null) =>
    closeAbandonedPayments({ findWompi: async () => found })

  it('cancels an order the gateway knows nothing about, and says so', async () => {
    const db = setup(old())
    expect(await sweep([])).toMatchObject({ checked: 1, cancelled: 1 })
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'failed',
    })
    expect(state.notify).toHaveBeenCalledTimes(1)
    expect(state.notify).toHaveBeenCalledWith(
      { userIds: [CUSTOMER_ID] },
      expect.objectContaining({
        body: expect.stringContaining('No se hizo ningún cobro'),
      }),
    )
  })

  it('cancels when every attempt was declined', async () => {
    const db = setup(old())
    await sweep([transaction('tx_1', 'DECLINED'), transaction('tx_2', 'ERROR')])
    expect(db.order.status).toBe('cancelled')
  })

  it('does nothing when the gateway cannot be reached', async () => {
    const db = setup(old())
    expect(await sweep(null)).toMatchObject({ cancelled: 0, unknown: 1 })
    expect(db.orderWrites).toEqual([])
    expect(state.notify).not.toHaveBeenCalled()
  })

  it('does nothing when the lookup throws', async () => {
    const db = setup(old())
    await closeAbandonedPayments({
      findWompi: async () => {
        throw new Error('socket hang up')
      },
    })
    expect(db.orderWrites).toEqual([])
  })

  it('waits while an attempt is still being processed', async () => {
    const db = setup(old())
    await sweep([
      transaction('tx_1', 'DECLINED'),
      transaction('tx_2', 'PENDING'),
    ])
    expect(db.orderWrites).toEqual([])
  })

  it('records a charge whose notice never arrived, never cancelling it as unpaid', async () => {
    const db = setup(old())
    await sweep([transaction('tx_1')])
    expect(db.order).toMatchObject({
      status: 'cancelled',
      payment_status: 'paid',
    })
    expect(queue(db)).toEqual(['refund_due'])
  })

  it('does not call a charge for another amount "no charge"', async () => {
    const db = setup(old())
    await sweep([transaction('tx_1', 'APPROVED', 100)])
    expect(db.orderWrites).toEqual([])
    expect(queue(db)).toEqual(['amount_mismatch'])
  })

  it('leaves recent, paid, accepted and cash orders alone', async () => {
    const db = setup(
      orderRow({ created_at: minutesAgo(59) }),
      old({ id: 'b', payment_status: 'paid' }),
      old({ id: 'c', status: 'accepted' }),
      old({ id: 'd', payment_method: 'cash' }),
    )
    expect(await sweep([])).toMatchObject({ checked: 0 })
    expect(db.orderWrites).toEqual([])
  })

  it('cancels and notifies once when two copies run together', async () => {
    const db = setup(old())
    await Promise.all([sweep([]), sweep([])])
    expect(db.orderWrites).toHaveLength(1)
    expect(state.notify).toHaveBeenCalledTimes(1)
  })

  it('lets a payment that lands during the sweep win', async () => {
    const db = setup(old())
    db.before('orders', 'update', () => {
      Object.assign(db.order, { payment_status: 'paid', payment_ref: 'tx_9' })
    })
    expect(await sweep([])).toMatchObject({ cancelled: 0 })
    expect(db.order.payment_status).toBe('paid')
    expect(state.notify).not.toHaveBeenCalled()
  })

  it('gets past any number of orders the gateway never resolves', async () => {
    setup(...Array.from({ length: 61 }, (_, n) => old({ id: `${n}` })))
    const findWompi = async (reference: string) =>
      reference === 'ord_60' ? [] : [transaction('tx_1', 'PENDING')]
    const result = await closeAbandonedPayments({ findWompi })
    expect(result).toMatchObject({ checked: 61, cancelled: 1, left: 60 })
  })

  it('never announces a cancellation of an order that moved on', async () => {
    const db = setup(old())
    db.before('orders', 'update', () => {
      db.order.status = 'accepted'
    })
    expect(await sweep([])).toMatchObject({ cancelled: 0, left: 1 })
    expect(state.notify).not.toHaveBeenCalled()
  })

  it('asks Mercado Pago by the order code and reads every payment', async () => {
    const db = setup(old({ payment_method: 'mercadopago' }))
    const findMercadoPago = vi.fn(async () => [
      { id: '900', payment: mpPayment({ status: 'failed' }) },
    ])
    await closeAbandonedPayments({ findMercadoPago })
    expect(findMercadoPago).toHaveBeenCalledWith('A1B2')
    expect(db.order.status).toBe('cancelled')
  })
})

describe('case 8: the referral credit moves exactly once', () => {
  function withCredit(order: Record<string, unknown>, usedBy: string | null) {
    const db = setup(orderRow({ credit_id: CREDIT_ID, ...order }))
    db.tables.customer_credits.push({ id: CREDIT_ID, used_order_id: usedBy })
    return db
  }
  const holder = (db: FakePaymentsDb) =>
    db.tables.customer_credits[0].used_order_id
  const DECLINED = { status: 'cancelled', payment_status: 'failed' }

  it('takes the credit back when the order reopens', async () => {
    const db = withCredit({}, ORDER_ID)
    await deliver(db, 'tx_1', 'DECLINED')
    expect(holder(db)).toBeNull()
    await deliver(db, 'tx_2')
    expect(db.order.status).toBe('pending')
    expect(holder(db)).toBe(ORDER_ID)
  })

  it('does not reopen when the credit paid for another order meanwhile', async () => {
    const db = withCredit(DECLINED, 'another-order')
    expect(await deliver(db)).toEqual({ outcome: 'refund_due' })
    expect(db.order.status).toBe('cancelled')
    expect(holder(db)).toBe('another-order')
  })

  it('leaves the credit free when the order stays cancelled', async () => {
    const db = withCredit(DECLINED, null)
    db.tables.stores[0].is_open = false
    await deliver(db)
    expect(holder(db)).toBeNull()
  })

  it('gives back a credit taken by a reopening that never landed', async () => {
    const db = withCredit(DECLINED, null)
    db.failOnce('orders', 'update')
    expect(await deliver(db)).toEqual({ outcome: 'apply_failed' })
    db.tables.stores[0].is_open = false
    await deliver(db)
    expect(db.order.status).toBe('cancelled')
    expect(holder(db)).toBeNull()
  })

  it('keeps it taken once when two writers reopen the same order', async () => {
    const db = withCredit(DECLINED, null)
    await Promise.all([deliver(db, 'tx_1'), deliver(db, 'tx_2')])
    expect(db.order.status).toBe('pending')
    expect(holder(db)).toBe(ORDER_ID)
    expect(queue(db)).toEqual(['charged_twice'])
  })

  it('gives it back when the sweep cancels the order', async () => {
    const db = withCredit({ created_at: minutesAgo(90) }, ORDER_ID)
    await closeAbandonedPayments({ findWompi: async () => [] })
    expect(holder(db)).toBeNull()
  })
})
