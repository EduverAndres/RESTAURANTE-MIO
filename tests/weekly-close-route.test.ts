// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const SECRET = 'a'.repeat(32)
const env: { CRON_SECRET?: string } = {}
const close = vi.fn()

vi.mock('@/lib/env.server', () => ({ serverEnv: env }))
vi.mock('@/lib/payouts/weekly-close', () => ({ closeFinishedWeeks: close }))

const { POST } = await import('@/app/api/cron/weekly-close/route')

const RUN = { weeks: 1, created: 2, skipped: 0, failures: 0, conflict: false }
const call = (authorization?: string) =>
  POST(
    new Request('http://127.0.0.1:3000/api/cron/weekly-close', {
      method: 'POST',
      headers: authorization ? { authorization } : {},
    }),
  )

beforeEach(() => {
  env.CRON_SECRET = SECRET
  close.mockReset().mockResolvedValue(RUN)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('POST /api/cron/weekly-close', () => {
  it('closes the weeks and answers with counts only', async () => {
    const response = await call(`Bearer ${SECRET}`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      weeks: 1,
      created: 2,
      skipped: 0,
      failures: 0,
    })
  })

  it('answers 500 when a week could not be closed, so the script fails', async () => {
    close.mockResolvedValue({ ...RUN, failures: 1 })
    expect((await call(`Bearer ${SECRET}`)).status).toBe(500)
  })

  const refused: [string, string | undefined, string | undefined][] = [
    ['no header', SECRET, undefined],
    ['a wrong secret', SECRET, `Bearer ${'b'.repeat(32)}`],
    ['a prefix of the secret', SECRET, `Bearer ${'a'.repeat(31)}`],
    ['the secret without Bearer', SECRET, SECRET],
    ['no secret configured', undefined, 'Bearer undefined'],
    ['a short secret', 'a'.repeat(31), `Bearer ${'a'.repeat(31)}`],
  ]
  it.each(refused)('refuses %s without details', async (_, secret, header) => {
    env.CRON_SECRET = secret

    const response = await call(header)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
    expect(close).not.toHaveBeenCalled()
  })
})
