import 'server-only'

import { fetchDeliveryContacts } from '@/lib/orders/delivery-contact'
import {
  TERMINAL_STATUSES,
  type BoardOrder,
  type DeliveryContact,
} from '@/lib/orders/kanban'
import { isBeingWritten } from '@/lib/orders/new-order-alert'
import { periodStart } from '@/lib/payouts/compute'
import { bogotaDate } from '@/lib/plans'
import { firstNameOnly } from '@/lib/reviews/dish-rating'
import { throwOnQueryError } from '@/lib/supabase/query-error'
import { createClient } from '@/lib/supabase/server'
import type { OrderItemOption } from '@/types/app'

const BOARD_SELECT =
  'id, short_code, status, type, table_number, total, payment_status, payment_method, notes, created_at, estimated_at, courier_id, customer_id, customer:profiles!orders_customer_id_fkey(full_name), courier:profiles!orders_courier_id_fkey(full_name), order_items(name_snapshot, quantity, options)'

/** Today's closed orders shown under the board; active ones are all shown. */
const HISTORY_LIMIT = 100

function selectStoreOrders(
  supabase: Awaited<ReturnType<typeof createClient>>,
  storeId: string,
) {
  return supabase.from('orders').select(BOARD_SELECT).eq('store_id', storeId)
}

type BoardRow = NonNullable<
  Awaited<ReturnType<typeof selectStoreOrders>>['data']
>[number]

function toBoardOrder(
  order: BoardRow,
  contact: DeliveryContact | null,
): BoardOrder {
  return {
    id: order.id,
    short_code: order.short_code,
    status: order.status,
    type: order.type,
    table_number: order.table_number,
    total: Number(order.total),
    payment_status: order.payment_status,
    payment_method: order.payment_method,
    notes: order.notes,
    created_at: order.created_at,
    estimated_at: order.estimated_at,
    customer_name: order.customer?.full_name ?? null,
    guest: order.customer_id === null,
    contact,
    courier_id: order.courier_id,
    courier_name: firstNameOnly(order.courier?.full_name),
    items: order.order_items.map((item) => ({
      name: item.name_snapshot,
      quantity: item.quantity,
      options: ((item.options ?? []) as unknown as OrderItemOption[]).map(
        (choice) => `${choice.option}: ${choice.value}`,
      ),
    })),
  }
}

export async function fetchBoardOrders(storeId: string): Promise<BoardOrder[]> {
  const supabase = await createClient()
  const since = `gte.${periodStart(bogotaDate(new Date())).toISOString()}`
  const terminal = TERMINAL_STATUSES.map((status) => `"${status}"`).join(',')
  // Two reads: every active order, however many, and the latest closed ones
  // of the day. One capped query sorted oldest first used to drop the
  // newest orders on a busy day.
  const [active, history, contacts] = await Promise.all([
    selectStoreOrders(supabase, storeId)
      .not('status', 'in', `(${terminal})`)
      .order('created_at', { ascending: true }),
    selectStoreOrders(supabase, storeId)
      .in('status', [...TERMINAL_STATUSES])
      // Last night's order that closed after midnight may need a refund too.
      .or(`created_at.${since},delivered_at.${since},cancelled_at.${since}`)
      .order('created_at', { ascending: false })
      .limit(HISTORY_LIMIT),
    fetchDeliveryContacts(storeId),
  ])
  // An empty board must mean "no orders", never "the read failed".
  throwOnQueryError(active.error, 'merchant order board')
  throwOnQueryError(history.error, 'merchant order history')

  return [...(active.data ?? []), ...(history.data ?? [])].map((order) =>
    toBoardOrder(order, contacts.get(order.id) ?? null),
  )
}

/**
 * The orders still waiting for an answer, for the new-order alert. Contacts
 * only exist once an order is accepted, so there is none to read here.
 */
export async function fetchPendingBoardOrders(
  storeId: string,
): Promise<BoardOrder[]> {
  const supabase = await createClient()
  const { data, error } = await selectStoreOrders(supabase, storeId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
  throwOnQueryError(error, 'merchant pending orders')
  const now = Date.now()
  return (data ?? [])
    .map((order) => toBoardOrder(order, null))
    .filter((order) => !isBeingWritten(order, now))
}
