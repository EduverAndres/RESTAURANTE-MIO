// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const env: { RESEND_API_KEY?: string } = {}
vi.mock('@/lib/env.server', () => ({ serverEnv: env }))
vi.mock('@/lib/site-url', () => ({
  absoluteUrl: (path: string) => `https://sitio.test${path}`,
}))

const { emailUsers } = await import('@/lib/notifications/email')
const fetchMock = vi.fn()
const admin = {
  auth: {
    admin: {
      getUserById: async (id: string) => ({
        data: { user: { email: id === 'phone-only' ? '' : `${id}@a.test` } },
        error: null,
      }),
    },
  },
} as unknown as Parameters<typeof emailUsers>[0]
const message = {
  kind: 'payout',
  title: 'Nueva liquidación',
  body: 'Cerquita te debe $ 1.000.',
  url: '/dashboard/payouts',
} as const

/** Runs without waiting for the real pause between tries. */
async function run(ids: string[]): Promise<number> {
  vi.useFakeTimers()
  try {
    const result = emailUsers(admin, ids, message)
    await vi.runAllTimersAsync()
    return await result
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(() => {
  env.RESEND_API_KEY = 're_test'
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 })
  vi.stubGlobal('fetch', fetchMock)
  for (const level of ['info', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
})

describe('emailUsers', () => {
  it('sends the same words with a link, one email per person', async () => {
    expect(
      await emailUsers(admin, ['ana', 'phone-only', 'luis'], message),
    ).toBe(0)

    const sent = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(sent.map((mail) => mail.to)).toEqual(['ana@a.test', 'luis@a.test'])
    expect(sent[0]).toMatchObject({
      subject: message.title,
      text: `${message.body}\n\nVer el detalle: https://sitio.test/dashboard/payouts`,
    })
  })

  it('sends nothing without a key', async () => {
    delete env.RESEND_API_KEY
    expect(await emailUsers(admin, ['ana'], message)).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  const answers = [
    ['a 429', () => Promise.resolve({ ok: false, status: 429 })],
    ['a 503', () => Promise.resolve({ ok: false, status: 503 })],
    ['a timeout', () => Promise.reject(new Error('timeout'))],
  ] as const

  it.each(answers)(
    'tries once more after %s, as the same email',
    async (_, answer) => {
      fetchMock.mockImplementationOnce(answer)

      expect(await run(['ana'])).toBe(0)

      const keys = fetchMock.mock.calls.map(
        ([, init]) => init.headers['Idempotency-Key'],
      )
      expect(keys).toHaveLength(2)
      expect(keys[0]).toBeTruthy()
      // Resend drops the repeat if the first one did go out.
      expect(keys[1]).toBe(keys[0])
    },
  )

  it('counts who was left without email and goes on with the next', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'))
    fetchMock.mockRejectedValueOnce(new Error('network'))

    expect(await run(['ana', 'luis'])).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not insist when Resend refuses the email itself', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422 })
    expect(await run(['ana'])).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
