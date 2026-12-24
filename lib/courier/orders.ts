// Pure view-model builders for the courier app. The page fetches rows with
// the RLS client and (separately) the delivery addresses; this module only
// shapes them for the cards.
import { haversineKm, latLngOf } from '@/lib/geo'
import type { OrderStatus, PaymentMethod } from '@/types/app'

export interface CourierOrderRow {
  id: string
  short_code: string
  status: OrderStatus
  created_at: string
  delivery_fee: number
  tip: number
  courier_fee: number
  total: number
  payment_method: PaymentMethod
  estimated_at: string | null
  address_id: string | null
  stores: {
    name: string
    address?: string | null
    lat: number | null
    lng: number | null
  } | null
}

export interface CourierAddress {
  line1: string
  line2: string | null
  lat: number | null
  lng: number | null
}

export interface CourierOrderSummary {
  id: string
  shortCode: string
  status: OrderStatus
  createdAt: string
  estimatedAt: string | null
  deliveryFee: number
  /** Delivery fee plus the whole tip, minus the platform's courier fee. */
  earnings: number
  /** The platform's fee, already taken off `earnings`. */
  courierFee: number
  /** The tip on its own, so the card can show it apart from the fee. */
  tip: number
  /** What to collect from the customer on a cash order; null when paid online. */
  cashToCollect: number | null
  /** Paid with a company account: nothing to collect either. */
  corporate: boolean
  storeName: string
  /** Where to pick the order up. */
  storeAddress: string | null
  addressLine: string | null
  /** Store to customer straight-line distance; null when coordinates are missing. */
  distanceKm: number | null
  /** Rough ride time from the store, in minutes; null without a distance. */
  rideMinutes: number | null
}

/**
 * City riding: about 20 km/h on average and streets 40 % longer than the
 * straight line. Shown as an estimate ("~12 min"), never as a promise; the
 * real route is computed once the courier takes the order.
 */
const RIDE_KMH = 20
const DETOUR_FACTOR = 1.4

export function rideMinutesFor(distanceKm: number | null): number | null {
  if (distanceKm === null || !Number.isFinite(distanceKm)) return null
  return Math.max(1, Math.ceil(((distanceKm * DETOUR_FACTOR) / RIDE_KMH) * 60))
}

export function formatAddressLine(
  address: Pick<CourierAddress, 'line1' | 'line2'> | null,
): string | null {
  if (!address) return null
  return address.line2 ? `${address.line1}, ${address.line2}` : address.line1
}

/**
 * `pool: true` is the card a courier sees before taking the order: the
 * street, to judge the trip, but not the apartment, tower or gate details,
 * which belong to whoever actually carries the order.
 */
export function toCourierOrderSummary(
  row: CourierOrderRow,
  address: CourierAddress | null,
  { pool = false }: { pool?: boolean } = {},
): CourierOrderSummary {
  const store = latLngOf(row.stores)
  const customer = latLngOf(address)
  const distanceKm = store && customer ? haversineKm(store, customer) : null
  return {
    id: row.id,
    shortCode: row.short_code,
    status: row.status,
    createdAt: row.created_at,
    estimatedAt: row.estimated_at,
    deliveryFee: Number(row.delivery_fee),
    earnings:
      Number(row.delivery_fee) + Number(row.tip) - Number(row.courier_fee),
    courierFee: Number(row.courier_fee),
    tip: Number(row.tip),
    cashToCollect: row.payment_method === 'cash' ? Number(row.total) : null,
    corporate: row.payment_method === 'corporate',
    storeName: row.stores?.name ?? 'Tienda',
    storeAddress: row.stores?.address ?? null,
    addressLine: pool ? (address?.line1 ?? null) : formatAddressLine(address),
    distanceKm,
    rideMinutes: rideMinutesFor(distanceKm),
  }
}

const FINISHED: readonly OrderStatus[] = ['delivered', 'cancelled']

export function splitCourierOrders<T extends { status: OrderStatus }>(
  orders: readonly T[],
): { active: T[]; history: T[] } {
  return {
    active: orders.filter((order) => !FINISHED.includes(order.status)),
    history: orders.filter((order) => FINISHED.includes(order.status)),
  }
}
