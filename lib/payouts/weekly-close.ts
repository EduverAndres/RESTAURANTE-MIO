import 'server-only'

import { formatDateCO } from '@/lib/format-date'
import { logger } from '@/lib/log/logger'
import {
  payoutNotification,
  weeklyCloseNotification,
} from '@/lib/notifications/messages'
import { notify } from '@/lib/notifications/send'
import { PAYOUT_PERIOD_CONFLICT } from '@/lib/payouts/sql'
import { bogotaDate } from '@/lib/plans'
import { addDays, WEEK_DAY_ORDER, weekDayOfDate } from '@/lib/store/hours'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows } from '@/lib/supabase/fetch-all'

// The weekly close of the stores: every Monday-to-Sunday week in Bogotá that
// is over and was never settled, oldest first. The admin's button and the
// server's crontab both run this, so neither can skip a week (its plan and ads
// fees would never be charged) nor close one out of order (its orders would be
// settled twice).

type Admin = ReturnType<typeof createAdminClient>

/**
 * Weeks with payouts, enough for a quarter without closing; the next run takes
 * the rest. Empty weeks do not count: they write no row to resume from, so
 * counting them would retry the same ones for ever.
 */
export const MAX_WEEKS_PER_RUN = 13

export interface WeeklyCloseRun {
  /** Weeks that got at least one payout in this run. */
  weeks: number
  created: number
  skipped: number
  failures: number
  /** The database refused a week that overlaps or precedes a payout. */
  conflict: boolean
}

interface Week {
  start: string
  end: string
}

function mondayOf(day: string): string {
  return addDays(day, -WEEK_DAY_ORDER.indexOf(weekDayOfDate(day)))
}

/**
 * The weeks from `from` that are over in Bogotá at `now`, oldest first. When
 * `from` is not a Monday (a whole month was settled before) the first one is
 * just the rest of its week.
 */
export function finishedWeeks(from: string, now: Date): Week[] {
  const today = bogotaDate(now)
  const weeks: Week[] = []
  let start = from
  for (;;) {
    const end = addDays(mondayOf(start), 6)
    if (end >= today) return weeks
    weeks.push({ start, end })
    start = addDays(end, 1)
  }
}

/** The first day no payout covers, or null when nothing was ever sold. */
async function firstOpenDay(admin: Admin): Promise<string | null> {
  const latest = await admin
    .from('payouts')
    .select('period_end')
    .order('period_end', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (latest.error) throw latest.error
  if (latest.data) return addDays(latest.data.period_end, 1)

  // `isEligible` (lib/payouts/compute.ts), as PostgREST filters.
  const first = await admin
    .from('orders')
    .select('delivered_at')
    .eq('status', 'delivered')
    .neq('payment_status', 'refunded')
    .or('payment_status.eq.paid,payment_method.eq.cash')
    .not('delivered_at', 'is', null)
    .order('delivered_at')
    .limit(1)
    .maybeSingle()
  if (first.error) throw first.error
  return first.data?.delivered_at
    ? mondayOf(bogotaDate(new Date(first.data.delivered_at)))
    : null
}

/** "17 nov 2026 – 23 nov 2026", as the payout tables show a period. */
function periodRange(start: string, end: string): string {
  const day = (value: string) => formatDateCO(new Date(`${value}T12:00:00`))
  return `${day(start)} – ${day(end)}`
}

/** Tells a store owner about one of their payouts. */
export function notifyPayout(
  stage: 'generated' | 'paid',
  payout: {
    store_id: string
    net: number
    period_start: string
    period_end: string
  },
): Promise<void> {
  return notify(
    { storeOwner: payout.store_id },
    payoutNotification({
      stage,
      periodLabel: periodRange(payout.period_start, payout.period_end),
      net: Number(payout.net),
    }),
    { email: stage === 'generated' },
  )
}

/**
 * Tells the admins how the run went and each owner what their payout says.
 * A debt already carried into a later payout is left out: the later one
 * includes it, so counting or announcing both would show it twice.
 */
async function announce(
  admin: Admin,
  periodStarts: string[],
  run: WeeklyCloseRun,
): Promise<void> {
  const { data, error } =
    periodStarts.length > 0
      ? await fetchAllRows((from, to) =>
          admin
            .from('payouts')
            .select('id, store_id, net, period_start, period_end')
            .in('period_start', periodStarts)
            .is('carried_into_payout_id', null)
            .order('id')
            .range(from, to),
        )
      : { data: [], error: null }
  if (error) {
    logger.error('payouts.weekly_close.announce_failed', {}, error)
    run.failures += 1
  }
  // Half a list would give the admins wrong totals.
  const payouts = error ? [] : data

  const nets = payouts.map((payout) => Number(payout.net))
  const sum = (values: number[]) =>
    Math.abs(values.reduce((total, net) => total + net, 0))
  await notify(
    { admins: true },
    weeklyCloseNotification({
      stores: new Set(payouts.map((payout) => payout.store_id)).size,
      owedToStores: sum(nets.filter((net) => net > 0)),
      owedByStores: sum(nets.filter((net) => net < 0)),
      failures: run.failures,
    }),
    { email: true },
  )
  // One at a time: the email provider limits requests per second.
  for (const payout of payouts) await notifyPayout('generated', payout)
}

/**
 * Closes every finished week still open. Safe to run twice or at the same
 * time: each week is one transaction behind a lock, a repeat writes nothing,
 * and only the run that wrote a payout announces it.
 */
export async function closeFinishedWeeks(
  now: Date = new Date(),
): Promise<WeeklyCloseRun> {
  const admin = createAdminClient()
  const run: WeeklyCloseRun = {
    weeks: 0,
    created: 0,
    skipped: 0,
    failures: 0,
    conflict: false,
  }
  const written: string[] = []

  try {
    const from = await firstOpenDay(admin)
    const weeks = from ? finishedWeeks(from, now) : []
    for (const { start, end } of weeks) {
      if (written.length >= MAX_WEEKS_PER_RUN) {
        logger.warn('payouts.weekly_close.capped', {
          next: start,
          cap: MAX_WEEKS_PER_RUN,
        })
        break
      }
      const { data, error } = await admin.rpc('generate_payouts', {
        p_period_start: start,
        p_period_end: end,
      })
      const row = data?.[0]
      // A week that did not commit wrote nothing. The later ones wait for it:
      // closing them first would settle its orders twice.
      if (error || !row) throw error ?? new Error(`No result for ${start}`)
      logger.info('payouts.generated', { start, end, ...row })
      run.created += row.payouts_created
      run.skipped += row.payouts_skipped
      if (row.payouts_created > 0) written.push(start)
    }
  } catch (error) {
    logger.error('payouts.weekly_close.failed', { closed: written }, error)
    run.failures += 1
    run.conflict = (error as { code?: string }).code === PAYOUT_PERIOD_CONFLICT
  }

  run.weeks = written.length
  if (run.weeks > 0 || run.failures > 0) await announce(admin, written, run)
  return run
}
