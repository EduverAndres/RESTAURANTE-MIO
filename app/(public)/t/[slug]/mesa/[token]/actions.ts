'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { after } from 'next/server'
import { absoluteUrl } from '@/lib/site-url'
import { estimateEtaMinutes } from '@/lib/geo'
import { clientIp } from '@/lib/http/client-ip'
import { newOrderId } from '@/lib/cart'
import { secureCookieFlag } from '@/lib/http/secure-cookie'
import { logger } from '@/lib/log/logger'
import {
  buildOrderTotals,
  fetchCatalogue,
  orderItemRows,
  priceCartItems,
  recordPaymentResult,
} from '@/lib/orders/build-order'
import {
  GUEST_ORDERS_COOKIE,
  GUEST_ORDERS_MAX_AGE_SECONDS,
  addGuestOrder,
  parseGuestOrders,
  serializeGuestOrders,
} from '@/lib/orders/guest-orders'
import {
  answerForSentOrder,
  type OrderAttemptResult,
} from '@/lib/orders/sent-order'
import { paymentSettled } from '@/lib/orders/transitions'
import { getPaymentProvider, type CreatePaymentInput } from '@/lib/payments'
import { newOrderMessage } from '@/lib/push/messages'
import { sendPushToStoreOwner } from '@/lib/push/send'
import { checkTableOrderRateLimit } from '@/lib/rate-limit/table-orders'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { orderTimeIssue } from '@/lib/store/hours'
import { tableOrderPath } from '@/lib/tables/qr'
import { fetchTableByToken } from '@/lib/tables/server'
import {
  guestOrderNotes,
  tableOrderSchema,
  type TableOrderInput,
} from '@/lib/validations/table-order'

export interface TableRef {
  slug: string
  token: string
}

async function rememberGuestOrder(orderId: string) {
  const cookieStore = await cookies()
  const current = parseGuestOrders(cookieStore.get(GUEST_ORDERS_COOKIE)?.value)
  cookieStore.set(
    GUEST_ORDERS_COOKIE,
    serializeGuestOrders(addGuestOrder(current, orderId)),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: await secureCookieFlag(),
      path: '/',
      maxAge: GUEST_ORDERS_MAX_AGE_SECONDS,
    },
  )
}

/**
 * Creates a dine-in order from a table QR code. Runs as `anon` for guests
 * (the RLS policy allows pending anonymous table orders) and as the customer
 * when logged in. The table is re-resolved from the token, never trusted from
 * the client, and every price is re-derived from the catalogue.
 */
export async function placeTableOrder(
  ref: TableRef,
  input: TableOrderInput,
): Promise<OrderAttemptResult> {
  const parsed = tableOrderSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      error: issue?.message ?? 'Revisa los datos del pedido.',
      field: String(issue?.path[0] ?? ''),
    }
  }
  const values = parsed.data

  // The service role is needed after the insert (cleanup, short code, payment
  // status), so bail out before writing anything if it is not configured.
  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (error) {
    console.error('Admin client unavailable for table orders', error)
    return {
      ok: false,
      error:
        'No pudimos procesar el pedido en este momento. Inténtalo de nuevo.',
    }
  }

  // Throttled before anything is resolved or written. This action is the one
  // write in the app an unauthenticated caller can reach: a QR token is the
  // only credential, and a flood of `pending` orders buries a restaurant's
  // Kanban board. The limiter fails open (see `enforceRateLimit`), so a
  // broken counter table never stops a restaurant taking orders.
  const limit = await checkTableOrderRateLimit(admin, {
    token: ref.token,
    ip: clientIp(await headers()),
  })
  if (!limit.allowed) {
    logger.warn('table_order.rate_limited', {
      slug: ref.slug,
      retryAfterSeconds: limit.retryAfterSeconds,
    })
    return {
      ok: false,
      error:
        'Recibimos demasiados pedidos desde esta mesa. Espera unos minutos e inténtalo de nuevo.',
    }
  }

  const resolved = await fetchTableByToken(ref.slug, ref.token)
  if (!resolved) return { ok: false, error: 'Este código QR ya no es válido.' }
  const { store, table } = resolved
  // The order's id is in its link, so it proves nothing. The one the cart keeps
  // stays private: only who has it can be given that order again.
  const orderId = newOrderId(
    createHash('sha256').update(values.orderId).digest().subarray(0, 16),
  )

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const paymentInput = (
    order: { short_code: string },
    amount: number,
  ): CreatePaymentInput => ({
    orderId,
    shortCode: order.short_code,
    amount,
    currency: 'COP',
    customer: {
      id: user?.id ?? `guest_${orderId}`,
      email: user?.email ?? null,
      name: values.guestName,
    },
    returnUrl: absoluteUrl(tableOrderPath(ref.slug, ref.token, orderId)),
  })
  // A guest has no account to own the order: the table they sit at does.
  const answerIfSent = async () => {
    const answer = await answerForSentOrder(
      admin,
      orderId,
      {
        customerId: user?.id ?? null,
        table: { storeId: store.id, number: table.number },
      },
      paymentInput,
    )
    if (answer?.ok) await rememberGuestOrder(orderId)
    return answer
  }
  const sent = await answerIfSent()
  if (sent) return sent

  const timeIssue = orderTimeIssue({
    schedule: store.schedule,
    isOpen: store.is_open,
    now: new Date(),
  })
  if (timeIssue) return { ok: false, error: timeIssue }

  const catalogue = await fetchCatalogue(
    supabase,
    values.items.map((item) => item.productId),
  )
  const priced = priceCartItems(values.items, catalogue, store.id)
  if (!priced.ok) return priced

  const built = buildOrderTotals({
    items: priced.items,
    type: 'table',
    deliveryFee: Number(store.delivery_fee ?? 0),
    minOrder: Number(store.min_order ?? 0),
    storeName: store.name,
    tipPercent: 0,
  })
  if (!built.ok) return built
  const { totals } = built

  const provider = getPaymentProvider(values.paymentMethod)
  if (!provider)
    return {
      ok: false,
      error: 'Ese método de pago no está disponible.',
      field: 'paymentMethod',
    }

  const etaMinutes = estimateEtaMinutes({
    distanceKm: 0,
    prepTimeMin: store.prep_time_min ?? 20,
    type: 'table',
  })

  // Written with the service role once the QR token, the rate limit and the
  // prices were checked above: the API no longer accepts orders or items
  // from a session (20261119000100_lock_order_writes), so a guest cannot
  // skip the token by posting to the database directly.
  const anonymous = user === null
  const { error: orderError } = await admin.from('orders').insert({
    id: orderId,
    store_id: store.id,
    customer_id: user?.id ?? null,
    courier_id: null,
    address_id: null,
    type: 'table',
    table_number: table.number,
    status: 'pending',
    subtotal: totals.subtotal,
    delivery_fee: totals.deliveryFee,
    tip: totals.tip,
    payment_method: provider.method,
    payment_status: 'pending',
    notes: guestOrderNotes(values.guestName, values.notes, anonymous),
    estimated_at: new Date(Date.now() + etaMinutes * 60_000).toISOString(),
  })
  if (orderError) {
    const taken = orderError.code === '23505'
    const twin = taken ? await answerIfSent() : null
    if (twin) return twin
    console.error('Failed to create table order', orderError)
    return {
      ok: false,
      error: 'No pudimos crear el pedido. Inténtalo de nuevo.',
      ...(taken && { idSpent: true }),
    }
  }

  const { error: itemsError } = await admin
    .from('order_items')
    .insert(orderItemRows(orderId, priced.items))
  if (itemsError) {
    console.error('Failed to create table order items', itemsError)
    const { error: cleanupError } = await admin
      .from('orders')
      .delete()
      .eq('id', orderId)
    if (cleanupError) {
      console.error('Failed to remove table order without items', cleanupError)
    }
    return { ok: false, error: 'No pudimos guardar los productos del pedido.' }
  }

  // The short code is generated by the database and is not readable by the
  // anonymous inserter; fall back to a slice of the id if the read fails.
  const { data: created } = await admin
    .from('orders')
    .select('short_code')
    .eq('id', orderId)
    .maybeSingle()
  const shortCode = created?.short_code ?? orderId.slice(0, 8).toUpperCase()

  const payment = await provider.createPayment(
    paymentInput({ short_code: shortCode }, totals.total),
  )

  const recorded = await recordPaymentResult(admin, orderId, payment)
  if (recorded.failed) {
    return {
      ok: false,
      error: recorded.message,
      field: 'paymentMethod',
      ...(!recorded.unrecorded && { idSpent: true }),
    }
  }
  if (recorded.unrecorded)
    return {
      ok: false,
      unconfirmed: true,
      error:
        'No pudimos procesar el pedido en este momento. Inténtalo de nuevo.',
    }

  await rememberGuestOrder(orderId)
  revalidatePath('/dashboard')

  // An online payment is announced when the gateway confirms it, as in
  // `placeOrder`, so a kitchen never starts on an order that is never paid.
  if (
    paymentSettled({
      payment_method: provider.method,
      payment_status: payment.status,
    })
  ) {
    after(() =>
      sendPushToStoreOwner(store.id, newOrderMessage(shortCode, store.name)),
    )
  }

  return { ok: true, orderId, redirectUrl: payment.redirectUrl }
}
