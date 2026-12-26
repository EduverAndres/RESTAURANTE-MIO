import type { SupabaseClient } from '@supabase/supabase-js'
import { logger } from '@/lib/log/logger'
import { fromPush } from '@/lib/notifications/messages'
import { notify } from '@/lib/notifications/send'
import { paidAmountMatches } from '@/lib/payments/amount'
import {
  applyGatewayStatus,
  type GatewayOrder,
} from '@/lib/payments/wompi/apply-status'
import { newOrderMessage, refundDueMessage } from '@/lib/push/messages'
import { sendPushToStoreOwner } from '@/lib/push/send'
import type { Database, Json } from '@/types/database'
import type { PaymentStatus } from '@/types/app'

/** One charge as a gateway reports it, whoever the gateway is. */
export interface GatewayTransaction {
  provider: 'wompi' | 'mercadopago'
  id: string
  reference: string
  /** In Wompi's words (`APPROVED`...), which the admin queue classifies. */
  status: string
  paymentStatus: PaymentStatus
  amountInCents: number | null
  approvedAt?: number
  payload: Json
}

export type SettleOutcome =
  | { outcome: 'applied'; reopened: boolean }
  | {
      outcome:
        | 'duplicate'
        | 'store_failed'
        | 'apply_failed'
        | 'order_not_found'
        | 'amount_mismatch'
        | 'refund_due'
        | 'extra_charge'
    }

type Client = SupabaseClient<Database>

const UNIQUE_VIOLATION = '23505'

/**
 * Whether a replayed delivery of this transaction still has work to do, or
 * null when the row cannot be read back.
 *
 * The insert hit the unique constraint, so the row exists. It is only a real
 * duplicate if an earlier delivery also managed to settle it; a row with
 * `applied_at IS NULL` was stored and then lost (a failed orders-UPDATE, a
 * crash between the two writes) or still waits for a person. Applying it
 * again is safe either way: the order remembers which charge paid it.
 */
async function storedEventNeedsApply(
  admin: Client,
  transaction: GatewayTransaction,
): Promise<boolean | null> {
  const { data, error } = await admin
    .from('payment_events')
    .select('applied_at')
    .eq('provider', transaction.provider)
    .eq('event_id', transaction.id)
    .eq('status', transaction.status)
    .maybeSingle()
  if (error) {
    logger.error(
      'payments.settle.event_readback_failed',
      { eventId: transaction.id, status: transaction.status },
      error,
    )
    return null
  }
  return data?.applied_at === null
}

/**
 * Stamps `applied_at` once nothing is left to do about the event. A failure
 * here is logged but not propagated: the order is already correct, and the
 * worst case is that a later replay finds nothing to change.
 *
 * Money that went back settles every event of that transaction, including an
 * approval that was waiting to be refunded.
 */
async function markEventApplied(
  admin: Client,
  transaction: GatewayTransaction,
): Promise<void> {
  const update = admin
    .from('payment_events')
    .update({ applied_at: new Date().toISOString() })
    .eq('provider', transaction.provider)
    .eq('event_id', transaction.id)
    .is('applied_at', null)
  const { error } = await (transaction.paymentStatus === 'refunded'
    ? update
    : update.eq('status', transaction.status))
  if (error) {
    logger.error(
      'payments.settle.mark_applied_failed',
      { eventId: transaction.id, status: transaction.status },
      error,
    )
  }
}

/**
 * The one way a gateway transaction reaches an order: stored for idempotency
 * and audit, checked against the order total, applied, and stamped only when
 * nobody has anything left to do. What needs a person (`order_not_found`,
 * `amount_mismatch`, `refund_due`, `extra_charge`) keeps `applied_at` NULL,
 * which is what puts it in the admin queue, and is logged as an error, which
 * is what reaches the error reporter.
 *
 * `store_failed` (nothing persisted) and `apply_failed` (persisted, order not
 * updated) mean "try again": a webhook answers 5xx for both.
 *
 * `defer` runs the notifications; pages pass `after` so they never wait.
 */
export async function settleGatewayTransaction(
  admin: Client,
  order: GatewayOrder | null,
  transaction: GatewayTransaction,
  defer: (task: () => Promise<void>) => unknown = (task) => task(),
): Promise<SettleOutcome> {
  const context = {
    provider: transaction.provider,
    eventId: transaction.id,
    orderId: order?.id ?? null,
  }
  const { error: insertError } = await admin.from('payment_events').insert({
    provider: transaction.provider,
    event_id: transaction.id,
    reference: transaction.reference,
    status: transaction.status,
    amount_in_cents: transaction.amountInCents,
    order_id: order?.id ?? null,
    payload: transaction.payload,
  })
  if (insertError) {
    if (insertError.code !== UNIQUE_VIOLATION) {
      logger.error('payments.settle.store_failed', context, insertError)
      return { outcome: 'store_failed' }
    }
    const needsApply = await storedEventNeedsApply(admin, transaction)
    if (needsApply === null) return { outcome: 'store_failed' }
    if (!needsApply) return { outcome: 'duplicate' }
    // Stored but never settled: fall through and heal the order.
  }

  if (!order) {
    logger.error('payments.settle.order_not_found', context)
    return { outcome: 'order_not_found' }
  }
  if (!paidAmountMatches(order.total, transaction.amountInCents)) {
    logger.error('payments.settle.amount_mismatch', {
      ...context,
      expectedTotal: order.total,
      receivedCents: transaction.amountInCents,
    })
    return { outcome: 'amount_mismatch' }
  }

  const applied = await applyGatewayStatus(
    admin,
    { ...order, approvedAt: transaction.approvedAt },
    transaction.paymentStatus,
    transaction.id,
  )
  if (applied.outcome === 'write_failed') return { outcome: 'apply_failed' }

  if (applied.outcome === 'refund_due' || applied.outcome === 'extra_charge') {
    logger.error(`payments.settle.${applied.outcome}`, context)
    const { customer_id: customerId } = order
    if (applied.outcome === 'refund_due' && applied.newlyPaid && customerId) {
      await defer(async () => {
        await notify(
          { userIds: [customerId] },
          fromPush(
            'order_update',
            refundDueMessage(order.short_code, order.id),
          ),
        )
      })
    }
    return { outcome: applied.outcome }
  }

  await markEventApplied(admin, transaction)

  if (applied.outcome === 'applied' && applied.newlyPaid) {
    // The payment of an order waiting for the restaurant was just confirmed
    // — on time, or on an auto-cancelled order now back to `pending`: the
    // merchant must see it as a fresh order.
    await defer(async () => {
      try {
        await sendPushToStoreOwner(
          order.store_id,
          newOrderMessage(order.short_code, order.stores?.name ?? 'Tu tienda'),
        )
      } catch (error) {
        logger.error('payments.settle.notify_failed', context, error)
      }
    })
  }
  return {
    outcome: 'applied',
    reopened: applied.outcome === 'applied' && applied.reopened,
  }
}
