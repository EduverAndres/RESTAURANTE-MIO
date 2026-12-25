// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCOP } from '@/lib/format'
import type { OutgoingNotification } from '@/lib/notifications/messages'

vi.mock('server-only', () => ({}))

// ---------------------------------------------------------------------------
// A database small enough to read: the payouts written so far, the first
// settleable order, and what generate_payouts promises (one row per store and
// period, nothing on a repeat, a refusal when a week cannot be closed).
// ---------------------------------------------------------------------------
interface Row {
  id: string
  store_id: string
  net: number
  period_start: string
  period_end: string
  carried_into_payout_id: string | null
}

let payouts: Row[]
let firstOrder: string | null
/** Net per store that every closed week writes. */
let nets: Record<string, number>
/** Weeks before this day have nothing to settle, so they write no row. */
let salesFrom: string
let failOn: Record<string, { code?: string; message: string }>
let loadError: { message: string } | null
let rpcCalls: string[]
let orderFilters: string[]
let sent: {
  to: unknown
  message: OutgoingNotification
  options?: { email?: boolean }
}[]

function rpc(name: string, args: Record<string, string>) {
  expect(name).toBe('generate_payouts')
  const start = args.p_period_start
  const end = args.p_period_end
  rpcCalls.push(`${start}/${end}`)
  const error = failOn[start]
  if (error) return Promise.resolve({ data: null, error })
  let created = 0
  let skipped = 0
  for (const [store_id, net] of Object.entries(start < salesFrom ? {} : nets)) {
    const exists = payouts.some(
      (row) => row.store_id === store_id && row.period_start === start,
    )
    if (exists) {
      skipped += 1
      continue
    }
    created += 1
    const id = `${store_id}-${start}`
    let carried = 0
    for (const row of payouts) {
      if (row.store_id !== store_id || row.net >= 0) continue
      if (row.carried_into_payout_id) continue
      row.carried_into_payout_id = id
      carried += row.net
    }
    payouts.push({
      id,
      store_id,
      net: net + carried,
      period_start: start,
      period_end: end,
      carried_into_payout_id: null,
    })
  }
  return Promise.resolve({
    data: [
      {
        payouts_created: created,
        payouts_skipped: skipped,
        refunds_reversed: 0,
        refunds_resolved: 0,
      },
    ],
    error: null,
  })
}

function from(table: string) {
  let starts: string[] | null = null
  let openOnly = false
  const note = (...parts: unknown[]) => {
    if (table === 'orders') orderFilters.push(parts.join(' '))
    return chain
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    eq: (...args: unknown[]) => note('eq', ...args),
    neq: (...args: unknown[]) => note('neq', ...args),
    or: (...args: unknown[]) => note('or', ...args),
    not: (...args: unknown[]) => note('not', ...args),
    in: (_column: string, values: string[]) => {
      starts = values
      return chain
    },
    is: () => {
      openOnly = true
      return chain
    },
    maybeSingle: async () => {
      if (table === 'orders') {
        return {
          data: firstOrder ? { delivered_at: firstOrder } : null,
          error: null,
        }
      }
      const ends = payouts.map((row) => row.period_end).sort()
      return {
        data: ends.length > 0 ? { period_end: ends[ends.length - 1] } : null,
        error: null,
      }
    },
    range: async (first: number, last: number) => ({
      data: loadError
        ? null
        : payouts
            .filter((row) => starts?.includes(row.period_start))
            .filter((row) => !openOnly || row.carried_into_payout_id === null)
            .slice(first, last + 1),
      error: loadError,
    }),
  }
  return chain
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc, from }),
}))
vi.mock('@/lib/notifications/send', () => ({
  notify: async (
    to: unknown,
    message: OutgoingNotification,
    options?: { email?: boolean },
  ) => {
    sent.push({ to, message, options })
  },
}))

const { closeFinishedWeeks, finishedWeeks, MAX_WEEKS_PER_RUN } =
  await import('@/lib/payouts/weekly-close')
const { logger } = await import('@/lib/log/logger')

/** An instant written as the wall clock in Bogotá. */
const bogota = (local: string) => new Date(`${local}-05:00`)
/** Monday 21 December 2026, 02:00: when the server runs the close. */
const MONDAY = bogota('2026-12-21T02:00:00')

const closed = (start: string, end: string, net = 1000): Row => ({
  id: `old-${start}`,
  store_id: 'store-1',
  net,
  period_start: start,
  period_end: end,
  carried_into_payout_id: null,
})
const ownerNotices = () =>
  sent.filter((item) => 'storeOwner' in (item.to as object))
const adminReports = () =>
  sent.filter((item) => 'admins' in (item.to as object))

beforeEach(() => {
  payouts = []
  firstOrder = null
  nets = { 'store-1': 1000 }
  salesFrom = ''
  failOn = {}
  loadError = null
  rpcCalls = []
  orderFilters = []
  sent = []
  vi.restoreAllMocks()
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(logger, level).mockImplementation(() => {})
  }
})

describe('finishedWeeks', () => {
  it('keeps a week open until Sunday is over in Bogotá', () => {
    expect(finishedWeeks('2026-12-14', bogota('2026-12-20T23:59:59'))).toEqual(
      [],
    )
    expect(finishedWeeks('2026-12-14', bogota('2026-12-21T00:00:00'))).toEqual([
      { start: '2026-12-14', end: '2026-12-20' },
    ])
  })

  it('finishes the week an old month period cut, so no day is lost', () => {
    // November ended on a Monday: the next period is Tuesday to Sunday.
    expect(finishedWeeks('2026-12-01', bogota('2026-12-14T02:00:00'))).toEqual([
      { start: '2026-12-01', end: '2026-12-06' },
      { start: '2026-12-07', end: '2026-12-13' },
    ])
  })
})

describe('closeFinishedWeeks', () => {
  it('closes every missing week, oldest first', async () => {
    payouts = [closed('2026-11-23', '2026-11-29')]

    const run = await closeFinishedWeeks(MONDAY)

    expect(rpcCalls).toEqual([
      '2026-11-30/2026-12-06',
      '2026-12-07/2026-12-13',
      '2026-12-14/2026-12-20',
    ])
    expect(run).toEqual({
      weeks: 3,
      created: 3,
      skipped: 0,
      failures: 0,
      conflict: false,
    })
  })

  it('starts at the week of the first settleable order when nothing was ever closed', async () => {
    // Sunday 23:59 in Bogotá is already Monday in UTC.
    firstOrder = bogota('2026-12-13T23:59:00').toISOString()

    await closeFinishedWeeks(MONDAY)

    expect(rpcCalls[0]).toBe('2026-12-07/2026-12-13')
    expect(orderFilters).toEqual([
      'eq status delivered',
      'neq payment_status refunded',
      'or payment_status.eq.paid,payment_method.eq.cash',
      'not delivered_at is ',
    ])
  })

  it('does nothing, silently, when there is nothing to close', async () => {
    expect((await closeFinishedWeeks(MONDAY)).weeks).toBe(0)
    payouts = [closed('2026-12-14', '2026-12-20')]
    expect((await closeFinishedWeeks(MONDAY)).weeks).toBe(0)

    expect(rpcCalls).toEqual([])
    expect(sent).toEqual([])
  })

  it('stops at the first failure and tells the admins', async () => {
    payouts = [closed('2026-11-23', '2026-11-29')]
    failOn = { '2026-12-07': { message: 'deadlock detected' } }

    const run = await closeFinishedWeeks(MONDAY)

    expect(rpcCalls).toEqual(['2026-11-30/2026-12-06', '2026-12-07/2026-12-13'])
    expect(run).toMatchObject({ weeks: 1, failures: 1, conflict: false })
    expect(adminReports()).toHaveLength(1)
    expect(adminReports()[0].message.title).toMatch(/fallas/)
  })

  it('recognises the refusal of the database', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    failOn = { '2026-12-14': { code: 'CQ001', message: 'overlaps' } }

    expect(await closeFinishedWeeks(MONDAY)).toMatchObject({
      failures: 1,
      conflict: true,
    })
  })

  it('changes nothing and notifies nobody the second time', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]

    await closeFinishedWeeks(MONDAY)
    const rows = payouts.length
    expect(ownerNotices()).toHaveLength(1)
    expect(adminReports()).toHaveLength(1)

    await closeFinishedWeeks(MONDAY)
    expect(payouts).toHaveLength(rows)
    expect(sent).toHaveLength(2)
  })

  it('sends one notice per payout when two runs overlap', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]

    await Promise.all([closeFinishedWeeks(MONDAY), closeFinishedWeeks(MONDAY)])

    expect(payouts).toHaveLength(3)
    const bodies = ownerNotices().map((item) => item.message.body)
    expect(bodies).toHaveLength(2)
    expect(new Set(bodies).size).toBe(2)
    expect(adminReports().length).toBeLessThanOrEqual(2)
  })

  it('reaches a week with sales after more empty weeks than the cap', async () => {
    payouts = [closed('2026-08-03', '2026-08-09')]
    salesFrom = '2026-12-14'

    expect(await closeFinishedWeeks(MONDAY)).toMatchObject({
      weeks: 1,
      created: 1,
      failures: 0,
    })
    expect(rpcCalls.length).toBeGreaterThan(MAX_WEEKS_PER_RUN)
  })

  it('caps the weeks of one run and says so in the log', async () => {
    payouts = [closed('2026-01-05', '2026-01-11')]

    await closeFinishedWeeks(MONDAY)

    expect(rpcCalls).toHaveLength(MAX_WEEKS_PER_RUN)
    expect(rpcCalls[0]).toBe('2026-01-12/2026-01-18')
    expect(logger.warn).toHaveBeenCalledWith(
      'payouts.weekly_close.capped',
      expect.anything(),
    )
  })

  it('reports what is owed each way once, counting a carried debt once', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]
    nets = { 'store-1': 50_000, 'store-2': -3_000 }

    await closeFinishedWeeks(MONDAY)

    expect(adminReports()).toHaveLength(1)
    const { message, options } = adminReports()[0]
    expect(message.body).toContain('2 tiendas')
    // Two weeks of 50.000 each; the first debt lives inside the second.
    expect(message.body).toContain(formatCOP(100_000))
    expect(message.body).toContain(formatCOP(6_000))
    expect(message.url).toBe('/admin/payouts')
    expect(options).toEqual({ email: true })
    expect(
      ownerNotices().filter(
        (item) => (item.to as { storeOwner: string }).storeOwner === 'store-2',
      ),
    ).toHaveLength(1)
  })

  it('writes a side with nothing owed as a plain zero', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await closeFinishedWeeks(MONDAY)
    expect(adminReports()[0].message.body).toBe(
      `1 tienda liquidada. Por transferir a las tiendas: ${formatCOP(1000)}. Por cobrar a las tiendas: ${formatCOP(0)}.`,
    )
  })

  it('tells the admins when the payouts exist but could not be announced', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    loadError = { message: 'timeout' }

    expect(await closeFinishedWeeks(MONDAY)).toMatchObject({
      created: 1,
      failures: 1,
    })
    expect(ownerNotices()).toEqual([])
    expect(adminReports()).toHaveLength(1)
  })
})
