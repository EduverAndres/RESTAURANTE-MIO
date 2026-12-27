// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCOP } from '@/lib/format'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/auth', () => ({
  requireRole: async () => ({ user: { id: 'admin-1' }, role: 'admin' }),
}))
const notify = vi.fn(async (..._args: unknown[]) => ({
  delivered: true,
  emailsFailed: 0,
}))
vi.mock('@/lib/notifications/send', () => ({ notify }))

let updates: { table: string; values: Record<string, unknown> }[]
/** What the filters see. */
let row: Record<string, unknown>
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      let found = true
      const only = (test: boolean) => {
        found &&= test
        return chain
      }
      const chain = {
        update: (values: Record<string, unknown>) => {
          updates.push({ table, values })
          return chain
        },
        eq: (column: string, value: unknown) => only(row[column] === value),
        is: (column: string, value: unknown) => only(row[column] === value),
        neq: (column: string, value: unknown) => only(row[column] !== value),
        gt: (column: string, value: number) =>
          only(Number(row[column]) > value),
        select: async () => ({
          data: [
            {
              id: ID,
              store_id: 'store-1',
              courier_id: 'courier-1',
              net: row.net,
              period_start: '2026-12-14',
              period_end: '2026-12-20',
            },
          ].filter(() => found),
          error: null,
        }),
      }
      return chain
    },
  }),
}))

const { markPayoutPaid, markCourierPayoutPaid } =
  await import('@/app/admin/actions')

const ID = '6f1c2b8e-3d4a-4e5f-9a0b-1c2d3e4f5a6b'
const PAYMENT = { method: 'nequi', reference: '  M1234567 ' } as const

beforeEach(() => {
  updates = []
  row = { id: ID, status: 'pending', carried_into_payout_id: null, net: 12e4 }
  notify.mockClear()
})

describe.each([
  ['payouts', markPayoutPaid],
  ['courier_payouts', markCourierPayoutPaid],
])('marking a row of %s paid', (table, markPaid) => {
  it('keeps how it was paid, the reference and who recorded it', async () => {
    expect(await markPaid(ID, PAYMENT)).toEqual({ ok: true })
    expect(updates).toEqual([
      {
        table,
        values: {
          status: 'paid',
          paid_at: expect.any(String),
          paid_method: 'nequi',
          paid_reference: 'M1234567',
          paid_by: 'admin-1',
        },
      },
    ])
  })

  it('tells the person where to look for the money', async () => {
    await markPaid(ID, PAYMENT)
    const body = (notify.mock.calls[0][1] as { body: string }).body
    expect(body).toContain(`Te pagamos ${formatCOP(120_000)}`)
    expect(body).toContain('Nequi, referencia M1234567.')
  })

  it.each([{ status: 'paid' }, { carried_into_payout_id: 'x' }, { net: 0 }])(
    'refuses a row with nothing left to pay: %o',
    async (closed) => {
      Object.assign(row, closed)
      expect((await markPaid(ID, PAYMENT)).ok).toBe(false)
      expect(notify).not.toHaveBeenCalled()
    },
  )

  const invalid: [string, { method: string; reference: string }][] = [
    ['a blank reference', { method: 'nequi', reference: '   ' }],
    ['an unknown method', { method: 'cheque', reference: '123' }],
    ['an endless reference', { method: 'cash', reference: 'x'.repeat(81) }],
  ]
  it.each(invalid)('refuses %s without touching the row', async (_, input) => {
    const result = await markPaid(ID, input as unknown as typeof PAYMENT)
    expect(result.ok).toBe(false)
    expect(updates).toEqual([])
  })
})

it('records what a store paid Cerquita without claiming we paid them', async () => {
  row.net = -8_000
  expect(await markPayoutPaid(ID, PAYMENT)).toEqual({ ok: true })
  const { body } = notify.mock.calls[0][1] as { body: string }
  expect(body).toContain('lo que debías a Cerquita')
  expect(body).not.toMatch(/te pagamos|transfer/i)
})
