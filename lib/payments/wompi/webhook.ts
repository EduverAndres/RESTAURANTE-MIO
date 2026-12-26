import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@/lib/dashboard/active-store'
import { logger } from '@/lib/log/logger'
import {
  settleGatewayTransaction,
  type SettleOutcome,
} from '@/lib/payments/settle'
import { GATEWAY_ORDER_SELECT } from '@/lib/payments/wompi/apply-status'
import type { WompiEvent } from '@/lib/payments/wompi/signature'
import {
  mapWompiStatus,
  orderIdFromReference,
} from '@/lib/payments/wompi/status'
import type { Database, Json } from '@/types/database'

interface WompiTransaction {
  id: string
  status: string
  reference: string
  amount_in_cents: number
}

export type WompiEventOutcome = { outcome: 'ignored' } | SettleOutcome

function transactionOf(event: WompiEvent): WompiTransaction | null {
  const data = event.data as { transaction?: WompiTransaction } | null
  return data?.transaction ?? null
}

/**
 * Processes an already checksum-verified Wompi event: resolves the order from
 * the reference and settles the transaction (lib/payments/settle.ts), the
 * same way the return page does. Assumes the caller (the route handler)
 * already verified the checksum and the environment.
 *
 * An order that cannot be read is not an order that does not exist: it
 * answers `store_failed`, so the route asks Wompi for another delivery.
 */
export async function handleWompiEvent(
  admin: SupabaseClient<Database>,
  event: WompiEvent,
): Promise<WompiEventOutcome> {
  if (event.event !== 'transaction.updated') return { outcome: 'ignored' }

  const transaction = transactionOf(event)
  if (!transaction) return { outcome: 'ignored' }

  const orderId = orderIdFromReference(transaction.reference)
  const { data: order, error } =
    orderId && isUuid(orderId)
      ? await admin
          .from('orders')
          .select(GATEWAY_ORDER_SELECT)
          .eq('id', orderId)
          .eq('payment_method', 'wompi')
          .maybeSingle()
      : { data: null, error: null }
  if (error) {
    logger.error('wompi.webhook.order_read_failed', { orderId }, error)
    return { outcome: 'store_failed' }
  }

  return settleGatewayTransaction(admin, order, {
    provider: 'wompi',
    id: transaction.id,
    reference: transaction.reference,
    status: transaction.status,
    paymentStatus: mapWompiStatus(transaction.status).paymentStatus,
    amountInCents: transaction.amount_in_cents,
    approvedAt: event.timestamp * 1000, // signed, unlike `sent_at`
    payload: event as unknown as Json,
  })
}
