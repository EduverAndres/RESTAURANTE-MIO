// @vitest-environment node
import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/webhooks/mercadopago/route'
import { fetchMercadoPagoPayments } from '@/lib/payments/mercadopago/search'
import type { PaymentResult } from '@/lib/payments/types'
import { FakePaymentsDb, orderRow } from './helpers/fake-payments-db'

const SECRET = 'webhook-secret'
const state = vi.hoisted(() => ({
  admin: null as unknown,
  env: {
    MERCADOPAGO_WEBHOOK_SECRET: 'webhook-secret',
    MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-live',
  },
  verifyPayment: vi.fn<(id: string) => Promise<PaymentResult>>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => void task(),
}))
vi.mock('@/lib/env.server', () => ({
  serverEnv: state.env,
  mercadopagoConfigured: () => true,
}))
vi.mock('@/lib/payments/providers/mercadopago', () => ({
  mercadopagoProvider: { verifyPayment: state.verifyPayment },
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.admin,
}))
vi.mock('@/lib/push/send', () => ({ sendPushToStoreOwner: vi.fn() }))
vi.mock('@/lib/notifications/send', () => ({ notify: vi.fn() }))

const APPROVED: PaymentResult = {
  status: 'paid',
  reference: 'A1B2',
  amountCents: 4_900_000,
}

function post(body: Record<string, unknown> = {}) {
  const v1 = createHmac('sha256', SECRET)
    .update('id:900;request-id:req-1;ts:1704908010;')
    .digest('hex')
  return POST(
    new NextRequest('http://localhost/api/webhooks/mercadopago?data.id=900', {
      method: 'POST',
      headers: {
        'x-signature': `ts=1704908010,v1=${v1}`,
        'x-request-id': 'req-1',
      },
      body: JSON.stringify({
        type: 'payment',
        live_mode: true,
        data: { id: '900' },
        ...body,
      }),
    }),
  )
}

let db: FakePaymentsDb

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.env.MERCADOPAGO_ACCESS_TOKEN = 'APP_USR-live'
  state.verifyPayment.mockReset().mockResolvedValue(APPROVED)
  db = new FakePaymentsDb(orderRow({ payment_method: 'mercadopago' }))
  state.admin = db.client
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/webhooks/mercadopago', () => {
  it('pays the order of an approved payment', async () => {
    expect((await post()).status).toBe(200)
    expect(db.order.payment_status).toBe('paid')
  })

  // Case 5.
  it('answers 500 when the payment could not be read from Mercado Pago', async () => {
    state.verifyPayment.mockResolvedValue({
      status: 'pending',
      reference: '900',
    })
    expect((await post()).status).toBe(500)
  })

  it('answers 500 when either read of the order fails', async () => {
    db.failOnce('orders', 'select')
    expect((await post()).status).toBe(500)
    db.before('orders', 'select', () =>
      // The route found the order; the settlement cannot read it.
      queueMicrotask(() => db.failOnce('orders', 'select')),
    )
    expect((await post()).status).toBe(500)
    expect((await post()).status).toBe(200)
    expect(db.order.payment_status).toBe('paid')
  })

  // Case 6.
  it('refuses a sandbox notice on a live deployment', async () => {
    const response = await post({ live_mode: false })
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid signature',
    })
    expect(state.verifyPayment).not.toHaveBeenCalled()
  })

  it('accepts a sandbox notice when the token is a test one', async () => {
    state.env.MERCADOPAGO_ACCESS_TOKEN = 'TEST-token'
    expect((await post({ live_mode: false })).status).toBe(200)
    expect(db.order.payment_status).toBe('paid')
  })
})

describe('fetchMercadoPagoPayments', () => {
  const search = (body: unknown, status = 200) =>
    fetchMercadoPagoPayments(
      'A1B2',
      async () => new Response(JSON.stringify(body), { status }),
    )

  it('reads every payment found, or none when nobody paid', async () => {
    const hit = { id: 900, external_reference: 'A1B2', date_approved: '1970' }
    const found = [{ id: '900', payment: APPROVED, approvedAt: 0 }]
    expect(await search({ results: [hit] })).toEqual(found)
    expect(await search({ results: [] })).toEqual([])
  })

  it('keeps the approval time of a paid one when another was not read', async () => {
    const approved = '2026-12-26T10:00:00.000-05:00'
    const hit = (id: number) => ({ id, external_reference: 'A1B2' })
    state.verifyPayment.mockImplementation(async (id) =>
      id === '901' ? { status: 'pending', reference: '901' } : APPROVED,
    )
    // Without it a payment made in time counts as late and the order is cancelled.
    const found = await search({
      results: [{ ...hit(900), date_approved: approved }, hit(901)],
    })
    expect(found?.[0]?.approvedAt).toBe(Date.parse(approved))
    expect(found?.[1]?.payment.status).toBe('pending')
  })

  it('never reads a doubtful answer as "nobody paid"', async () => {
    expect(await search({}, 500)).toBeNull()
    expect(await search({})).toBeNull()
    expect(
      await search({ results: [{ id: 1, external_reference: 'ZZZZ' }] }),
    ).toBeNull()
    expect(
      await fetchMercadoPagoPayments('A1B2', async () => {
        throw new Error('down')
      }),
    ).toBeNull()
  })
})
