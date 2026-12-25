'use server'

import type { User } from '@supabase/supabase-js'
import { after } from 'next/server'
import {
  fetchMyCorporateBudget,
  precheckCorporateCharge,
  type CorporateBudget,
} from '@/lib/companies/server'
import { CORPORATE_REJECTION_MESSAGES } from '@/lib/companies/vocabulary'
import { estimateEtaMinutes, haversineKm, isWithinRadius } from '@/lib/geo'
import {
  PAYMENT_REJECTED_ERROR,
  buildOrderTotals,
  fetchCatalogue,
  orderItemRows,
  priceCartItems,
  recordPaymentResult,
} from '@/lib/orders/build-order'
import {
  couponUsage,
  loadCoupon,
  loyaltyCard,
  openCredits,
  resolveDiscounts,
  type AvailableCredit,
  type LoyaltyCard,
} from '@/lib/orders/discounts-server'
import type { CouponRule, CouponUsage } from '@/lib/discounts'
import { logger } from '@/lib/log/logger'
import { getPaymentProvider, type CreatePaymentInput } from '@/lib/payments'
import { orderEta } from '@/lib/orders/schedule'
import { paymentSettled } from '@/lib/orders/transitions'
import { newOrderMessage } from '@/lib/push/messages'
import { sendPushToStoreOwner } from '@/lib/push/send'
import {
  COUPON_CHECK_POLICY,
  ORDER_CREATE_POLICY,
  rateLimitIdentifier,
} from '@/lib/rate-limit/policy'
import {
  enforceRateLimit,
  postgresRateLimitStore,
} from '@/lib/rate-limit/store'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { absoluteUrl } from '@/lib/site-url'
import { orderTimeIssue } from '@/lib/store/hours'
import { colombianMobileSchema } from '@/lib/validations/auth'
import { checkoutSchema, type CheckoutInput } from '@/lib/validations/checkout'
import type { PaymentMethod } from '@/types/app'
import type { Json } from '@/types/database'

export interface CheckoutStore {
  id: string
  slug: string
  name: string
  isOpen: boolean
  schedule: Json
  minOrder: number
  deliveryFee: number
  deliveryRadiusKm: number
  prepTimeMin: number
  lat: number | null
  lng: number | null
  whatsappPhone: string | null
}

/** Null when the store is not selling; throws when it could not be read. */
export async function getCheckoutStore(
  storeId: string,
): Promise<CheckoutStore | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('stores')
    .select(
      'id, slug, name, is_open, schedule, min_order, delivery_fee, delivery_radius_km, prep_time_min, lat, lng, whatsapp_phone',
    )
    .eq('id', storeId)
    .eq('status', 'active')
    .maybeSingle()
  if (error)
    throw new Error('Failed to load the checkout store', { cause: error })
  if (!data) return null
  return {
    id: data.id,
    slug: data.slug,
    name: data.name,
    isOpen: Boolean(data.is_open),
    schedule: data.schedule,
    minOrder: Number(data.min_order ?? 0),
    deliveryFee: Number(data.delivery_fee ?? 0),
    deliveryRadiusKm: Number(data.delivery_radius_km ?? 5),
    prepTimeMin: data.prep_time_min ?? 20,
    lat: data.lat,
    lng: data.lng,
    whatsappPhone: data.whatsapp_phone,
  }
}

export interface CheckoutPerks {
  loyalty: LoyaltyCard | null
  credits: AvailableCredit[]
}

/**
 * What the signed-in customer can spend at this store: a completed stamp
 * card, and referral credits. Read under their own RLS.
 */
export async function getCheckoutPerks(
  storeId: string,
): Promise<CheckoutPerks> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { loyalty: null, credits: [] }
  try {
    const [loyalty, credits] = await Promise.all([
      loyaltyCard(supabase, storeId, user.id),
      openCredits(supabase, user.id),
    ])
    return { loyalty, credits }
  } catch {
    return { loyalty: null, credits: [] }
  }
}

export type CouponCheckResult =
  | { ok: true; code: string; rule: CouponRule; usage: CouponUsage }
  | { ok: false; error: string }

const COUPON_RATE_LIMITED =
  'Probaste demasiados cupones. Espera unos minutos e inténtalo de nuevo.'

/** Spends one coupon attempt from the account's budget; true when allowed. */
async function allowCouponAttempt(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<boolean> {
  const decision = await enforceRateLimit(postgresRateLimitStore(admin), [
    {
      policy: COUPON_CHECK_POLICY,
      identifier: rateLimitIdentifier('user', userId),
    },
  ])
  return decision.allowed
}

/**
 * Looks a coupon up so the summary can show its discount. The checkout
 * applies the same rule again on submit: this is a preview, not a promise.
 */
export async function checkCoupon(
  storeId: string,
  code: string,
): Promise<CouponCheckResult> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return { ok: false, error: 'Tu sesión expiró. Inicia sesión de nuevo.' }
  try {
    const admin = createAdminClient()
    if (!(await allowCouponAttempt(admin, user.id)))
      return { ok: false, error: COUPON_RATE_LIMITED }
    const coupon = await loadCoupon(admin, storeId, code)
    if (!coupon)
      return { ok: false, error: 'Ese cupón no existe en este negocio.' }
    const usage = await couponUsage(admin, coupon.id, user.id)
    const rule: CouponRule = {
      kind: coupon.kind,
      value: coupon.value,
      min_order: coupon.min_order,
      starts_at: coupon.starts_at,
      ends_at: coupon.ends_at,
      max_uses: coupon.max_uses,
      active: coupon.active,
    }
    return { ok: true, code: coupon.code, rule, usage }
  } catch {
    return {
      ok: false,
      error: 'No pudimos revisar el cupón. Inténtalo de nuevo.',
    }
  }
}

export type PlaceOrderResult =
  | {
      ok: true
      orderId: string
      redirectUrl?: string
      /** An earlier attempt had already created this order. */
      repeated?: true
    }
  | {
      ok: false
      error: string
      field?: string
      /** Nothing can be ordered under this id any more: retry with a new one. */
      idSpent?: true
    }

const TRY_AGAIN =
  'No pudimos procesar el pedido en este momento. Inténtalo de nuevo.'

/** Longer than any attempt takes: past it, nobody is still writing the order. */
const ATTEMPT_MAX_MS = 60_000

function paymentInput(
  order: { id: string; short_code: string },
  amount: number,
  user: User,
): CreatePaymentInput {
  return {
    orderId: order.id,
    shortCode: order.short_code,
    amount,
    currency: 'COP',
    customer: {
      id: user.id,
      email: user.email ?? null,
      name: user.user_metadata?.full_name ?? null,
    },
    returnUrl: absoluteUrl(`/orders/${order.id}`),
  }
}

/**
 * The answer for an id this customer already sent, or null when none of
 * their orders has it. Somebody else's order is null too: the insert then
 * fails on the taken id without a word about whose it is.
 */
async function answerForSentOrder(
  admin: ReturnType<typeof createAdminClient>,
  orderId: string,
  user: User,
): Promise<PlaceOrderResult | null> {
  const { data: order, error } = await admin
    .from('orders')
    .select(
      'id, short_code, status, total, payment_method, payment_status, payment_ref, created_at',
    )
    .eq('id', orderId)
    .eq('customer_id', user.id)
    .maybeSingle()
  if (error) {
    console.error('Failed to look up a sent order', error)
    return { ok: false, error: TRY_AGAIN }
  }
  if (!order) return null

  let closed = order.status === 'cancelled' || order.status === 'delivered'
  // The payment reference is the last thing an attempt writes. Without it the
  // items or the discount may be missing, so the order is never passed off as
  // the one the customer confirmed.
  if (order.status === 'pending' && order.payment_ref === null) {
    if (Date.now() - Date.parse(order.created_at) > ATTEMPT_MAX_MS) {
      const { data: cancelled } = await admin
        .from('orders')
        .update({ status: 'cancelled' })
        .eq('id', order.id)
        .eq('status', 'pending')
        .is('payment_ref', null)
        .select('id')
      closed = Boolean(cancelled?.length)
    }
    if (!closed)
      return {
        ok: false,
        error:
          'Todavía estamos registrando tu pedido. Espera un minuto y vuelve a confirmar: no se creará dos veces.',
      }
  }
  if (closed)
    return {
      ok: false,
      error:
        'Tu intento anterior ya se cerró. Confirma otra vez para crear un pedido nuevo.',
      idSpent: true,
    }

  // The payment page may be what the lost answer was carrying.
  const payment =
    order.payment_status === 'pending'
      ? await getPaymentProvider(order.payment_method)?.createPayment(
          paymentInput(order, Number(order.total), user),
        )
      : undefined
  if (payment?.status === 'failed')
    return { ok: false, error: payment.message ?? PAYMENT_REJECTED_ERROR }
  return {
    ok: true,
    orderId: order.id,
    redirectUrl: payment?.redirectUrl,
    repeated: true,
  }
}

/**
 * Creates an order from the client's cart. Prices, fees and availability are
 * re-derived from the database; the client only sends ids and quantities.
 */
export async function placeOrder(
  input: CheckoutInput,
): Promise<PlaceOrderResult> {
  const parsed = checkoutSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      error: issue?.message ?? 'Revisa los datos del pedido.',
      field: String(issue?.path[0] ?? ''),
    }
  }
  const values = parsed.data

  // The service role is needed after the insert (cleanup, payment status),
  // so bail out before writing anything if it is not configured.
  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (error) {
    console.error('Admin client unavailable for checkout', error)
    return { ok: false, error: TRY_AGAIN }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return { ok: false, error: 'Tu sesión expiró. Inicia sesión de nuevo.' }

  // First of all: a store that closed since, or a dish that ran out, does not
  // undo an order that is already placed.
  const sent = await answerForSentOrder(admin, values.orderId, user)
  if (sent) return sent

  // A company account pays only for an active member of a company: read
  // their membership with their own session before anything is priced.
  let corporate: CorporateBudget | null = null
  if (values.paymentMethod === 'corporate') {
    corporate = await fetchMyCorporateBudget(supabase)
    if (!corporate)
      return {
        ok: false,
        error: CORPORATE_REJECTION_MESSAGES.member_inactive,
        field: 'paymentMethod',
      }
  }

  const store = await getCheckoutStore(values.storeId)
  if (!store)
    return { ok: false, error: 'Este restaurante ya no está disponible.' }
  const now = new Date()
  const scheduledAt =
    values.schedule === 'scheduled' && values.scheduledAt
      ? new Date(values.scheduledAt)
      : null
  const timeIssue = orderTimeIssue({ ...store, now }, scheduledAt)
  if (timeIssue) return { ok: false, error: timeIssue, field: 'scheduledAt' }

  // Re-price every line from the catalogue.
  const catalogue = await fetchCatalogue(
    supabase,
    values.items.map((item) => item.productId),
  )
  const priced = priceCartItems(values.items, catalogue, store.id)
  if (!priced.ok) return priced
  const pricedItems = priced.items

  // Delivery address and radius.
  let address: {
    id: string
    lat: number | null
    lng: number | null
    line1: string
  } | null = null
  let distanceKm = 0
  if (values.type === 'delivery') {
    const { data } = await supabase
      .from('addresses')
      .select('id, lat, lng, line1')
      .eq('id', values.addressId ?? '')
      .eq('user_id', user.id)
      .maybeSingle()
    if (!data)
      return {
        ok: false,
        error: 'La dirección seleccionada no existe.',
        field: 'addressId',
      }
    address = data
    if (
      store.lat !== null &&
      store.lng !== null &&
      data.lat !== null &&
      data.lng !== null
    ) {
      distanceKm = haversineKm(
        { lat: store.lat, lng: store.lng },
        { lat: data.lat, lng: data.lng },
      )
      if (!isWithinRadius(distanceKm, store.deliveryRadiusKm)) {
        return {
          ok: false,
          error: `Esta dirección está fuera de la zona de entrega (${store.deliveryRadiusKm} km).`,
          field: 'addressId',
        }
      }
    }
  }

  const built = buildOrderTotals({
    items: pricedItems,
    type: values.type,
    deliveryFee: store.deliveryFee,
    minOrder: store.minOrder,
    storeName: store.name,
    tipPercent: values.tipPercent,
  })
  if (!built.ok) return built
  const { totals } = built

  // Submitting is the same oracle as the preview, so a code spends the same
  // budget here.
  if (values.couponCode && !(await allowCouponAttempt(admin, user.id)))
    return { ok: false, error: COUPON_RATE_LIMITED, field: 'couponCode' }

  // Coupon, loyalty reward and referral credit, re-derived here; the client
  // only sent a code and a checkbox.
  const discounts = await resolveDiscounts(supabase, admin, {
    storeId: store.id,
    userId: user.id,
    subtotal: totals.subtotal,
    couponCode: values.couponCode,
    useReward: values.useReward,
    corporate: corporate !== null,
  })
  if (!discounts.ok) return discounts

  const provider = getPaymentProvider(values.paymentMethod as PaymentMethod)
  if (!provider)
    return {
      ok: false,
      error: 'Ese método de pago no está disponible.',
      field: 'paymentMethod',
    }

  // The same limits the database checks on the charge, in the same order, so
  // the employee hears "over your budget" before an order exists. The
  // authorisation below decides again, under a lock.
  if (corporate) {
    const decision = precheckCorporateCharge(corporate, {
      total:
        totals.total - discounts.merchantDiscount - discounts.platformDiscount,
      subtotal: totals.subtotal,
      tip: totals.tip,
    })
    if (!decision.ok)
      return {
        ok: false,
        error: CORPORATE_REJECTION_MESSAGES[decision.reason],
        field: 'paymentMethod',
      }
  }

  const etaMinutes = estimateEtaMinutes({
    distanceKm,
    prepTimeMin: store.prepTimeMin,
    type: values.type,
  })
  const estimatedAt = orderEta({ scheduledAt, etaMinutes, now })

  const limit = await enforceRateLimit(postgresRateLimitStore(admin), [
    {
      policy: ORDER_CREATE_POLICY,
      identifier: rateLimitIdentifier('user', user.id),
    },
  ])
  if (!limit.allowed) {
    logger.warn('order.rate_limited', { userId: user.id })
    return {
      ok: false,
      error: `Hiciste muchos pedidos en poco tiempo. Vuelve a intentarlo en ${Math.ceil(limit.retryAfterSeconds / 60)} minutos.`,
    }
  }

  // The restaurant and the courier read the customer's phone from the
  // profile, so that is where it has to be before the order exists.
  if (values.type === 'delivery') {
    const { error } = await supabase
      .from('profiles')
      .update({ phone: colombianMobileSchema.parse(values.phone) })
      .eq('id', user.id)
    if (error) {
      console.error('Failed to save the delivery phone', error)
      return {
        ok: false,
        error: 'No pudimos guardar tu celular. Inténtalo de nuevo.',
        field: 'phone',
      }
    }
  }

  // Written with the service role: everything below was decided on this
  // server (the caller, the address, the prices). The API no longer lets a
  // session insert orders or items itself (20261119000100_lock_order_writes),
  // which is what stopped a client from posting an order already "paid".
  const { data: order, error: orderError } = await admin
    .from('orders')
    .insert({
      id: values.orderId,
      store_id: store.id,
      customer_id: user.id,
      address_id: address?.id ?? null,
      type: values.type,
      status: 'pending',
      subtotal: totals.subtotal,
      delivery_fee: totals.deliveryFee,
      tip: totals.tip,
      payment_method: provider.method,
      payment_status: 'pending',
      notes: values.notes || null,
      estimated_at: estimatedAt.toISOString(),
      ...(corporate
        ? {
            company_id: corporate.companyId,
            company_member_id: corporate.memberId,
            corporate_reference: values.corporateReference || null,
          }
        : {}),
    })
    .select('id, short_code')
    .single()

  if (orderError || !order) {
    // Unique violation: the id is taken, by a tap that arrived with this one
    // or by an order that is not theirs.
    const taken = orderError?.code === '23505'
    const twin = taken
      ? await answerForSentOrder(admin, values.orderId, user)
      : null
    if (twin) return twin
    console.error('Failed to create order', orderError)
    return {
      ok: false,
      error: 'No pudimos crear el pedido. Inténtalo de nuevo.',
      ...(taken && { idSpent: true }),
    }
  }

  const { error: itemsError } = await admin
    .from('order_items')
    .insert(orderItemRows(order.id, pricedItems))

  if (itemsError) {
    console.error('Failed to create order items', itemsError)
    const { error: cleanupError } = await admin
      .from('orders')
      .delete()
      .eq('id', order.id)
    if (cleanupError) {
      console.error('Failed to remove order without items', cleanupError)
    }
    return { ok: false, error: 'No pudimos guardar los productos del pedido.' }
  }

  // Discounts are written with the service role: the customer's own session
  // cannot set them (protect_order_discounts). The credit is claimed first
  // so two orders cannot spend it; if another order got there, this one
  // simply goes without it. The amount charged is the total the database
  // computed, never a second calculation.
  let chargeTotal = totals.total
  if (discounts.merchantDiscount > 0 || discounts.platformDiscount > 0) {
    let creditId = discounts.creditId
    let platformDiscount = discounts.platformDiscount
    if (creditId) {
      const { data: claimed } = await admin
        .from('customer_credits')
        .update({ used_order_id: order.id })
        .eq('id', creditId)
        .is('used_order_id', null)
        .select('id')
      if (!claimed || claimed.length === 0) {
        creditId = null
        platformDiscount = 0
      }
    }
    const { data: discounted, error: discountError } = await admin
      .from('orders')
      .update({
        merchant_discount: discounts.merchantDiscount,
        platform_discount: platformDiscount,
        coupon_id: discounts.couponId,
        loyalty_redeemed: discounts.loyaltyRedeemed,
        credit_id: creditId,
      })
      .eq('id', order.id)
      .select('total')
      .single()
    if (discountError || !discounted) {
      console.error('Failed to apply discounts', discountError)
      if (creditId) {
        await admin
          .from('customer_credits')
          .update({ used_order_id: null })
          .eq('id', creditId)
          .eq('used_order_id', order.id)
      }
      await admin.from('orders').delete().eq('id', order.id)
      return {
        ok: false,
        error: 'No pudimos aplicar el descuento. Inténtalo de nuevo.',
      }
    }
    chargeTotal = Number(discounted.total)
  }

  // Charge. Payment status is written with the service role because RLS
  // only lets customers cancel their orders.
  const payment = await provider.createPayment(
    paymentInput(order, chargeTotal, user),
  )

  const recorded = await recordPaymentResult(admin, order.id, payment)
  if (recorded.failed) {
    return {
      ok: false,
      error: recorded.message,
      field: 'paymentMethod',
      idSpent: true,
    }
  }

  // The restaurant hears about the order once nobody has to wait on the
  // payment: now for cash, corporate and other settled payments; an online
  // payment notifies when the gateway confirms it (applyGatewayStatus), so a
  // kitchen never starts on an order that is never paid.
  if (
    paymentSettled({
      payment_method: provider.method,
      payment_status: payment.status,
    })
  ) {
    after(() =>
      sendPushToStoreOwner(
        store.id,
        newOrderMessage(order.short_code, store.name),
      ),
    )
  }

  return { ok: true, orderId: order.id, redirectUrl: payment.redirectUrl }
}
