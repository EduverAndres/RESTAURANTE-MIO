// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCOP } from '@/lib/format'
import type { OutgoingNotification } from '@/lib/notifications/messages'

vi.mock('server-only', () => ({}))
/** Work left for after the answer, run by `drain()`. */
let scheduled: (() => Promise<unknown>)[] = []
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => scheduled.push(task),
}))

// ---------------------------------------------------------------------------
// A database small enough to read. Queries filter, sort and limit for real, so
// a wrong direction or a missing filter shows. generate_payouts keeps what the
// SQL one promises: one row per store and period, nothing on a repeat, and
// CQ001 for a period that overlaps or precedes a payout.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
interface Payout extends Row {
  id: string
  store_id: string
  net: number
  status: string
  period_start: string
  period_end: string
  carried_into_payout_id: string | null
  announced_at: string | null
}

let payouts: Payout[]
let orders: Row[]
/** Net per store that every closed week writes. */
let nets: Record<string, number>
let emptyWeeks: string[]
let failOn: Record<string, { code?: string; message: string }>
/** Runs just before the week is closed: what another run does meanwhile. */
let meanwhile: Record<string, () => void>
let queryError: (table: string, updating: boolean) => boolean
let rpcCalls: string[]
let sent: {
  to: { storeOwner?: string; admins?: true }
  message: OutgoingNotification
  options?: { email?: boolean }
}[]
/** What notify() answers for each store; delivered unless said otherwise. */
let outcome: Record<string, { delivered: boolean; emailsFailed: number }>

function write(start: string, end: string) {
  let created = 0
  let skipped = 0
  if (emptyWeeks.includes(start)) return { created, skipped }
  for (const [store_id, net] of Object.entries(nets)) {
    if (
      payouts.some(
        (row) => row.store_id === store_id && row.period_start === start,
      )
    ) {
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
      status: 'pending',
      period_start: start,
      period_end: end,
      carried_into_payout_id: null,
      announced_at: null,
    })
  }
  return { created, skipped }
}

async function rpc(name: string, args: Record<string, string>) {
  expect(name).toBe('generate_payouts')
  const start = args.p_period_start
  const end = args.p_period_end
  rpcCalls.push(`${start}/${end}`)
  meanwhile[start]?.()
  if (failOn[start]) return { data: null, error: failOn[start] }
  const same = payouts.some(
    (row) => row.period_start === start && row.period_end === end,
  )
  if (!same && payouts.some((row) => row.period_end >= start)) {
    return { data: null, error: { code: 'CQ001', message: 'overlaps' } }
  }
  const { created, skipped } = write(start, end)
  return {
    data: [
      {
        payouts_created: created,
        payouts_skipped: skipped,
        refunds_reversed: 0,
        refunds_resolved: 0,
      },
    ],
    error: null,
  }
}

function from(table: string) {
  // Applied when the query runs, as the database does: an update sees what
  // another one changed after it was built.
  const steps: ((rows: Row[]) => Row[])[] = []
  let patch: Row | null = null
  const keep = (test: (row: Row) => boolean) => {
    steps.push((rows) => rows.filter(test))
    return chain
  }
  const answer = () => {
    if (queryError(table, patch !== null)) {
      return { data: null, error: { message: 'timeout' } }
    }
    const rows = steps.reduce<Row[]>(
      (left, step) => step(left),
      table === 'payouts' ? payouts : orders,
    )
    if (patch) for (const row of rows) Object.assign(row, patch)
    return { data: rows.map((row) => ({ ...row })), error: null }
  }
  const chain = {
    select: () => chain,
    update: (values: Row) => {
      patch = values
      return chain
    },
    eq: (column: string, value: unknown) =>
      keep((row) => row[column] === value),
    neq: (column: string, value: unknown) =>
      keep((row) => row[column] !== value),
    is: (column: string, value: unknown) =>
      keep((row) => row[column] === value),
    not: (column: string, _is: string, value: unknown) =>
      keep((row) => row[column] !== value),
    gte: (column: string, value: string) =>
      keep((row) => String(row[column]) >= value),
    or: (filter: string) => {
      const old = filter.split('announcing_at.is.null,announcing_at.lt.')[1]
      if (old) return keep((row) => String(row.announcing_at ?? '') < old)
      expect(filter).toBe('payment_status.eq.paid,payment_method.eq.cash')
      return keep(
        (row) => row.payment_status === 'paid' || row.payment_method === 'cash',
      )
    },
    order: (column: string, { ascending = true } = {}) => {
      steps.push((rows) =>
        [...rows].sort(
          (a, b) =>
            String(a[column]).localeCompare(String(b[column])) *
            (ascending ? 1 : -1),
        ),
      )
      return chain
    },
    limit: (count: number) => {
      steps.push((rows) => rows.slice(0, count))
      return chain
    },
    range: async (first: number, last: number) => {
      steps.push((rows) => rows.slice(first, last + 1))
      return answer()
    },
    maybeSingle: async () => {
      const { data, error } = answer()
      return { data: data?.[0] ?? null, error }
    },
    then: (resolve: (value: unknown) => void) => resolve(answer()),
  }
  return chain
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc, from }),
}))
vi.mock('@/lib/notifications/send', () => ({
  notify: async (
    to: { storeOwner?: string; admins?: true },
    message: OutgoingNotification,
    options?: { email?: boolean },
  ) => {
    sent.push({ to, message, options })
    return outcome[to.storeOwner ?? ''] ?? { delivered: true, emailsFailed: 0 }
  },
}))

const {
  closeFinishedWeeks,
  finishedWeeks,
  MAX_WEEKS_PER_RUN,
  weeklyCloseStatus,
} = await import('@/lib/payouts/weekly-close')
const { logger } = await import('@/lib/log/logger')

/** An instant written as the wall clock in Bogotá. */
const bogota = (local: string) => new Date(`${local}-05:00`)
/** Monday 21 December 2026, 02:00: when the server runs the close. */
const MONDAY = bogota('2026-12-21T02:00:00')

const closed = (start: string, end: string, net = 1000): Payout => ({
  id: `old-${start}`,
  store_id: 'store-1',
  net,
  status: 'pending',
  period_start: start,
  period_end: end,
  carried_into_payout_id: null,
  announced_at: '2026-01-01T00:00:00Z',
})
const sale = (local: string, extra: Row = {}): Row => ({
  delivered_at: bogota(local).toISOString(),
  status: 'delivered',
  payment_status: 'pending',
  payment_method: 'cash',
  ...extra,
})
const drain = async () => {
  for (const task of scheduled.splice(0)) await task()
}
/** The whole run: the close, then what it left for after the answer. */
const runClose = async (now = MONDAY) => {
  const run = await closeFinishedWeeks(now)
  await drain()
  return run
}
const ownerNotices = () => sent.filter((item) => item.to.storeOwner)
const adminReports = () => sent.filter((item) => item.to.admins)

beforeEach(() => {
  scheduled = []
  payouts = []
  orders = []
  nets = { 'store-1': 1000 }
  emptyWeeks = []
  failOn = {}
  meanwhile = {}
  queryError = () => false
  rpcCalls = []
  sent = []
  outcome = {}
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

describe('closeFinishedWeeks: which weeks', () => {
  it('closes every missing week, oldest first, after the latest payout', async () => {
    // Out of order on purpose: the latest one has to be looked for.
    payouts = [
      closed('2026-11-16', '2026-11-22'),
      closed('2026-11-23', '2026-11-29'),
      closed('2026-11-09', '2026-11-15'),
    ]

    const run = await runClose()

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

  it('starts at the week of the first sale that settles', async () => {
    orders = [
      sale('2026-12-16T12:00:00'),
      // Sunday 23:59 in Bogotá is already Monday in UTC.
      sale('2026-12-13T23:59:00'),
      sale('2026-11-04T12:00:00', { payment_status: 'refunded' }),
      sale('2026-11-05T12:00:00', { payment_method: 'wompi' }),
      sale('2026-11-06T12:00:00', { status: 'cancelled' }),
    ]

    await runClose()

    expect(rpcCalls).toEqual(['2026-12-07/2026-12-13', '2026-12-14/2026-12-20'])
  })

  it('waives the plan and ads fees of the weeks before the first sale', async () => {
    // No sale yet: nothing is closed, so nothing is charged...
    await runClose(bogota('2026-12-14T02:00:00'))
    expect(rpcCalls).toEqual([])

    // ...and the first sale does not bring those weeks back as a late bill.
    orders = [sale('2026-12-16T12:00:00')]
    await runClose()
    expect(rpcCalls).toEqual(['2026-12-14/2026-12-20'])
  })

  it('does nothing, silently, when there is nothing to close', async () => {
    payouts = [closed('2026-12-14', '2026-12-20')]
    expect((await runClose()).weeks).toBe(0)
    expect(rpcCalls).toEqual([])
    expect(sent).toEqual([])
  })

  it('caps the weeks of one run and says so in the log', async () => {
    payouts = [closed('2026-01-05', '2026-01-11')]
    await runClose()

    expect(rpcCalls).toHaveLength(MAX_WEEKS_PER_RUN)
    expect(rpcCalls[0]).toBe('2026-01-12/2026-01-18')
    expect(logger.warn).toHaveBeenCalledWith(
      'payouts.weekly_close.capped',
      expect.anything(),
    )
  })

  it('does not stall behind more empty weeks than the cap', async () => {
    payouts = [closed('2026-01-05', '2026-01-11')]
    emptyWeeks = finishedWeeks('2026-01-12', MONDAY)
      .slice(0, MAX_WEEKS_PER_RUN + 1)
      .map((week) => week.start)

    expect((await runClose()).weeks).toBe(MAX_WEEKS_PER_RUN)
  })
})

describe('closeFinishedWeeks: failures and races', () => {
  it('stops at the first failure', async () => {
    payouts = [closed('2026-11-23', '2026-11-29')]
    failOn = { '2026-12-07': { message: 'deadlock detected' } }

    const run = await runClose()

    expect(rpcCalls).toEqual(['2026-11-30/2026-12-06', '2026-12-07/2026-12-13'])
    expect(run).toMatchObject({ weeks: 1, failures: 1, conflict: false })
    const { title, body } = adminReports()[0].message
    expect(title).toMatch(/fallas/)
    expect(body).toMatch(/puede haber semanas sin cerrar/)
    expect(body).not.toMatch(/sin avisar/)
  })

  it('goes on from where another run got to, across an empty week', async () => {
    payouts = [closed('2026-11-23', '2026-11-29')]
    emptyWeeks = ['2026-11-30']
    // The other run found the same empty week and already closed the next one.
    meanwhile = { '2026-11-30': () => write('2026-12-07', '2026-12-13') }

    const run = await runClose()

    expect(rpcCalls).toEqual(['2026-11-30/2026-12-06', '2026-12-14/2026-12-20'])
    expect(run).toMatchObject({ weeks: 1, failures: 0, conflict: false })
  })

  it('ends quietly when the other run closed everything', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    emptyWeeks = ['2026-12-14']
    meanwhile = {
      '2026-12-14': () => payouts.push(closed('2026-12-15', '2026-12-20')),
    }
    expect(await runClose()).toMatchObject({ weeks: 0, failures: 0 })
  })

  it('reports a refusal that nothing explains', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    failOn = { '2026-12-14': { code: 'CQ001', message: 'overlaps' } }

    expect(await runClose()).toMatchObject({ failures: 1, conflict: true })
    expect(rpcCalls).toHaveLength(1)
  })
})

describe('closeFinishedWeeks: notices', () => {
  it('answers before it notifies anyone', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]

    await closeFinishedWeeks(MONDAY)
    expect(sent).toEqual([])

    await drain()
    expect(ownerNotices()).toHaveLength(1)
    expect(adminReports()).toHaveLength(1)
    expect(sent.every((item) => item.options?.email)).toBe(true)
  })

  it('changes nothing and notifies nobody the second time', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await runClose()
    const rows = payouts.length

    await runClose()
    expect(payouts).toHaveLength(rows)
    expect(sent).toHaveLength(2)
  })

  it('sends one notice per payout when two runs overlap', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]

    await Promise.all([closeFinishedWeeks(MONDAY), closeFinishedWeeks(MONDAY)])
    await Promise.all(scheduled.splice(0).map((task) => task()))

    expect(payouts).toHaveLength(3)
    const bodies = ownerNotices().map((item) => item.message.body)
    expect(bodies).toHaveLength(2)
    expect(new Set(bodies).size).toBe(2)
  })

  it.each([
    { announced_at: 'by another run' },
    { status: 'paid' },
    { carried_into_payout_id: 'later' },
  ])('leaves alone a payout that got %o since it was read', async (change) => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    nets = { 'store-1': 1000, 'store-2': 7000 }
    await closeFinishedWeeks(MONDAY)
    let reads = 0
    queryError = (_table, updating) => {
      // Right after the list is read, the other run takes store-2.
      if (!updating && ++reads === 1) {
        queueMicrotask(() => {
          const row = payouts.find((item) => item.store_id === 'store-2')
          if (row) Object.assign(row, change)
        })
      }
      return false
    }

    await drain()

    expect(ownerNotices().map((item) => item.to.storeOwner)).toEqual([
      'store-1',
    ])
    expect(adminReports()[0].message.body).toContain('1 tienda ')
    expect(adminReports()[0].message.body).not.toContain(formatCOP(8000))
  })

  it('sends on the next run the notices a dead process left', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await closeFinishedWeeks(MONDAY)
    scheduled = []

    const run = await runClose()

    expect(run).toMatchObject({ weeks: 0, created: 0, failures: 0 })
    expect(ownerNotices()).toHaveLength(1)
    expect(adminReports()).toHaveLength(1)
  })

  it('takes over a payout whose run died while announcing it', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await closeFinishedWeeks(MONDAY)
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString()
    // It may still be at work...
    payouts[1].announcing_at = minutesAgo(9)
    await drain()
    expect(sent).toEqual([])
    // ...but not after this long. Once told, never again.
    for (let run = 0; run < 2; run++) {
      payouts[1].announcing_at = minutesAgo(11)
      await runClose()
      expect(ownerNotices()).toHaveLength(1)
    }
  })

  it('tells the admins about unclosed weeks before the owners', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]
    failOn = { '2026-12-14': { message: 'deadlock detected' } }
    await runClose()
    const order = sent.map(({ to }) => (to.admins ? 'admins' : 'owner'))
    expect(order).toEqual(['admins', 'owner', 'admins'])
    expect(sent[0].message.body).toMatch(/semanas sin cerrar/)
  })

  it('tries again later a notice that did not arrive, and says so', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    outcome = { 'store-1': { delivered: false, emailsFailed: 0 } }
    await runClose()
    expect(adminReports()[0].message.body).toMatch(
      /Puede haber tiendas sin avisar\. Toca «Generar liquidaciones»/,
    )
    // Counted once, by the run that delivers it.
    expect(adminReports()[0].message.body).not.toMatch(/sin cerrar|liquidada/)

    outcome = {}
    await runClose()
    expect(ownerNotices()).toHaveLength(2)
    expect(adminReports()[1].message.title).toBe('Cierre semanal listo')

    await runClose()
    expect(sent).toHaveLength(4)
  })

  it('tells the admins when the list of notices could not be read', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await closeFinishedWeeks(MONDAY)
    queryError = () => true
    await drain()

    expect(ownerNotices()).toEqual([])
    expect(adminReports()[0].message.body).toMatch(/tiendas sin avisar/)
  })

  it('never says «te debe» about a payout already paid', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await closeFinishedWeeks(MONDAY)
    payouts[1].status = 'paid'
    await drain()
    expect(sent).toEqual([])
  })

  it('counts the emails that did not go out', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    nets = { 'store-1': 1000, 'store-2': 1000 }
    outcome = {
      'store-1': { delivered: true, emailsFailed: 1 },
      'store-2': { delivered: true, emailsFailed: 1 },
    }
    await runClose()
    const { title, body } = adminReports()[0].message
    expect(title).toBe('Cierre semanal listo')
    expect(body).toMatch(/2 correos no salieron; el aviso sí está en la app/)
  })

  it('reports what is owed each way, counting a carried debt once', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]
    nets = { 'store-1': 50_000, 'store-2': -3_000 }
    await runClose()

    expect(adminReports()).toHaveLength(1)
    // Two weeks of 50.000 each; the first debt lives inside the second.
    expect(adminReports()[0].message.body).toBe(
      `2 tiendas liquidadas. Por transferir a las tiendas: ${formatCOP(100_000)}. Por cobrar a las tiendas: ${formatCOP(6_000)}.`,
    )
    expect(adminReports()[0].message.url).toBe('/admin/payouts')
    expect(
      ownerNotices().filter((item) => item.to.storeOwner === 'store-2'),
    ).toHaveLength(1)
  })

  it('writes a side with nothing owed as a plain zero', async () => {
    payouts = [closed('2026-12-07', '2026-12-13')]
    await runClose()
    expect(adminReports()[0].message.body).toContain(
      `Por cobrar a las tiendas: ${formatCOP(0)}.`,
    )
  })
})

describe('weeklyCloseStatus', () => {
  it('names the last closed week and warns about sales left open', async () => {
    payouts = [
      closed('2026-11-30', '2026-12-06'),
      closed('2026-11-23', '2026-11-29'),
    ]
    orders = [
      // Already settled: before the end of the last closed week.
      sale('2026-12-06T23:59:00'),
      sale('2026-12-09T12:00:00'),
    ]
    expect(await weeklyCloseStatus(MONDAY)).toEqual({
      lastClosed: { start: '2026-11-30', end: '2026-12-06' },
      overdue: { start: '2026-12-07', end: '2026-12-13' },
    })
  })

  it('waits for the Monday run before calling a week overdue', async () => {
    orders = [sale('2026-12-16T12:00:00')]
    expect(
      (await weeklyCloseStatus(bogota('2026-12-21T02:59:00'))).overdue,
    ).toBeNull()
    expect(
      (await weeklyCloseStatus(bogota('2026-12-21T03:00:00'))).overdue,
    ).toEqual({ start: '2026-12-14', end: '2026-12-20' })
  })

  it('does not warn about weeks without sales', async () => {
    payouts = [closed('2026-11-30', '2026-12-06')]
    orders = [sale('2026-12-06T12:00:00')]
    expect((await weeklyCloseStatus(MONDAY)).overdue).toBeNull()
  })
})
