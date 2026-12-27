// Pure helpers behind the merchant Kanban. No React, no Supabase.
import type {
  OrderStatus,
  OrderType,
  PaymentMethod,
  PaymentStatus,
} from '@/types/app'

export { startOfLocalDay } from '@/lib/dates'

export type ActiveOrderStatus =
  'pending' | 'accepted' | 'preparing' | 'ready' | 'picked_up'

export interface BoardOrderItem {
  /** The line's own note is folded into it (see `orderItemRows`). */
  name: string
  quantity: number
  /** "Bebida: Limonada", one per choice. */
  options: string[]
}

/** Who a store delivers to when no Cerquita courier carries the order. */
export interface DeliveryContact {
  phone: string | null
  /** Street plus apartment, tower or landmark. */
  address: string | null
}

/** Flat order shape used by the board; built by the page from the query. */
export interface BoardOrder {
  id: string
  short_code: string
  status: OrderStatus
  type: OrderType
  table_number: number | null
  total: number
  payment_status: PaymentStatus
  payment_method: PaymentMethod
  notes: string | null
  created_at: string
  estimated_at: string | null
  customer_name: string | null
  /** Placed without an account, which only a table QR allows. */
  guest: boolean
  /** Only on deliveries without a courier, see `fetchDeliveryContacts`. */
  contact: DeliveryContact | null
  /** The platform courier who claimed it, if any. */
  courier_id: string | null
  /** Their first name, for the card; null until the server read fills it. */
  courier_name: string | null
  items: BoardOrderItem[]
}

/**
 * Where a delivery stands from the restaurant's side, beyond its column:
 * whether it can be accepted yet, whether a courier took it, who.
 */
export type DeliveryStage =
  'awaiting_payment' | 'awaiting_courier' | 'courier_assigned' | 'on_the_way'

export interface DeliveryStageInfo {
  stage: DeliveryStage
  label: string
  tone: 'warning' | 'info' | 'success'
}

/**
 * The line the card shows under the order. An unpaid online order says so
 * before anything else, because it cannot be accepted yet; after that only
 * deliveries have a line, since the restaurant hands the rest over itself.
 */
export function deliveryStageOf(
  order: Pick<
    BoardOrder,
    | 'type'
    | 'status'
    | 'courier_id'
    | 'courier_name'
    | 'payment_method'
    | 'payment_status'
  >,
): DeliveryStageInfo | null {
  if (
    order.status === 'pending' &&
    order.payment_method !== 'cash' &&
    order.payment_status !== 'paid'
  ) {
    return {
      stage: 'awaiting_payment',
      label: 'Esperando confirmación del pago',
      tone: 'warning',
    }
  }
  if (order.type !== 'delivery') return null
  if (order.status === 'ready') {
    return order.courier_id
      ? {
          stage: 'courier_assigned',
          label: `Asignado a ${order.courier_name ?? 'un domiciliario'}: viene por el pedido`,
          tone: 'info',
        }
      : {
          stage: 'awaiting_courier',
          label: 'Esperando domiciliario',
          tone: 'warning',
        }
  }
  if (order.status === 'picked_up') {
    return {
      stage: 'on_the_way',
      label: order.courier_id
        ? `${order.courier_name ?? 'El domiciliario'} va hacia el cliente`
        : 'Con tu repartidor, hacia el cliente',
      tone: 'success',
    }
  }
  return null
}

export interface KanbanColumn {
  status: ActiveOrderStatus
  title: string
}

export const KANBAN_COLUMNS: readonly KanbanColumn[] = [
  { status: 'pending', title: 'Nuevos' },
  { status: 'accepted', title: 'Aceptados' },
  { status: 'preparing', title: 'En preparación' },
  { status: 'ready', title: 'Listos' },
  { status: 'picked_up', title: 'En camino' },
]

export const TERMINAL_STATUSES: readonly OrderStatus[] = [
  'delivered',
  'cancelled',
]

export function isActiveStatus(
  status: OrderStatus,
): status is ActiveOrderStatus {
  return !TERMINAL_STATUSES.includes(status)
}

export interface Board {
  columns: Record<ActiveOrderStatus, BoardOrder[]>
  history: BoardOrder[]
}

function byCreatedAsc(a: BoardOrder, b: BoardOrder): number {
  return a.created_at.localeCompare(b.created_at)
}

/** Active orders go to their column (oldest first); terminal ones to history. */
export function groupOrdersForBoard(orders: readonly BoardOrder[]): Board {
  const columns: Board['columns'] = {
    pending: [],
    accepted: [],
    preparing: [],
    ready: [],
    picked_up: [],
  }
  const history: BoardOrder[] = []
  for (const order of orders) {
    if (isActiveStatus(order.status)) columns[order.status].push(order)
    else history.push(order)
  }
  for (const status of Object.keys(columns) as ActiveOrderStatus[]) {
    columns[status].sort(byCreatedAsc)
  }
  history.sort((a, b) => byCreatedAsc(b, a))
  return { columns, history }
}

/** "ahora", "hace 10 min", "hace 1 h 30 min", "hace 4 h". */
export function elapsedLabel(isoDate: string, now: Date): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - new Date(isoDate).getTime()) / 60_000),
  )
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `hace ${hours} h` : `hace ${hours} h ${rest} min`
}

/** On a card paid with a company account: collect nothing, invoice the company. */
export const CORPORATE_BADGE_LABEL = 'Empresa · no cobrar'

export function isCorporateOrder(
  order: Pick<BoardOrder, 'payment_method'>,
): boolean {
  return order.payment_method === 'corporate'
}

const SUMMARY_LIMIT = 3

/** One line for the closed orders of the day; the card lists everything. */
export function itemsSummary(items: readonly BoardOrderItem[]): string {
  if (items.length === 0) return 'Sin productos'
  const shown = items
    .slice(0, SUMMARY_LIMIT)
    .map((item) => `${item.quantity}× ${item.name}`)
    .join(', ')
  const rest = items.length - SUMMARY_LIMIT
  return rest > 0 ? `${shown} +${rest} más` : shown
}
