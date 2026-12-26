import type { SupabaseClient } from '@supabase/supabase-js'
import { logger } from '@/lib/log/logger'
import { scheduledTime } from '@/lib/orders/schedule'
import { canApplyPaymentStatus } from '@/lib/payments/transitions'
import { paymentReference } from '@/lib/payments/wompi/status'
import { orderTimeIssue } from '@/lib/store/hours'
import type { Database } from '@/types/database'
import type {
  OrderStatus,
  OrderType,
  OrderUpdate,
  PaymentStatus,
} from '@/types/app'

/** Everything `applyGatewayStatus` decides on; the callers read it with this. */
export const GATEWAY_ORDER_SELECT =
  'id, short_code, status, type, payment_status, payment_ref, total, store_id, customer_id, credit_id, created_at, estimated_at, stores(name, status, is_open, schedule)' as const

export interface GatewayOrder {
  id: string
  short_code: string
  status: OrderStatus
  type: OrderType
  payment_status: PaymentStatus
  /**
   * The gateway's transaction id once a charge settled the order (written in
   * the same statement as `paid`), our own reference until then.
   */
  payment_ref: string | null
  total: number
  store_id: string
  customer_id: string | null
  credit_id: string | null
  created_at: string
  estimated_at: string | null
  /** Epoch ms the gateway approved the charge at, when it says; not a column. */
  approvedAt?: number
  stores: {
    name: string
    status: string
    is_open: boolean
    schedule: unknown
  } | null
}

/**
 * How long an online payment is waited for. A payment approved later finds
 * nobody expecting the food. Orders still unpaid by then stay `pending` until
 * something runs lib/payments/abandoned.ts, which nothing does yet.
 */
export const PAYMENT_WINDOW_MS = 60 * 60 * 1000

/**
 * Outcome of writing a gateway status onto an order.
 *
 * `write_failed` is deliberately distinct from `skipped`: a skipped
 * transition is a decision (the order is already in a state the gateway may
 * not overwrite) and retrying changes nothing, while a failed write means the
 * customer's money moved and our order did not. Callers must not report
 * success for it — the webhook route answers 5xx so Wompi redelivers.
 */
export type ApplyGatewayResult =
  | {
      outcome: 'applied'
      /**
       * True when an order its own failed payment had cancelled was put back
       * to `pending` because the gateway approved a later attempt. Callers
       * should notify the merchant as if it were a brand-new order.
       */
      reopened: boolean
      /**
       * True when this write is the one that confirmed the payment of an
       * order still waiting for the restaurant (`pending`, reopened or not):
       * the moment the merchant hears about it. Only one writer can see it —
       * the update is conditional on the status it read, so the webhook and
       * the return page racing on the same approval notify once.
       */
      newlyPaid: boolean
    }
  /**
   * The charge is recorded and the order is, and stays, cancelled: somebody
   * has to give the money back. `newlyPaid` is true for the one write that
   * recorded it.
   */
  | { outcome: 'refund_due'; newlyPaid: boolean }
  /** Another charge already paid (or was refunded on) this order. */
  | { outcome: 'extra_charge' }
  | { outcome: 'skipped' }
  | { outcome: 'write_failed' }

type Client = SupabaseClient<Database>

const MAX_ATTEMPTS = 3

/**
 * Applies a gateway-reported payment status to an order, shared by the
 * webhooks, the return pages and the abandoned-payments sweep. A write that
 * loses a race is decided again on the row the winner left, so an approval
 * is never dropped because a customer cancelled at the same moment.
 *
 * `transactionId` is what tells a repeated notice of the charge that paid the
 * order from a second charge; `null` means no transaction exists.
 */
export async function applyGatewayStatus(
  admin: Client,
  order: GatewayOrder,
  paymentStatus: PaymentStatus,
  transactionId: string | null,
): Promise<ApplyGatewayResult> {
  let current = order
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = await applyOnce(admin, current, paymentStatus, transactionId)
    if (result !== 'raced') return result
    logger.info('payments.gateway_status.raced', {
      orderId: order.id,
      to: paymentStatus,
    })
    const { data, error } = await admin
      .from('orders')
      .select(GATEWAY_ORDER_SELECT)
      .eq('id', order.id)
      .maybeSingle()
    if (error || !data) return writeFailed(order.id, error)
    current = { ...data, approvedAt: order.approvedAt }
  }
  return writeFailed(order.id, 'too many concurrent writers')
}

function writeFailed(orderId: string, error: unknown): ApplyGatewayResult {
  logger.error('payments.gateway_status.write_failed', { orderId }, error)
  return { outcome: 'write_failed' }
}

async function applyOnce(
  admin: Client,
  order: GatewayOrder,
  to: PaymentStatus,
  transactionId: string | null,
): Promise<ApplyGatewayResult | 'raced'> {
  const from = order.payment_status
  if (from === 'paid' || from === 'refunded') {
    // Orders paid before the id was kept still hold our own reference.
    const samePayment =
      order.payment_ref === transactionId ||
      order.payment_ref === paymentReference(order.id)
    if (to === 'paid' && !samePayment) return { outcome: 'extra_charge' }
    // News about a charge that is not the one this order stands on.
    if (!samePayment) return { outcome: 'skipped' }
    if (to === 'paid' && from === 'paid' && order.status === 'cancelled') {
      await releaseCredit(admin, order)
      return { outcome: 'refund_due', newlyPaid: false }
    }
  }
  if (!canApplyPaymentStatus(from, to)) {
    logger.error('payments.gateway_status.skipped', {
      orderId: order.id,
      from,
      to,
    })
    return { outcome: 'skipped' }
  }
  // Two things are left unwritten because `cancelled` + `failed` is the only
  // record that the payment, and not a person, cancelled the order: a
  // `pending` notice never covers a `failed` one, and a declined charge never
  // marks an order somebody else had already cancelled.
  if (
    from === to ||
    to === 'pending' ||
    (to === 'failed' && order.status === 'cancelled') ||
    // Without a transaction there is only an unanswered order to close.
    (transactionId === null && order.status !== 'pending')
  )
    return { outcome: 'skipped' }

  const patch: OrderUpdate = { payment_status: to }
  // Only a charge has an id worth keeping; it goes in the same statement, so
  // two racing charges can never both believe they paid the order.
  if (to !== 'failed') patch.payment_ref = transactionId
  if (to === 'failed' && order.status === 'pending') patch.status = 'cancelled'
  if (to === 'paid' && order.status === 'pending' && !isStillExpected(order))
    patch.status = 'cancelled'
  if (to === 'paid' && order.status === 'cancelled') {
    const reopen = await claimReopening(admin, order)
    if (reopen === null) return { outcome: 'write_failed' }
    if (reopen) patch.status = 'pending'
  }

  const { data, error } = await admin
    .from('orders')
    .update(patch)
    .eq('id', order.id)
    .eq('payment_status', from)
    .eq('status', order.status)
    .select('id')
  if (error) return writeFailed(order.id, error)
  if (!data?.length) return 'raced'

  const status = patch.status ?? order.status
  if (to === 'paid' && status === 'cancelled') {
    await releaseCredit(admin, order)
    return { outcome: 'refund_due', newlyPaid: true }
  }
  return {
    outcome: 'applied',
    reopened: order.status === 'cancelled' && status === 'pending',
    newlyPaid: to === 'paid' && status === 'pending',
  }
}

function isWithinWindow(order: GatewayOrder): boolean {
  return Date.now() - Date.parse(order.created_at) <= PAYMENT_WINDOW_MS
}

/** Whether somebody still waits for this unpaid order. */
function isStillExpected(order: GatewayOrder): boolean {
  const at = scheduledTime(order)
  if (isWithinWindow(order) || (at !== null && at.getTime() > Date.now()))
    return true
  // A late notice of a payment made in time; without a usable time, it is late.
  const paidAfter = (order.approvedAt ?? NaN) - Date.parse(order.created_at)
  return paidAfter >= 0 && paidAfter <= PAYMENT_WINDOW_MS
}

/**
 * Whether a cancelled order may go back to the restaurant now that it is
 * paid, taking its referral credit again if it had one. Null when the
 * database could not say: the caller fails so the gateway retries.
 *
 * It must have been cancelled by its own failed payment, minutes ago, at a
 * store that can still cook it, and not replaced by a newer order of the same
 * customer there. That last one is also what keeps a coupon or a loyalty
 * reward, freed by the cancellation, from being spent twice.
 */
async function claimReopening(
  admin: Client,
  order: GatewayOrder,
): Promise<boolean | null> {
  if (order.payment_status !== 'failed' || !isWithinWindow(order)) return false
  const store = order.stores
  if (store?.status !== 'active') return false
  if (
    orderTimeIssue(
      { schedule: store.schedule, isOpen: store.is_open, now: new Date() },
      scheduledTime(order),
    )
  )
    return false

  if (order.customer_id) {
    const { data, error } = await admin
      .from('orders')
      .select('id')
      .eq('customer_id', order.customer_id)
      .eq('store_id', order.store_id)
      .neq('status', 'cancelled')
      .gt('created_at', order.created_at)
      .limit(1)
    if (error) {
      writeFailed(order.id, error)
      return null
    }
    if (data.length > 0) return false
  }

  if (order.credit_id) {
    // Taken before the order moves, so it is never spent twice. Idempotent:
    // a retry finds the credit already held by this same order.
    const { data, error } = await admin
      .from('customer_credits')
      .update({ used_order_id: order.id })
      .eq('id', order.credit_id)
      .or(`used_order_id.is.null,used_order_id.eq.${order.id}`)
      .select('id')
    if (error) {
      writeFailed(order.id, error)
      return null
    }
    if (data.length === 0) return false
  }
  return true
}

/**
 * Gives back a credit held by an order that is cancelled for good. The
 * database does it when the order is cancelled; this covers a reopening that
 * took it again and then could not be written. Best effort.
 */
async function releaseCredit(
  admin: Client,
  order: GatewayOrder,
): Promise<void> {
  if (!order.credit_id) return
  const { error } = await admin
    .from('customer_credits')
    .update({ used_order_id: null })
    .eq('id', order.credit_id)
    .eq('used_order_id', order.id)
  if (error)
    logger.error(
      'payments.gateway_status.credit_release_failed',
      { orderId: order.id },
      error,
    )
}
