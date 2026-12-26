import 'server-only'

import { after } from 'next/server'
import { formatDateCO } from '@/lib/format-date'
import { logger } from '@/lib/log/logger'
import {
  payoutNotification,
  weeklyCloseNotification,
} from '@/lib/notifications/messages'
import { notify, type NotifyResult } from '@/lib/notifications/send'
import { periodEndExclusive } from '@/lib/payouts/compute'
import type { PayoutPayment } from '@/lib/payouts/labels'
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
  /** 1 when a week could not be closed: the run stops there. */
  failures: number
  /** The database refused a week that overlaps or precedes a payout. */
  conflict: boolean
}

export interface Week {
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

/** The period of the latest payout, or null when there is none. */
async function latestPeriod(admin: Admin): Promise<Week | null> {
  const { data, error } = await admin
    .from('payouts')
    .select('period_start, period_end')
    .order('period_end', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data && { start: data.period_start, end: data.period_end }
}

/** Monday of the first sale that settles, looking from `since` on. */
async function firstSaleWeek(
  admin: Admin,
  since: Date,
): Promise<string | null> {
  // `isEligible` (lib/payouts/compute.ts), as PostgREST filters.
  const { data, error } = await admin
    .from('orders')
    .select('delivered_at')
    .eq('status', 'delivered')
    .neq('payment_status', 'refunded')
    .or('payment_status.eq.paid,payment_method.eq.cash')
    .not('delivered_at', 'is', null)
    .gte('delivered_at', since.toISOString())
    .order('delivered_at')
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data?.delivered_at
    ? mondayOf(bogotaDate(new Date(data.delivered_at)))
    : null
}

/**
 * The finished weeks no payout covers yet.
 *
 * Billing starts with the first sale of the marketplace: the plan and ads fees
 * of the weeks before it are waived. Nobody was sent a statement for them, and
 * charging them once sales begin would be a surprise bill.
 */
async function openWeeks(admin: Admin, now: Date): Promise<Week[]> {
  const latest = await latestPeriod(admin)
  const from = latest
    ? addDays(latest.end, 1)
    : await firstSaleWeek(admin, new Date(0))
  return from ? finishedWeeks(from, now) : []
}

/** The crontab runs on Monday at 02:00; before 03:00 nothing is late yet. */
const OVERDUE_MARGIN_MS = 3 * 60 * 60 * 1000

/**
 * What the admins need to notice a Monday that did not run, which nobody can
 * announce when the app was down or the crontab is missing. Only a week with
 * sales counts: an empty one leaves no payout, so it would look late for ever.
 */
export async function weeklyCloseStatus(
  now: Date = new Date(),
): Promise<{ lastClosed: Week | null; overdue: Week | null }> {
  const admin = createAdminClient()
  const lastClosed = await latestPeriod(admin)
  const week = await firstSaleWeek(
    admin,
    lastClosed ? periodEndExclusive(lastClosed.end) : new Date(0),
  )
  const due = new Date(now.getTime() - OVERDUE_MARGIN_MS)
  return {
    lastClosed,
    overdue: week ? (finishedWeeks(week, due)[0] ?? null) : null,
  }
}

/** "17 nov 2026 – 23 nov 2026", as the payout tables show a period. */
export function periodRange(start: string, end: string): string {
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
  payment?: PayoutPayment,
): Promise<NotifyResult> {
  return notify(
    { storeOwner: payout.store_id },
    payoutNotification({
      stage,
      periodLabel: periodRange(payout.period_start, payout.period_end),
      net: Number(payout.net),
      payment,
    }),
    { email: stage === 'generated' },
  )
}

/** Longer than telling one owner takes, retried emails included. */
const CLAIM_MS = 10 * 60 * 1000

/**
 * Tells each owner what their payout says and the admins how it went.
 *
 * It works from the payouts nobody announced yet, not from what this run
 * wrote, so a notice lost with a dead process goes out on the next run. Each
 * one is claimed first (`announcing_at`), so of two runs only one sends it; the
 * claim of a process that died expires (`CLAIM_MS`). A debt carried into a later
 * payout is left out, because the later one includes it.
 */
async function announce(admin: Admin, closeFailed: boolean): Promise<void> {
  if (closeFailed) {
    // Right away: telling every owner can take many minutes.
    await notify(
      { admins: true },
      weeklyCloseNotification({
        stores: 0,
        owedToStores: 0,
        owedByStores: 0,
        closeFailed,
        noticesPending: false,
        emailsFailed: 0,
      }),
      { email: true },
    )
  }
  const { data, error } = await fetchAllRows((from, to) =>
    admin
      .from('payouts')
      .select('id, store_id, net, period_start, period_end')
      .is('announced_at', null)
      .is('carried_into_payout_id', null)
      .eq('status', 'pending')
      .order('id')
      .range(from, to),
  )
  if (error) logger.error('payouts.weekly_close.unread', {}, error)
  let noticesPending = Boolean(error)
  let emailsFailed = 0
  const announced: typeof data = []

  // One at a time: the email provider limits requests per second.
  for (const payout of data) {
    try {
      const expired = new Date(Date.now() - CLAIM_MS).toISOString()
      const claim = await admin
        .from('payouts')
        .update({ announcing_at: new Date().toISOString() })
        .eq('id', payout.id)
        .eq('status', 'pending')
        .is('carried_into_payout_id', null)
        .is('announced_at', null)
        .or(`announcing_at.is.null,announcing_at.lt.${expired}`)
        .select('id')
      if (claim.error) throw claim.error
      if (claim.data.length === 0) continue
      // Delivered before it is recorded: a crash repeats a notice, never loses it.
      const result = await notifyPayout('generated', payout)
      emailsFailed += result.emailsFailed
      if (result.delivered) announced.push(payout)
      else noticesPending = true
      const settled = await admin
        .from('payouts')
        .update(
          result.delivered
            ? { announced_at: new Date().toISOString() }
            : { announcing_at: null },
        )
        .eq('id', payout.id)
      if (settled.error) throw settled.error
    } catch (failure) {
      noticesPending = true
      logger.error(
        'payouts.weekly_close.announce_failed',
        { payoutId: payout.id },
        failure,
      )
    }
  }
  if (announced.length === 0 && !noticesPending) return

  const nets = announced.map((payout) => Number(payout.net))
  const sum = (values: number[]) =>
    Math.abs(values.reduce((total, net) => total + net, 0))
  await notify(
    { admins: true },
    weeklyCloseNotification({
      stores: new Set(announced.map((payout) => payout.store_id)).size,
      owedToStores: sum(nets.filter((net) => net > 0)),
      owedByStores: sum(nets.filter((net) => net < 0)),
      closeFailed,
      noticesPending,
      emailsFailed,
    }),
    { email: true },
  )
}

/**
 * Closes every finished week still open. Safe to run twice or at the same
 * time: each week is one transaction behind a lock and a repeat writes
 * nothing. The notices go out after the answer.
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

  try {
    let weeks = await openWeeks(admin, now)
    while (weeks.length > 0) {
      const [{ start, end }, ...later] = weeks
      if (run.weeks >= MAX_WEEKS_PER_RUN) {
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
      if (error?.code === PAYOUT_PERIOD_CONFLICT) {
        // Another run closed a later week meanwhile (this one was empty, or it
        // would have a row): go on from where that run got to.
        weeks = await openWeeks(admin, now)
        if (weeks.length === 0 || weeks[0].start > start) continue
      }
      const row = data?.[0]
      // A week that did not commit wrote nothing. The later ones wait for it:
      // closing them first would settle its orders twice.
      if (error || !row) throw error ?? new Error(`No result for ${start}`)
      logger.info('payouts.generated', { start, end, ...row })
      run.created += row.payouts_created
      run.skipped += row.payouts_skipped
      if (row.payouts_created > 0) run.weeks += 1
      weeks = later
    }
  } catch (error) {
    logger.error('payouts.weekly_close.failed', { ...run }, error)
    run.failures = 1
    run.conflict = (error as { code?: string }).code === PAYOUT_PERIOD_CONFLICT
  }

  after(() => announce(admin, run.failures > 0))
  return run
}
