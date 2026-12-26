import 'server-only'

import { after } from 'next/server'
import { mercadopagoConfigured } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import { fetchMercadoPagoPayments } from '@/lib/payments/mercadopago/search'
import { mercadopagoProvider } from '@/lib/payments/providers/mercadopago'
import {
  settleGatewayTransaction,
  type GatewayTransaction,
} from '@/lib/payments/settle'
import type { PaymentResult } from '@/lib/payments/types'
import {
  GATEWAY_ORDER_SELECT,
  PAYMENT_WINDOW_MS,
} from '@/lib/payments/wompi/apply-status'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'
import type { PaymentStatus } from '@/types/app'

export interface MercadoPagoReconcileResult {
  paymentStatus: PaymentStatus
  /** True when our database failed; the webhook asks for a retry then. */
  writeFailed?: boolean
}

export interface MercadoPagoReconcileDependencies {
  /** Gateway lookup; injectable so the flow is testable without a network. */
  verifyPayment?: (paymentId: string) => Promise<PaymentResult>
  findPayments?: typeof fetchMercadoPagoPayments
}

/** Mercado Pago payment ids are numeric. Anything else is not worth a call. */
const PAYMENT_ID_PATTERN = /^\d{1,20}$/

/** Mercado Pago's outcome in the words `payment_events` is classified by. */
const EVENT_STATUS: Record<PaymentStatus, string> = {
  paid: 'APPROVED',
  failed: 'DECLINED',
  refunded: 'VOIDED',
  pending: 'PENDING',
}

/** One Mercado Pago payment, ready for `settleGatewayTransaction`. */
export function mercadoPagoTransaction(
  paymentId: string,
  payment: PaymentResult,
): GatewayTransaction {
  return {
    provider: 'mercadopago',
    id: paymentId,
    reference: payment.reference,
    status: EVENT_STATUS[payment.status],
    paymentStatus: payment.status,
    amountInCents: payment.amountCents ?? null,
    payload: payment as unknown as Json,
  }
}

/**
 * Re-checks a Mercado Pago payment from the order return page
 * (`back_urls` add `?payment_id=…`) and applies it through the same guarded
 * transition Wompi uses. Without it the webhook was the only path: when it
 * did not arrive (wrong notification URL, an http-only server, a dropped
 * delivery) a paid order stayed "pendiente" forever.
 *
 * The payment is read from Mercado Pago's API, never trusted from the query
 * string, and must carry this order's short code as `external_reference`.
 * Silent no-op when Mercado Pago is not configured or the order is not a
 * Mercado Pago order.
 */
export async function reconcileMercadoPagoPayment(
  orderId: string,
  paymentId: string,
  {
    verifyPayment = (id) => mercadopagoProvider.verifyPayment(id),
    findPayments = fetchMercadoPagoPayments,
  }: MercadoPagoReconcileDependencies = {},
): Promise<MercadoPagoReconcileResult | null> {
  if (!mercadopagoConfigured()) return null
  if (!PAYMENT_ID_PATTERN.test(paymentId)) return null

  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (error) {
    logger.error('mercadopago.reconcile.admin_unavailable', { orderId }, error)
    return null
  }

  const { data: order, error } = await admin
    .from('orders')
    .select(GATEWAY_ORDER_SELECT)
    .eq('id', orderId)
    .eq('payment_method', 'mercadopago')
    .maybeSingle()
  if (error) {
    logger.error('mercadopago.reconcile.order_read_failed', { orderId }, error)
    return { paymentStatus: 'pending', writeFailed: true }
  }
  if (!order) return null

  const payment = await verifyPayment(paymentId)
  if (payment.reference !== order.short_code) {
    logger.error('mercadopago.reconcile.reference_mismatch', {
      orderId,
      paymentReference: payment.reference,
    })
    return null
  }
  // `pending` is where the order already is: nothing to write.
  if (payment.status === 'pending') return { paymentStatus: 'pending' }

  // Only a late notice needs the approval time, which a plain read omits.
  const late = Date.now() - Date.parse(order.created_at) > PAYMENT_WINDOW_MS
  const found = late ? await findPayments(order.short_code) : null
  const approvedAt = found?.find(({ id }) => id === paymentId)?.approvedAt

  // The order keeps Mercado Pago's payment id, which a refund needs; the
  // merchant is told after the response is sent.
  const { outcome } = await settleGatewayTransaction(
    admin,
    order,
    { ...mercadoPagoTransaction(paymentId, payment), approvedAt },
    after,
  )
  if (outcome === 'amount_mismatch') return null
  if (outcome === 'store_failed' || outcome === 'apply_failed')
    return { paymentStatus: payment.status, writeFailed: true }
  return { paymentStatus: payment.status }
}
