'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { isUuid } from '@/lib/dashboard/active-store'
import { logger } from '@/lib/log/logger'
import { fetchPendingBoardOrders } from '@/lib/orders/board-server'
import {
  announceDelivered,
  announcePoolOrder,
} from '@/lib/orders/delivery-events'
import type { BoardOrder } from '@/lib/orders/kanban'
import { canMerchantTransition } from '@/lib/orders/status'
import { paymentSettled } from '@/lib/orders/transitions'
import { orderStatusMessage } from '@/lib/push/messages'
import { sendPushToUsers } from '@/lib/push/send'
import { recordRefund } from '@/lib/refunds/record'
import { createClient } from '@/lib/supabase/server'
import {
  refundInputSchema,
  type RefundFormInput,
} from '@/lib/validations/refunds'
import type { OrderStatus } from '@/types/app'
import type { Database } from '@/types/database'

export type UpdateOrderStatusResult =
  { ok: true } | { ok: false; error: string }

const SESSION_EXPIRED = 'Tu sesión expiró. Inicia sesión de nuevo.'
const AWAITING_PAYMENT =
  'El pago en línea de este pedido todavía no está confirmado. Podrás aceptarlo apenas se apruebe, o rechazarlo.'
const COURIER_OWNS_PICKUP =
  'Un domiciliario ya tomó este pedido: él marca la recogida cuando se lo entregues.'

const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready',
  'picked_up',
  'delivered',
  'cancelled',
]

/**
 * Moves an order along the merchant flow. The transition is re-validated
 * against the current row and the update is guarded by the expected
 * previous status, so two devices cannot apply conflicting moves.
 */
export async function updateOrderStatus(
  orderId: string,
  to: OrderStatus,
): Promise<UpdateOrderStatusResult> {
  if (!isUuid(orderId)) return { ok: false, error: 'Pedido inválido.' }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  // Customers can also read their own orders, so ownership is checked
  // explicitly through the store instead of trusting the read.
  const { data: order } = await supabase
    .from('orders')
    .select(
      'id, status, type, short_code, customer_id, courier_id, store_id, payment_method, payment_status, stores!inner(owner_id)',
    )
    .eq('id', orderId)
    .maybeSingle()
  if (!order || order.stores.owner_id !== user.id) {
    return { ok: false, error: 'No encontramos el pedido.' }
  }
  if (!ORDER_STATUSES.includes(to)) {
    return { ok: false, error: 'Estado inválido.' }
  }

  // The same rules the database enforces (`guard_order_transition`), read
  // first so the merchant gets the reason instead of a refusal.
  const context = {
    courierAssigned: order.courier_id !== null,
    paymentSettled: paymentSettled(order),
  }
  if (!canMerchantTransition(order.status, to, order.type, context)) {
    if (to === 'accepted' && !context.paymentSettled) {
      return { ok: false, error: AWAITING_PAYMENT }
    }
    if (to === 'picked_up' && context.courierAssigned) {
      return { ok: false, error: COURIER_OWNS_PICKUP }
    }
    return {
      ok: false,
      error: 'Ese cambio de estado no está permitido para este pedido.',
    }
  }

  // The customer code only binds Cerquita couriers. The merchant may close any
  // delivery on its way without it; the order records that it was them.
  const patch: Database['public']['Tables']['orders']['Update'] = { status: to }
  if (to === 'delivered' && order.type === 'delivery') {
    patch.delivery_confirmed_by = 'merchant'
    patch.delivery_confirmed_at = new Date().toISOString()
  }

  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('id', orderId)
    .eq('status', order.status)
    .select('id')
  if (error) {
    console.error('Failed to update order status', error)
    return { ok: false, error: 'No pudimos actualizar el pedido.' }
  }
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: 'El pedido cambió de estado en otro dispositivo. Se actualizará.',
    }
  }

  revalidatePath('/dashboard')
  revalidatePath(`/orders/${orderId}`)
  revalidatePath('/courier')

  const isDelivery = order.type === 'delivery'
  if (isDelivery && to === 'delivered') {
    // Closing a delivery from the board: the customer and, if a platform
    // courier carries it, the courier hear about it.
    after(() =>
      announceDelivered({
        orderId,
        shortCode: order.short_code,
        storeId: order.store_id,
        customerId: order.customer_id,
        courierId: order.courier_id,
        closedBy: 'merchant',
      }),
    )
  } else if (order.customer_id) {
    const message = orderStatusMessage(to, order.short_code, orderId)
    if (message) {
      const customerId = order.customer_id
      after(() => sendPushToUsers([customerId], message))
    }
  }

  // A delivery that is ready and unclaimed waits in the pool: tell the
  // couriers who can take it, not only those with the page open.
  if (isDelivery && to === 'ready' && order.courier_id === null) {
    after(() =>
      announcePoolOrder({
        shortCode: order.short_code,
        storeId: order.store_id,
      }),
    )
  }

  return { ok: true }
}

export type PendingOrdersResult =
  { ok: true; orders: BoardOrder[] } | { ok: false }

/**
 * The store's unanswered orders, for the new-order alert. It never redirects:
 * the alert polls it from pages with unsaved work, and an expired session
 * must not throw that work away.
 */
export async function fetchPendingOrders(
  storeId: string,
): Promise<PendingOrdersResult> {
  if (!isUuid(storeId)) return { ok: false }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false }

  const { data: store } = await supabase
    .from('stores')
    .select('id')
    .eq('id', storeId)
    .eq('owner_id', user.id)
    .maybeSingle()
  if (!store) return { ok: false }

  try {
    return { ok: true, orders: await fetchPendingBoardOrders(storeId) }
  } catch (error) {
    logger.error('orders.pending.load_failed', { storeId }, error)
    return { ok: false }
  }
}

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

export type RecordRefundActionResult =
  { ok: true } | { ok: false; error: string }

/**
 * Records that the merchant gave a customer their money back.
 *
 * Bookkeeping only: nothing is sent to a payment provider, by design — see
 * `lib/refunds/gateway.ts`. The merchant returns the money however they
 * actually did (cash, transfer, the provider's own dashboard) and this is
 * where they say so, which is what makes the order, the metrics and the next
 * payout stop counting a reversed sale.
 */
export async function recordOrderRefund(
  input: RefundFormInput,
): Promise<RecordRefundActionResult> {
  const parsed = refundInputSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ?? 'Datos del reembolso inválidos.',
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  // Customers can read their own orders too, so ownership is proved through
  // the store rather than by trusting that the read succeeded.
  const { data: order } = await supabase
    .from('orders')
    .select(
      'id, store_id, total, status, payment_status, payment_method, stores!inner(owner_id)',
    )
    .eq('id', parsed.data.orderId)
    .maybeSingle()
  if (!order || order.stores.owner_id !== user.id) {
    return { ok: false, error: 'No encontramos el pedido.' }
  }

  const result = await recordRefund({
    order: {
      id: order.id,
      store_id: order.store_id,
      total: Number(order.total),
      status: order.status,
      payment_status: order.payment_status,
      payment_method: order.payment_method,
    },
    input: {
      reason: parsed.data.reason,
      method: parsed.data.method,
      note: parsed.data.note ?? null,
    },
    issuedBy: user.id,
    actor: 'merchant',
  })
  if (!result.ok) return result

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/metrics')
  revalidatePath('/dashboard/payouts')
  revalidatePath(`/orders/${order.id}`)
  return { ok: true }
}
