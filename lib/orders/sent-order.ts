import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import {
  ATTEMPT_CLOSED_ERROR,
  PAYMENT_REJECTED_ERROR,
} from '@/lib/orders/build-order'
import { paymentSettled } from '@/lib/orders/transitions'
import { getPaymentProvider, type CreatePaymentInput } from '@/lib/payments'
import { newOrderMessage } from '@/lib/push/messages'
import { sendPushToStoreOwner } from '@/lib/push/send'
import type { Database } from '@/types/database'

/** What confirming an order answers, at the checkout and at a table. */
export type OrderAttemptResult =
  | {
      ok: true
      orderId: string
      redirectUrl?: string
      /** An earlier attempt had already created this order. */
      repeated?: true
      /** It is over: whatever is confirmed next is another order. */
      idSpent?: true
    }
  | {
      ok: false
      error: string
      field?: string
      /** Nothing can be ordered under this id any more: retry with a new one. */
      idSpent?: true
      /** What was sent may have been written: the same as a lost answer. */
      unconfirmed?: true
    }

/**
 * Past it, an attempt counts as dead. Its only call outside, the payment
 * gateway, gives up well before; one that is still alive finds its order
 * cancelled when it records the payment, and stops (recordPaymentResult).
 */
const ATTEMPT_MAX_MS = 60_000

/**
 * Gives back the referral credit held by a cancelled order. The database does
 * it at the moment of cancelling, but only if the order already names its
 * credit: an attempt cut short after claiming one never wrote that name.
 */
export async function releaseCredit(
  admin: SupabaseClient<Database>,
  orderId: string,
): Promise<void> {
  const { error } = await admin
    .from('customer_credits')
    .update({ used_order_id: null })
    .eq('used_order_id', orderId)
  if (error) console.error('Failed to release a referral credit', error)
}

/**
 * The answer for an id already sent by `owner`, or null when none of their
 * orders has it. Somebody else's order is null too: the insert then fails on
 * the taken id without a word about whose it is.
 */
export async function answerForSentOrder(
  admin: SupabaseClient<Database>,
  orderId: string,
  owner: {
    customerId: string | null
    table?: { storeId: string; number: number }
  },
  paymentInput: (
    order: { id: string; short_code: string },
    amount: number,
  ) => CreatePaymentInput,
): Promise<OrderAttemptResult | null> {
  const byId = admin
    .from('orders')
    .select(
      'id, short_code, status, total, payment_method, payment_status, payment_ref, created_at, store_id, stores(name)',
    )
    .eq('id', orderId)
    .match(
      owner.table
        ? { store_id: owner.table.storeId, table_number: owner.table.number }
        : {},
    )
  const { data: order, error } = await (
    owner.customerId === null
      ? byId.is('customer_id', null)
      : byId.eq('customer_id', owner.customerId)
  ).maybeSingle()
  if (error) {
    console.error('Failed to look up a sent order', error)
    return {
      ok: false,
      error:
        'No pudimos procesar el pedido en este momento. Inténtalo de nuevo.',
    }
  }
  if (!order) return null

  if (order.status === 'delivered')
    return { ok: true, orderId: order.id, repeated: true, idSpent: true }

  let cancelled = order.status === 'cancelled'
  // The payment reference is the last thing an attempt writes, before anyone
  // is told about the order. Without it the items or the discount may be
  // missing, so it is never passed off as the one the customer confirmed.
  if (order.status === 'pending' && order.payment_ref === null) {
    if (Date.now() - Date.parse(order.created_at) > ATTEMPT_MAX_MS) {
      const { data: closed, error: cancelError } = await admin
        .from('orders')
        .update({ status: 'cancelled' })
        .eq('id', order.id)
        .eq('status', 'pending')
        .is('payment_ref', null)
        .select('id')
      if (cancelError)
        console.error('Failed to cancel an unfinished order', cancelError)
      cancelled = Boolean(closed?.length)
    }
    if (!cancelled)
      return {
        ok: false,
        error:
          'Todavía estamos registrando tu pedido. Espera un minuto y vuelve a confirmar: no se creará dos veces.',
      }
  }
  if (cancelled) {
    await releaseCredit(admin, order.id)
    return { ok: false, error: ATTEMPT_CLOSED_ERROR, idSpent: true }
  }

  // The payment page may be what the lost answer was carrying.
  const payment =
    order.payment_status === 'pending'
      ? await getPaymentProvider(order.payment_method)?.createPayment(
          paymentInput(order, Number(order.total)),
        )
      : undefined
  if (payment?.status === 'failed')
    return { ok: false, error: payment.message ?? PAYMENT_REJECTED_ERROR }
  // The attempt may have ended before this notice; a second one replaces it.
  if (order.status === 'pending' && paymentSettled(order))
    after(() =>
      sendPushToStoreOwner(
        order.store_id,
        newOrderMessage(order.short_code, order.stores?.name ?? 'Tu tienda'),
      ),
    )
  return {
    ok: true,
    orderId: order.id,
    redirectUrl: payment?.redirectUrl,
    repeated: true,
  }
}
