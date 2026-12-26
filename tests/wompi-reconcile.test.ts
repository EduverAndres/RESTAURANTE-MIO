import { afterEach, describe, expect, it, vi } from 'vitest'
import { reconcileWompiTransaction } from '@/lib/payments/wompi/reconcile'
import { newOrderMessage } from '@/lib/push/messages'
import {
  FakePaymentsDb,
  ORDER_ID,
  REFERENCE,
  STORE_ID,
  orderRow,
} from './helpers/fake-payments-db'

const state = vi.hoisted(() => ({
  admin: null as unknown,
  sendPushToStoreOwner: vi.fn(async (): Promise<void> => {}),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({
  after: (callback: () => unknown) => {
    void callback()
  },
}))
vi.mock('@/lib/env.server', () => ({
  serverEnv: {},
  wompiConfigured: () => true,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.admin,
}))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('@/lib/push/send', () => ({
  sendPushToStoreOwner: state.sendPushToStoreOwner,
}))
vi.mock('@/lib/notifications/send', () => ({ notify: vi.fn() }))

function setup(overrides: Record<string, unknown> = {}) {
  const db = new FakePaymentsDb(orderRow(overrides))
  state.admin = db.client
  return db
}

function transaction(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tx_1',
    status: 'APPROVED',
    reference: REFERENCE,
    amount_in_cents: 4900000,
    currency: 'COP',
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  state.sendPushToStoreOwner.mockClear()
})

describe('reconcileWompiTransaction', () => {
  it('does not settle an order with a transaction for another amount', async () => {
    const db = setup()
    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction: async () => transaction({ amount_in_cents: 100000 }),
    })
    expect(result).toBeNull()
    expect(db.orderWrites).toEqual([])
  })

  it('applies paid on a matching approved transaction', async () => {
    const db = setup()
    const fetchTransaction = vi.fn(async () => transaction())

    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction,
    })

    expect(result).toEqual({ paymentStatus: 'paid' })
    expect(fetchTransaction).toHaveBeenCalledWith('tx_1')
    expect(db.orderWrites).toEqual([
      { payment_status: 'paid', payment_ref: 'tx_1' },
    ])
    // The confirmation is what tells the restaurant about the order.
    expect(state.sendPushToStoreOwner).toHaveBeenCalledTimes(1)
  })

  it('returns null and writes nothing on a reference mismatch', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = setup()
    const fetchTransaction = vi.fn(async () =>
      transaction({ reference: 'ord_someone-else' }),
    )

    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction,
    })

    expect(result).toBeNull()
    expect(db.orderWrites).toEqual([])
    expect(log).toHaveBeenCalled()
  })

  it('returns null and writes nothing when the gateway lookup fails', async () => {
    const db = setup()
    const fetchTransaction = vi.fn(async () => null)

    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction,
    })

    expect(result).toBeNull()
    expect(db.orderWrites).toEqual([])
  })

  it('skips orders that are not paid through Wompi', async () => {
    const db = setup({ payment_method: 'cash' })
    const fetchTransaction = vi.fn(async () => transaction())

    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction,
    })

    expect(result).toBeNull()
    expect(fetchTransaction).not.toHaveBeenCalled()
    expect(db.orderWrites).toEqual([])
  })

  it('reopens an auto-cancelled order and notifies the merchant on a late approval', async () => {
    const db = setup({ status: 'cancelled', payment_status: 'failed' })
    const fetchTransaction = vi.fn(async () => transaction())

    const result = await reconcileWompiTransaction(ORDER_ID, 'tx_1', {
      fetchTransaction,
    })

    expect(result).toEqual({ paymentStatus: 'paid' })
    expect(db.orderWrites).toEqual([
      { payment_status: 'paid', payment_ref: 'tx_1', status: 'pending' },
    ])
    expect(state.sendPushToStoreOwner).toHaveBeenCalledWith(
      STORE_ID,
      newOrderMessage('A1B2', 'La Parrilla'),
    )
  })
})
