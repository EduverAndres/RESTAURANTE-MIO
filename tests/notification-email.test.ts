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
    await emailUsers(admin, ['ana', 'phone-only', 'luis'], message)

    const sent = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(sent.map((mail) => mail.to)).toEqual(['ana@a.test', 'luis@a.test'])
    expect(sent[0]).toMatchObject({
      subject: message.title,
      text: `${message.body}\n\nVer el detalle: https://sitio.test/dashboard/payouts`,
    })
  })

  it('sends nothing without a key', async () => {
    delete env.RESEND_API_KEY
    await emailUsers(admin, ['ana'], message)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never throws, and one failure does not stop the next email', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'))
    await emailUsers(admin, ['ana', 'luis'], message)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
