import 'server-only'

import { after } from 'next/server'
import { wompiConfigured } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import { settleGatewayTransaction } from '@/lib/payments/settle'
import { GATEWAY_ORDER_SELECT } from '@/lib/payments/wompi/apply-status'
import {
  fetchWompiTransaction,
  type WompiTransactionData,
} from '@/lib/payments/wompi/provider'
import { mapWompiStatus, paymentReference } from '@/lib/payments/wompi/status'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'
import type { PaymentStatus } from '@/types/app'

export interface ReconcileResult {
  paymentStatus: PaymentStatus
}

export interface ReconcileDependencies {
  /** Gateway lookup; injectable so the flow is testable without a network. */
  fetchTransaction?: (
    transactionId: string,
  ) => Promise<WompiTransactionData | null>
}

/**
 * Re-checks a Wompi transaction from the order return page and applies the
 * result through the same guard the webhook uses, in case the webhook has
 * not arrived yet (or never will, e.g. in local development without a
 * public URL). Silent no-op when Wompi is not configured, the order is not
 * a Wompi order, or the gateway's reference does not match ours.
 */
export async function reconcileWompiTransaction(
  orderId: string,
  transactionId: string,
  { fetchTransaction = fetchWompiTransaction }: ReconcileDependencies = {},
): Promise<ReconcileResult | null> {
  if (!wompiConfigured()) return null

  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (error) {
    logger.error('wompi.reconcile.admin_unavailable', { orderId }, error)
    return null
  }

  const { data: order, error } = await admin
    .from('orders')
    .select(GATEWAY_ORDER_SELECT)
    .eq('id', orderId)
    .eq('payment_method', 'wompi')
    .maybeSingle()
  if (error)
    logger.error('wompi.reconcile.order_read_failed', { orderId }, error)
  if (!order) return null

  const transaction = await fetchTransaction(transactionId)
  if (!transaction) return null
  if (transaction.reference !== paymentReference(order.id)) {
    logger.error('wompi.reconcile.reference_mismatch', {
      orderId,
      transactionReference: transaction.reference,
    })
    return null
  }

  const { paymentStatus } = mapWompiStatus(transaction.status)
  // `pending` is where the order already is: nothing to write.
  if (paymentStatus === 'pending') return { paymentStatus }

  // The merchant is told after the page response is sent.
  const { outcome } = await settleGatewayTransaction(
    admin,
    order,
    {
      provider: 'wompi',
      id: transaction.id,
      reference: transaction.reference,
      status: transaction.status,
      paymentStatus,
      amountInCents: transaction.amount_in_cents,
      approvedAt: Date.parse(transaction.finalized_at ?? ''),
      payload: transaction as unknown as Json,
    },
    after,
  )
  return outcome === 'amount_mismatch' ? null : { paymentStatus }
}
