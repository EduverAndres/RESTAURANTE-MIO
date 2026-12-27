// Decisions behind the full-screen new-order alert. Pure: no React, no DOM.
import {
  CORPORATE_BADGE_LABEL,
  elapsedLabel,
  type BoardOrder,
} from '@/lib/orders/kanban'
import { ORDER_TYPE_LABELS } from '@/lib/orders/status'
import { paymentSettled } from '@/lib/orders/transitions'
import type { PaymentMethod } from '@/types/app'

/** How long "Ver después" hides an order that still needs an answer. */
export const SNOOZE_MS = 2 * 60_000

/** An order and its dishes are two writes; the second lands well within this. */
const WRITE_WINDOW_MS = 5_000

const SPOKEN_ITEMS = 3

/**
 * The orders that need an answer now, oldest first. An online order that is
 * not paid yet cannot be accepted, so it does not interrupt anybody.
 */
export function ordersToAnswer(
  orders: readonly BoardOrder[],
  snoozedUntil: Readonly<Record<string, number>>,
  now: number,
): BoardOrder[] {
  return orders
    .filter(
      (order) =>
        order.status === 'pending' &&
        paymentSettled(order) &&
        (snoozedUntil[order.id] ?? 0) <= now,
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/** True for the instant in which a new order exists but its dishes do not. */
export function isBeingWritten(
  order: Pick<BoardOrder, 'items' | 'created_at'>,
  now: number,
): boolean {
  return (
    order.items.length === 0 &&
    now - Date.parse(order.created_at) < WRITE_WINDOW_MS
  )
}

/** "Domicilio", "Para recoger", "En mesa 4". */
export function orderTypeLine(
  order: Pick<BoardOrder, 'type' | 'table_number'>,
): string {
  const label = ORDER_TYPE_LABELS[order.type]
  return order.type === 'table' && order.table_number
    ? `${label} ${order.table_number}`
    : label
}

/** Only settled orders alert, so anything that is not cash is already paid. */
export function paymentLine(method: PaymentMethod): string {
  if (method === 'cash') return 'Paga en efectivo'
  if (method === 'corporate') return CORPORATE_BADGE_LABEL
  return 'Pagado en línea'
}

export function waitingLabel(createdAt: string, now: Date): string {
  const elapsed = elapsedLabel(createdAt, now)
  return elapsed === 'ahora'
    ? 'Acaba de llegar'
    : `Espera respuesta desde ${elapsed}`
}

/** What the speaker says, once per order. */
export function spokenOrder(
  order: Pick<BoardOrder, 'short_code' | 'type' | 'table_number' | 'items'>,
): string {
  // The line's own note is folded in after " · "; it is for reading.
  const dishes = order.items
    .slice(0, SPOKEN_ITEMS)
    .map((item) => {
      const name = item.name.split(' · ')[0]
      // "2 de" reads well with any noun; "1 Salchipapa" is read as "uno".
      return item.quantity > 1 ? `${item.quantity} de ${name}` : name
    })
    .join(', ')
  const rest = order.items.length - SPOKEN_ITEMS
  return [
    '¡Hola! Llegó un pedido nuevo',
    orderTypeLine(order),
    rest > 0 ? `${dishes} y ${rest} más` : dishes,
    `Es el ${[...order.short_code].join(', ')}`,
  ]
    .filter(Boolean)
    .map((sentence) => `${sentence}.`)
    .join(' ')
}
