'use server'

import { after } from 'next/server'
import {
  fetchMyCorporateBudget,
  precheckCorporateCharge,
  type CorporateBudget,
} from '@/lib/companies/server'
import { CORPORATE_REJECTION_MESSAGES } from '@/lib/companies/vocabulary'
import { estimateEtaMinutes, haversineKm, isWithinRadius } from '@/lib/geo'
import {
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
import { getPaymentProvider } from '@/lib/payments'
import { fetchPlatformFees } from '@/lib/platform-fees'
import { serviceFeeFor } from '@/lib/pricing'
import { paymentSettled } from '@/lib/orders/transitions'
import { newOrderMessage } from '@/lib/push/messages'
import { sendPushToStoreOwner } from '@/lib/push/send'
import {
  COUPON_CHECK_POLICY,
  rateLimitIdentifier,
} from '@/lib/rate-limit/policy'
import {
  enforceRateLimit,
  postgresRateLimitStore,
} from '@/lib/rate-limit/store'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { absoluteUrl } from '@/lib/site-url'
import { checkoutSchema, type CheckoutInput } from '@/lib/validations/checkout'
import type { PaymentMethod } from '@/types/app'

export interface CheckoutStore {
  id: string
  slug: string
  name: string
  isOpen: boolean
  minOrder: number
  deliveryFee: number
  /** The platform's setting; `serviceFeeFor` says whether an order pays it. */
  serviceFee: number
  deliveryRadiusKm: number
  prepTimeMin: number
  lat: number | null
  lng: number | null
  whatsappPhone: string | null
}

export async function getCheckoutStore(
  storeId: string,
): Promise<CheckoutStore | null> {
  const supabase = await createClient()
  const [{ data }, fees] = await Promise.all([
    supabase
      .from('stores')
      .select(
        'id, slug, name, is_open, min_order, delivery_fee, delivery_radius_km, prep_time_min, lat, lng, whatsapp_phone',
      )
      .eq('id', storeId)
      .eq('status', 'active')
      .maybeSingle(),
    fetchPlatformFees(supabase),
  ])
  if (!data) return null
  return {
    id: data.id,
    slug: data.slug,
    name: data.name,
    isOpen: Boolean(data.is_open),
    minOrder: Number(data.min_order ?? 0),
    deliveryFee: Number(data.delivery_fee ?? 0),
    serviceFee: fees?.serviceFee ?? 0,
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
  | { ok: true; orderId: string; redirectUrl?: string }
  | { ok: false; error: string; field?: string }

const SERVICE_FEE_CHANGED: PlaceOrderResult = {
  ok: false,
  error:
    'La tarifa de servicio cambió. Revisa el nuevo total y confirma otra vez.',
  field: 'serviceFee',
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
    return {
      ok: false,
      error:
        'No pudimos procesar el pedido en este momento. Inténtalo de nuevo.',
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return { ok: false, error: 'Tu sesión expiró. Inicia sesión de nuevo.' }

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
  if (!store.isOpen)
    return { ok: false, error: 'El restaurante está cerrado en este momento.' }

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
    serviceFee: serviceFeeFor(
      values.type,
      values.paymentMethod,
      store.serviceFee,
    ),
  })
  if (!built.ok) return built
  const { totals } = built
  if (totals.serviceFee !== values.serviceFee) return SERVICE_FEE_CHANGED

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
  const estimatedAt =
    values.schedule === 'scheduled' && values.scheduledAt
      ? new Date(values.scheduledAt)
      : new Date(Date.now() + etaMinutes * 60_000)

  // Written with the service role: everything below was decided on this
  // server (the caller, the address, the prices). The API no longer lets a
  // session insert orders or items itself (20261119000100_lock_order_writes),
  // which is what stopped a client from posting an order already "paid".
  const { data: order, error: orderError } = await admin
    .from('orders')
    .insert({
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
    .select('id, short_code, service_fee')
    .single()

  if (orderError || !order) {
    console.error('Failed to create order', orderError)
    return {
      ok: false,
      error: 'No pudimos crear el pedido. Inténtalo de nuevo.',
    }
  }

  // The database stamps the fee: an admin may have changed it since the check
  // above, and nobody is charged a total they did not see.
  if (Number(order.service_fee) !== totals.serviceFee) {
    const { error: cleanupError } = await admin
      .from('orders')
      .delete()
      .eq('id', order.id)
    if (cleanupError) {
      console.error('Failed to remove order with a new fee', cleanupError)
    }
    return SERVICE_FEE_CHANGED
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
  const payment = await provider.createPayment({
    orderId: order.id,
    shortCode: order.short_code,
    amount: chargeTotal,
    currency: 'COP',
    customer: {
      id: user.id,
      email: user.email ?? null,
      name: user.user_metadata?.full_name ?? null,
    },
    returnUrl: absoluteUrl(`/orders/${order.id}`),
  })

  const recorded = await recordPaymentResult(admin, order.id, payment)
  if (recorded.failed) {
    return { ok: false, error: recorded.message, field: 'paymentMethod' }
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
