import 'server-only'

import { logger } from '@/lib/log/logger'
import { fromPush } from '@/lib/notifications/messages'
import { notify } from '@/lib/notifications/send'
import { mercadoPagoTransaction } from '@/lib/payments/mercadopago/reconcile'
import {
  fetchMercadoPagoPayments,
  type FoundPayment,
} from '@/lib/payments/mercadopago/search'
import {
  settleGatewayTransaction,
  type GatewayTransaction,
} from '@/lib/payments/settle'
import {
  GATEWAY_ORDER_SELECT,
  PAYMENT_WINDOW_MS,
  applyGatewayStatus,
  type GatewayOrder,
} from '@/lib/payments/wompi/apply-status'
import {
  fetchWompiTransactionsByReference,
  type WompiTransactionData,
} from '@/lib/payments/wompi/provider'
import { mapWompiStatus, paymentReference } from '@/lib/payments/wompi/status'
import { abandonedPaymentMessage } from '@/lib/push/messages'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'
import type { PaymentMethod } from '@/types/app'

/** Orders asked about at once, and for how long new ones are taken up. */
const BATCH_SIZE = 25
const RUN_BUDGET_MS = 30_000

/** In random order, so orders that never resolve cannot hold up the rest. */
async function runInBatches<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
  const deadline = Date.now() + RUN_BUDGET_MS
  const results: T[] = []
  tasks.sort(() => Math.random() - 0.5)
  while (tasks.length > 0 && Date.now() < deadline) {
    const batch = tasks.splice(0, BATCH_SIZE)
    results.push(...(await Promise.all(batch.map((task) => task()))))
  }
  return results
}

export interface AbandonedPaymentsDependencies {
  /** Gateway searches, null for "we do not know"; injectable for tests. */
  findWompi?: (reference: string) => Promise<WompiTransactionData[] | null>
  findMercadoPago?: (shortCode: string) => Promise<FoundPayment[] | null>
}

export interface AbandonedPaymentsResult {
  checked: number
  /** Closed because nobody was charged. */
  cancelled: number
  /** Left for the next run: the gateway did not answer. */
  unknown: number
  /** Asked about and not closed: charged, in process or already moved on. */
  left: number
}

type AbandonedOrder = GatewayOrder & { payment_method: PaymentMethod }

/**
 * Closes the online orders nobody finished paying. Nothing calls it yet.
 *
 * The gateway is asked first. A charge we were never told about goes down the
 * same path as its notice would have; an order is cancelled only when every
 * attempt failed or there was none; anything else waits for the next run.
 * Every write is conditional on the row it read, so two copies running at
 * once cancel, and tell the customer, once.
 */
export async function closeAbandonedPayments({
  findWompi = fetchWompiTransactionsByReference,
  findMercadoPago = fetchMercadoPagoPayments,
}: AbandonedPaymentsDependencies = {}): Promise<AbandonedPaymentsResult> {
  const admin = createAdminClient()
  const { data: orders, error } = await admin
    .from('orders')
    .select(`${GATEWAY_ORDER_SELECT}, payment_method`)
    .in('payment_method', ['wompi', 'mercadopago'])
    .eq('status', 'pending')
    .eq('payment_status', 'pending')
    .lt('created_at', new Date(Date.now() - PAYMENT_WINDOW_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(1000)
  if (error) throw error

  const find = async (
    order: AbandonedOrder,
  ): Promise<GatewayTransaction[] | null> => {
    if (order.payment_method === 'mercadopago') {
      const found = await findMercadoPago(order.short_code)
      return (
        found?.map(({ id, payment, approvedAt }) => ({
          ...mercadoPagoTransaction(id, payment),
          approvedAt,
        })) ?? null
      )
    }
    const found = await findWompi(paymentReference(order.id))
    return (
      found?.map((transaction) => ({
        provider: 'wompi' as const,
        id: transaction.id,
        reference: transaction.reference,
        status: transaction.status,
        paymentStatus: mapWompiStatus(transaction.status).paymentStatus,
        amountInCents: transaction.amount_in_cents,
        approvedAt: Date.parse(transaction.finalized_at ?? ''),
        payload: transaction as unknown as Json,
      })) ?? null
    )
  }

  const close = async (
    order: AbandonedOrder,
  ): Promise<'cancelled' | 'unknown' | 'left'> => {
    const transactions = await find(order)
    if (!transactions) return 'unknown'

    const charges = transactions.filter((t) => t.paymentStatus === 'paid')
    for (const charge of charges)
      await settleGatewayTransaction(admin, order, charge)
    if (
      charges.length > 0 ||
      transactions.some((t) => t.paymentStatus === 'pending')
    )
      return 'left'

    const applied = await applyGatewayStatus(admin, order, 'failed', null)
    if (applied.outcome === 'write_failed') return 'unknown'
    if (applied.outcome !== 'applied') return 'left'
    if (order.customer_id)
      await notify(
        { userIds: [order.customer_id] },
        fromPush(
          'order_update',
          abandonedPaymentMessage(order.short_code, order.id),
        ),
      )
    return 'cancelled'
  }

  const outcomes = await runInBatches(
    orders.map((order) => async () => {
      try {
        return await close(order)
      } catch (closeError) {
        logger.error(
          'payments.abandoned.failed',
          { orderId: order.id },
          closeError,
        )
        return 'unknown'
      }
    }),
  )
  const result = {
    checked: outcomes.length,
    cancelled: outcomes.filter((outcome) => outcome === 'cancelled').length,
    unknown: outcomes.filter((outcome) => outcome === 'unknown').length,
    left: outcomes.filter((outcome) => outcome === 'left').length,
  }
  logger.info('payments.abandoned.done', result)
  return result
}
