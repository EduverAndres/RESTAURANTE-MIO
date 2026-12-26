// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { mercadopagoProvider } from '@/lib/payments/providers/mercadopago'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env.server', () => ({
  serverEnv: {
    MERCADOPAGO_ACCESS_TOKEN: 'test-token',
    MERCADOPAGO_PUBLIC_KEY: 'test-key',
  },
  mercadopagoConfigured: () => true,
}))
vi.mock('@/lib/site-url', () => ({ absoluteUrl: (path: string) => path }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('gives up on a gateway that never answers, as a failed payment', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let expire = () => {}
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controller = new AbortController()
    expire = () => controller.abort(new Error('timeout'))
    return controller.signal
  })
  vi.stubGlobal(
    'fetch',
    (_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () =>
          reject(init.signal!.reason),
        )
        expire()
      }),
  )

  const result = await mercadopagoProvider.createPayment({
    orderId: 'o1',
    shortCode: 'K7Q2',
    amount: 20000,
    currency: 'COP',
    customer: { id: 'u1', email: null, name: null },
    returnUrl: '/orders/o1',
  })
  expect(result).toMatchObject({ status: 'failed', reference: 'K7Q2' })
  expect(result).not.toHaveProperty('redirectUrl')
  // Well under the minute after which a retry closes the attempt.
  expect(timeout.mock.calls[0]?.[0]).toBeLessThanOrEqual(15_000)
})

it('closes the payment link when the hour to pay ends', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T03:30:00.250Z') })
  const fetchMock = vi.fn(async (_: string, init: RequestInit) =>
    Response.json({ init_point: init.method }),
  )
  vi.stubGlobal('fetch', fetchMock)
  await mercadopagoProvider.createPayment({ customer: {} } as never)
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
    expires: true,
    expiration_date_to: '2026-12-24T23:30:00.250-05:00',
  })
})

it('answers "not read" when a payment lookup runs out of time', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
  // Out of time before the answer, and then halfway through its body.
  for (const answered of [false, true]) {
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      if (!answered) init.signal?.throwIfAborted()
      const json = async () => init.signal?.throwIfAborted() ?? {}
      return { ok: true, json }
    })
    const result = await mercadopagoProvider.verifyPayment('900')
    // Pending without an amount is what makes the webhook answer 500.
    expect(result).toMatchObject({ status: 'pending', reference: '900' })
    expect(result.message).toBe('No se pudo verificar el pago')
  }
  expect(AbortSignal.timeout).toHaveBeenCalledWith(6000)
})
