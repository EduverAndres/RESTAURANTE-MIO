import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WompiEvent } from '@/lib/payments/wompi/signature'
import { handleWompiEvent } from '@/lib/payments/wompi/webhook'
import { newOrderMessage } from '@/lib/push/messages'
import {
  FakePaymentsDb,
  ORDER_ID,
  REFERENCE,
  STORE_ID,
  orderRow,
} from './helpers/fake-payments-db'

const push = vi.hoisted(() => ({
  sendPushToStoreOwner: vi.fn(async (): Promise<void> => {}),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/push/send', () => push)
vi.mock('@/lib/notifications/send', () => ({ notify: vi.fn() }))

function buildEvent(
  overrides: {
    eventName?: string
    status?: string
    reference?: string
    amountInCents?: number
  } = {},
): WompiEvent {
  return {
    event: overrides.eventName ?? 'transaction.updated',
    environment: 'test',
    timestamp: 1700000000,
    sent_at: '2026-09-12T00:00:00.000Z',
    signature: { properties: ['transaction.id'], checksum: 'ignored' },
    data: {
      transaction: {
        id: 'tx_1',
        status: overrides.status ?? 'APPROVED',
        reference: overrides.reference ?? REFERENCE,
        amount_in_cents: overrides.amountInCents ?? 4900000,
        payment_method_type: 'CARD',
        customer_email: 'ana@example.com',
      },
    },
  }
}

let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  push.sendPushToStoreOwner.mockClear()
})

describe('handleWompiEvent', () => {
  it('ignores events other than transaction.updated', async () => {
    const db = new FakePaymentsDb(orderRow())
    expect(
      await handleWompiEvent(
        db.client,
        buildEvent({ eventName: 'nequi_token.updated' }),
      ),
    ).toEqual({ outcome: 'ignored' })
    expect(db.events).toEqual([])
  })

  it('stores the event, marks the order paid and stamps the event', async () => {
    const db = new FakePaymentsDb(orderRow())
    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'applied',
      reopened: false,
    })
    // The restaurant hears about an online order once it is paid, not before.
    expect(push.sendPushToStoreOwner).toHaveBeenCalledWith(
      STORE_ID,
      newOrderMessage('A1B2', 'La Parrilla'),
    )
    expect(db.events).toEqual([
      expect.objectContaining({
        provider: 'wompi',
        event_id: 'tx_1',
        reference: REFERENCE,
        status: 'APPROVED',
        amount_in_cents: 4900000,
        order_id: ORDER_ID,
        applied_at: expect.any(String),
      }),
    ])
    expect(db.order.payment_status).toBe('paid')
  })

  it('cancels a pending order on a declined transaction', async () => {
    const db = new FakePaymentsDb(orderRow())
    await handleWompiEvent(db.client, buildEvent({ status: 'DECLINED' }))
    expect(db.orderWrites).toEqual([
      { payment_status: 'failed', status: 'cancelled' },
    ])
  })

  it('reopens an auto-cancelled order on a late approval and notifies the merchant', async () => {
    const db = new FakePaymentsDb(
      orderRow({ status: 'cancelled', payment_status: 'failed' }),
    )
    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'applied',
      reopened: true,
    })
    expect(push.sendPushToStoreOwner).toHaveBeenCalledTimes(1)
  })

  it('reports a duplicate when the stored event was already applied', async () => {
    const db = new FakePaymentsDb(orderRow())
    await handleWompiEvent(db.client, buildEvent())
    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'duplicate',
    })
    expect(db.orderWrites).toHaveLength(1)
  })

  it('leaves the event unapplied when the order update fails, and heals it on the replay', async () => {
    const db = new FakePaymentsDb(orderRow())
    db.failOnce('orders', 'update')
    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'apply_failed',
    })
    expect(db.events[0].applied_at).toBeNull()
    expect(log).toHaveBeenCalled()

    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'applied',
      reopened: false,
    })
    expect(db.order.payment_status).toBe('paid')
    expect(db.events[0].applied_at).toEqual(expect.any(String))
  })

  it('reports store_failed when the event cannot be persisted for any other reason', async () => {
    const db = new FakePaymentsDb(orderRow())
    db.failOnce('payment_events', 'insert')
    expect(await handleWompiEvent(db.client, buildEvent())).toEqual({
      outcome: 'store_failed',
    })
    expect(db.orderWrites).toEqual([])
    expect(log).toHaveBeenCalled()
  })

  it.each([REFERENCE, 'ord_not-a-uuid', 'somebody-else'])(
    'stores an event for no order of ours (%s) for review',
    async (reference) => {
      const db = new FakePaymentsDb()
      expect(
        await handleWompiEvent(db.client, buildEvent({ reference })),
      ).toEqual({ outcome: 'order_not_found' })
      // `order_id` is a foreign key: an id that matches nothing would be
      // refused and the event would never be stored.
      expect(db.events).toEqual([
        expect.objectContaining({ order_id: null, applied_at: null }),
      ])
    },
  )

  it('reports amount_mismatch and never touches the order on a wrong amount', async () => {
    const db = new FakePaymentsDb(orderRow())
    expect(
      await handleWompiEvent(db.client, buildEvent({ amountInCents: 1 })),
    ).toEqual({ outcome: 'amount_mismatch' })
    expect(db.orderWrites).toEqual([])
    expect(db.events[0].applied_at).toBeNull()
    expect(log).toHaveBeenCalled()
  })

  it('never downgrades a paid order when a stale PENDING delivery follows the APPROVED one', async () => {
    const db = new FakePaymentsDb(orderRow())
    await handleWompiEvent(db.client, buildEvent())
    await handleWompiEvent(db.client, buildEvent({ status: 'PENDING' }))
    // Different status, so a different row; the charge must survive.
    expect(db.events).toHaveLength(2)
    expect(db.order.payment_status).toBe('paid')
    expect(db.orderWrites).toHaveLength(1)
  })
})
