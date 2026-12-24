// When an order is for: as soon as possible, or a time the customer chose.
//
// `orders` has no "scheduled" column; both kinds only store `estimated_at`.
// What tells them apart is precision: a chosen time is a whole minute (the
// checkout field has no seconds) and an ETA counted from the clock is not.
// `orderEta` guarantees both halves when the order is placed. Whoever writes
// the column later (courier claim and pickup, admin release) must check
// `scheduledTime` first and leave a chosen time alone.
import { normalizeIcuSpaces } from '@/lib/format-date'
import { addDays, bogotaClock } from '@/lib/store/hours'
import type { OrderStatus, OrderType } from '@/types/app'

const MS_PER_MIN = 60_000

/** The kitchen starts a scheduled order about this long before its time. */
const SCHEDULED_LEAD_MIN = 45

export function orderEta({
  scheduledAt,
  etaMinutes,
  now,
}: {
  scheduledAt: Date | null
  etaMinutes: number
  now: Date
}): Date {
  if (scheduledAt)
    return new Date(Math.floor(scheduledAt.getTime() / MS_PER_MIN) * MS_PER_MIN)
  const eta = now.getTime() + etaMinutes * MS_PER_MIN
  return new Date(eta % MS_PER_MIN === 0 ? eta + 1 : eta)
}

/** The time the customer chose, or null for an immediate or table order. */
export function scheduledTime(order: {
  type: OrderType
  estimated_at: string | null
}): Date | null {
  if (order.type === 'table' || !order.estimated_at) return null
  const at = new Date(order.estimated_at)
  return at.getTime() % MS_PER_MIN === 0 ? at : null
}

const timeFormatter = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})
const dayFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'America/Bogota',
})

/** "Programado para hoy, 7:30 p. m." */
export function scheduledLabel(at: Date, now: Date): string {
  const today = bogotaClock(now).date
  const date = bogotaClock(at).date
  const day =
    date === today
      ? 'hoy'
      : date === addDays(today, 1)
        ? 'mañana'
        : `el ${dayFormatter.format(at).replace(',', '')}`
  return `Programado para ${day}, ${normalizeIcuSpaces(timeFormatter.format(at))}`
}

/**
 * Where the board starts counting a card's delay. An order placed at noon for
 * the evening is not late at 12:15; it still needs an answer right away.
 */
export function boardClockStart(order: {
  type: OrderType
  status: OrderStatus
  created_at: string
  estimated_at: string | null
}): string {
  const at = order.status === 'pending' ? null : scheduledTime(order)
  if (!at) return order.created_at
  const start = at.getTime() - SCHEDULED_LEAD_MIN * MS_PER_MIN
  return start > Date.parse(order.created_at)
    ? new Date(start).toISOString()
    : order.created_at
}
