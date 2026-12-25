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
