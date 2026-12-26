'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'
import {
  checkCoupon,
  getCheckoutPerks,
  getCheckoutStore,
  placeOrder,
  type CheckoutPerks,
  type CheckoutStore,
} from './actions'
import {
  nextQuarterHour,
  type DeliveryType,
  type Schedule,
  type Step,
} from './steps'
import {
  EARLIER_ORDER_FOUND,
  ORDER_AWAITS_PAYMENT,
  ORDER_UNCONFIRMED,
} from '@/lib/cart'
import {
  corporateCheckoutIssue,
  type CorporateCheckoutOption,
} from '@/lib/companies/checkout'
import {
  clampDiscounts,
  couponDiscount,
  creditDiscount,
  rewardDiscount,
  type CouponRule,
  type CouponUsage,
} from '@/lib/discounts'
import { markOrderJustPlaced } from '@/lib/orders/just-placed'
import { bogotaDate } from '@/lib/plans'
import { estimateEtaMinutes, haversineKm, offersDelivery } from '@/lib/geo'
import type { PaymentOption } from '@/lib/payments'
import {
  computeLineTotal,
  computeOrderTotals,
  computeTip,
  meetsMinOrder,
} from '@/lib/pricing'
import { orderTimeIssue } from '@/lib/store/hours'
import { colombianMobileSchema } from '@/lib/validations/auth'
import type { CheckoutInput } from '@/lib/validations/checkout'
import { useCartStore } from '@/stores/cart.store'
import { usePreferencesStore } from '@/stores/preferences.store'
import type { Address, PaymentMethod } from '@/types/app'

interface UseCheckoutOptions {
  addresses: Address[]
  /** The one saved on the profile, to prefill the form. */
  phone: string
  paymentOptions: PaymentOption[]
  corporateOption: CorporateCheckoutOption | null
}

/**
 * Every piece of checkout state, and the one action that spends it.
 *
 * It lives apart from the markup because the markup is now four panels that
 * all read the same object: pulling the state up here is what let the 790-line
 * form become a set of presentational pieces instead of one file nobody
 * wanted to restyle.
 */
export function useCheckout({
  addresses: initialAddresses,
  phone: savedPhone,
  paymentOptions,
  corporateOption,
}: UseCheckoutOptions) {
  const router = useRouter()
  const cart = useCartStore()
  const preferences = usePreferencesStore()

  const [hydrated, setHydrated] = useState(false)
  const [store, setStore] = useState<
    CheckoutStore | null | 'loading' | 'failed'
  >('loading')
  const [storeAttempt, setStoreAttempt] = useState(0)
  const [addresses, setAddresses] = useState(initialAddresses)
  const [addressDialog, setAddressDialog] = useState(false)
  const [chosenType, setType] = useState<DeliveryType>('delivery')
  const firstChoice =
    initialAddresses.find((address) => address.is_default)?.id ??
    initialAddresses[0]?.id ??
    null
  const [addressId, setAddressId] = useState<string | null>(firstChoice)
  // A refresh brings the address whose saving nobody could confirm.
  useEffect(() => {
    setAddresses(initialAddresses)
    setAddressId((current) => current ?? firstChoice)
  }, [initialAddresses, firstChoice])
  const [phone, setPhone] = useState(savedPhone)
  /** They finished typing it or tried to go on: a wrong one can be marked. */
  const [phoneChecked, setPhoneChecked] = useState(false)
  const [schedule, setSchedule] = useState<Schedule>('asap')
  const [scheduledAt, setScheduledAt] = useState(() => nextQuarterHour(45))
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null)
  const [tipPercent, setTipPercent] = useState(0)
  const [notes, setNotes] = useState('')
  const [corporateReference, setCorporateReference] = useState('')
  const [step, setStep] = useState<Step>('entrega')
  /** Where the order that now exists is about to open. */
  const [placed, setPlaced] = useState<{
    href: string
    paying: boolean
    earlier?: boolean
  } | null>(null)
  const [pending, startTransition] = useTransition()
  const [perks, setPerks] = useState<CheckoutPerks>({
    loyalty: null,
    credits: [],
  })
  const [coupon, setCoupon] = useState<{
    code: string
    rule: CouponRule
    usage: CouponUsage
  } | null>(null)
  const [checkingCoupon, startCouponCheck] = useTransition()
  const [useReward, setUseRewardState] = useState(false)

  useEffect(() => setHydrated(true), [])

  // Remembered preferences make the second purchase a two-tap affair.
  useEffect(() => {
    if (!hydrated) return
    const remembered = preferences.paymentMethod
    const available =
      paymentOptions.some((option) => option.method === remembered) ||
      (remembered === 'corporate' &&
        corporateOption !== null &&
        corporateOption.blocked === null)
    setPaymentMethod(
      available && remembered
        ? remembered
        : (paymentOptions[0]?.method ?? null),
    )
    setTipPercent(preferences.tipPercent)
    // Only on first hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    if (!cart.storeId) {
      setStore(null)
      return
    }
    let cancelled = false
    getCheckoutStore(cart.storeId).then(
      (result) => {
        if (cancelled) return
        setStore(result)
        // Closed at this hour: the order can only be for later.
        if (result?.isOpen && orderTimeIssue({ ...result, now: new Date() }))
          setSchedule('scheduled')
      },
      () => {
        if (!cancelled) setStore('failed')
      },
    )
    return () => {
      cancelled = true
    }
  }, [hydrated, cart.storeId, storeAttempt])

  function retryStore() {
    setStore('loading')
    setStoreAttempt((attempt) => attempt + 1)
  }

  const selectedAddress =
    addresses.find((address) => address.id === addressId) ?? null
  const resolvedStore = store === 'loading' || store === 'failed' ? null : store
  const storeId = resolvedStore?.id ?? null
  const delivers = resolvedStore !== null && offersDelivery(resolvedStore)
  // Derived, not set when the store arrives: no render ever shows a delivery
  // fee, or sends a delivery, that this store cannot take.
  const type: DeliveryType = delivers ? chosenType : 'pickup'

  // Stamp card and referral credits for this store, once it is known.
  useEffect(() => {
    if (!storeId) return
    let cancelled = false
    getCheckoutPerks(storeId).then(
      (result) => {
        if (!cancelled) setPerks(result)
      },
      // The order can go on without them.
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [storeId])

  const distanceKm = useMemo(() => {
    if (!resolvedStore || !selectedAddress) return null
    if (
      resolvedStore.lat === null ||
      resolvedStore.lng === null ||
      selectedAddress.lat === null ||
      selectedAddress.lng === null
    )
      return null
    return haversineKm(
      { lat: resolvedStore.lat, lng: resolvedStore.lng },
      { lat: Number(selectedAddress.lat), lng: Number(selectedAddress.lng) },
    )
  }, [resolvedStore, selectedAddress])

  const outOfRange =
    type === 'delivery' &&
    resolvedStore !== null &&
    distanceKm !== null &&
    distanceKm > resolvedStore.deliveryRadiusKm

  const timeIssue = resolvedStore
    ? orderTimeIssue(
        { ...resolvedStore, now: new Date() },
        schedule === 'scheduled' ? new Date(scheduledAt) : null,
      )
    : null

  const subtotal = cart.items.reduce(
    (sum, item) => sum + computeLineTotal(item),
    0,
  )
  const tip = computeTip(subtotal, { kind: 'percent', value: tipPercent })
  const totals = computeOrderTotals({
    items: cart.items,
    type,
    deliveryFee: resolvedStore ? resolvedStore.deliveryFee : 0,
    tip,
  })
  const minimumOk = resolvedStore
    ? meetsMinOrder(subtotal, resolvedStore.minOrder)
    : true

  // The same rules the server applies on submit (lib/discounts.ts), so the
  // total shown is the total charged. One store discount per order: a
  // coupon or the loyalty reward. A referral credit stacks on top.
  const couponCheck = coupon
    ? couponDiscount(
        coupon.rule,
        subtotal,
        bogotaDate(new Date()),
        coupon.usage,
      )
    : null
  // The company pays: the stamp reward and referral credits are personal and
  // never spent on its bill (the server refuses them too).
  const corporate = paymentMethod === 'corporate'
  const rewardAvailable = !corporate && (perks.loyalty?.available ?? 0) > 0
  const merchantDiscount =
    useReward && rewardAvailable && perks.loyalty
      ? rewardDiscount(perks.loyalty.rewardValue, subtotal)
      : couponCheck?.ok
        ? couponCheck.amount
        : 0
  const credit = corporate
    ? undefined
    : perks.credits.find(
        (entry) => creditDiscount(entry, subtotal - merchantDiscount) > 0,
      )
  const discounts = clampDiscounts(
    subtotal,
    merchantDiscount,
    credit ? creditDiscount(credit, subtotal - merchantDiscount) : 0,
  )
  const payable =
    totals.total - discounts.merchantDiscount - discounts.platformDiscount
  const corporateIssue =
    corporateOption && corporate
      ? corporateCheckoutIssue(corporateOption, {
          total: payable,
          subtotal: totals.subtotal,
          tip,
        })
      : null

  function applyCoupon(code: string) {
    if (!storeId || code.trim() === '') return
    startCouponCheck(async () => {
      const result = await checkCoupon(storeId, code).catch(() => ({
        ok: false as const,
        error: 'No pudimos revisar el cupón. Inténtalo de nuevo.',
      }))
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setUseRewardState(false)
      setCoupon(result)
    })
  }

  function removeCoupon() {
    setCoupon(null)
  }

  function setUseReward(value: boolean) {
    if (value) setCoupon(null)
    setUseRewardState(value)
  }
  const eta = resolvedStore
    ? estimateEtaMinutes({
        distanceKm: distanceKm ?? 0,
        prepTimeMin: resolvedStore.prepTimeMin,
        type,
      })
    : null

  const phoneCheck = colombianMobileSchema.safeParse(phone)
  const phoneIssue =
    type === 'delivery' && !phoneCheck.success
      ? (phoneCheck.error.issues[0]?.message ?? null)
      : null

  function validateStep(target: Step): string | null {
    if (target === 'pago' || target === 'resumen') {
      if (type === 'delivery' && !addressId)
        return 'Selecciona una dirección de entrega.'
      if (outOfRange) return 'La dirección está fuera de la zona de entrega.'
      if (phoneIssue) return phoneIssue
      if (timeIssue) return timeIssue
    }
    if (target === 'resumen' && !paymentMethod)
      return 'Elige un método de pago.'
    if (target === 'resumen' && corporateIssue) return corporateIssue
    return null
  }

  function goTo(target: Step) {
    const error = validateStep(target)
    setPhoneChecked(true)
    if (error) {
      toast.error(error)
      return
    }
    setStep(target)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function submit() {
    if (!resolvedStore || !paymentMethod) return
    const error = validateStep('resumen')
    setPhoneChecked(true)
    if (error) {
      toast.error(error)
      return
    }
    const request: Omit<CheckoutInput, 'orderId'> = {
      storeId: resolvedStore.id,
      type,
      addressId: type === 'delivery' ? addressId : null,
      phone: type === 'delivery' ? phone : '',
      schedule,
      scheduledAt:
        schedule === 'scheduled' ? new Date(scheduledAt).toISOString() : null,
      paymentMethod,
      tipPercent,
      notes,
      couponCode: couponCheck?.ok ? (coupon?.code ?? '') : '',
      useReward: useReward && rewardAvailable,
      corporateReference: corporate ? corporateReference : '',
      items: cart.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        optionValueIds: item.optionValueIds,
        notes: item.notes,
      })),
    }
    const { orderId, changed, refused } = cart.claimOrderId(
      JSON.stringify(request),
    )
    startTransition(async () => {
      const result = await placeOrder({ ...request, orderId }).catch(() => null)
      if (!result) {
        // It may have been placed: the cart keeps its id, so trying again
        // finds that order instead of making another.
        toast.error(ORDER_UNCONFIRMED)
        return
      }
      if (!result.ok) {
        toast.error(result.error)
        if (result.idSpent) cart.dropOrderId()
        else if (!result.unconfirmed) refused()
        if (
          result.field === 'type' ||
          result.field === 'addressId' ||
          result.field === 'phone' ||
          result.field === 'scheduledAt'
        )
          setStep('entrega')
        if (result.field === 'paymentMethod') setStep('pago')
        return
      }
      const orderPath = `/orders/${result.orderId}`
      if (result.repeated && (changed || result.idSpent)) {
        cart.dropOrderId()
        if (result.redirectUrl) {
          setPlaced({ href: result.redirectUrl, paying: true, earlier: true })
          return
        }
        toast.info(EARLIER_ORDER_FOUND, { duration: 12_000 })
        setPlaced({ href: orderPath, paying: false })
        router.push(orderPath)
        return
      }
      preferences.setPaymentMethod(paymentMethod)
      preferences.setTipPercent(tipPercent)
      setPlaced({
        href: result.redirectUrl ?? orderPath,
        paying: result.redirectUrl !== undefined,
      })
      cart.clear()
      toast.success(
        result.repeated
          ? 'Este pedido ya estaba registrado, así que no creamos otro. Revisa el detalle.'
          : result.redirectUrl
            ? ORDER_AWAITS_PAYMENT
            : '¡Pedido enviado! El restaurante lo confirmará en breve.',
      )
      if (result.redirectUrl) {
        // Gateway checkout page: a full navigation, not a client route.
        window.location.assign(result.redirectUrl)
        return
      }
      // The tracking page plays the confirmation; this is the handoff.
      markOrderJustPlaced(result.orderId)
      router.push(orderPath)
    })
  }

  function addAddress(address: Address) {
    setAddresses((current) => {
      const others = current.filter((entry) => entry.id !== address.id)
      const normalised = address.is_default
        ? others.map((entry) => ({ ...entry, is_default: false }))
        : others
      return [address, ...normalised]
    })
    setAddressId(address.id)
  }

  return {
    // lifecycle
    ready: hydrated && store !== 'loading',
    store: resolvedStore,
    storeFailed: store === 'failed',
    placed,
    forgetPlaced: () => setPlaced(null),
    retryStore,
    cart,
    pending,
    // step machine
    step,
    goTo,
    // delivery
    delivers,
    type,
    setType,
    addresses,
    addressId,
    setAddressId,
    addressDialog,
    setAddressDialog,
    addAddress,
    phone,
    setPhone,
    phoneError: phoneChecked ? phoneIssue : null,
    checkPhone: () => setPhoneChecked(true),
    schedule,
    setSchedule,
    scheduledAt,
    setScheduledAt,
    distanceKm,
    outOfRange,
    timeIssue,
    eta,
    // payment
    paymentOptions,
    paymentMethod,
    setPaymentMethod,
    tipPercent,
    setTipPercent,
    tip,
    notes,
    setNotes,
    corporateOption,
    corporateReference,
    setCorporateReference,
    corporateIssue,
    // money
    totals,
    minimumOk,
    submit,
    // discounts
    perks,
    coupon,
    couponError: couponCheck && !couponCheck.ok ? couponCheck.error : null,
    checkingCoupon,
    applyCoupon,
    removeCoupon,
    rewardAvailable,
    useReward: useReward && rewardAvailable,
    setUseReward,
    discounts,
    payable,
  }
}

export type CheckoutController = ReturnType<typeof useCheckout>
