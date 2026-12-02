import 'server-only'

import { bogotaToday, isCourierActive } from '@/lib/couriers/profile'
import { toCourierProfile } from '@/lib/couriers/server'
import type { InFlightStatus } from '@/lib/orders/stuck'
import type { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { throwOnQueryError } from '@/lib/supabase/query-error'
import type { PaymentMethod } from '@/types/app'

type AdminClient = ReturnType<typeof createAdminClient>

export interface ActiveCourier {
  id: string
  name: string
}

/**
 * Couriers an order can be handed to right now: approved and with their
 * licence and SOAT in date — the same test the pool and the server action
 * apply.
 */
export async function fetchActiveCouriers(
  admin: AdminClient,
): Promise<ActiveCourier[]> {
  const { data, error } = await fetchAllRows((from, to) =>
    admin
      .from('courier_profiles')
      .select('*, profiles!courier_profiles_user_id_fkey(full_name)')
      .eq('status', 'approved')
      .order('user_id')
      .range(from, to),
  )
  throwOnQueryError(error, 'active couriers')
  const today = bogotaToday()
  return data
    .filter((row) => isCourierActive(toCourierProfile(row), today))
    .map((row) => ({
      id: row.user_id,
      name: row.profiles?.full_name?.trim() || 'Sin nombre',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
}

export interface InFlightDelivery {
  id: string
  short_code: string
  status: InFlightStatus
  courier_id: string | null
  ready_at: string | null
  picked_up_at: string | null
  updated_at: string
  total: number
  payment_method: PaymentMethod
  storeName: string
}

/**
 * Deliveries out of the kitchen and not yet handed over: waiting at the
 * restaurant (claimed or not) or on their way. Optionally, only one
 * courier's. Oldest first — the ones most likely stuck.
 */
export async function fetchInFlightDeliveries(
  admin: AdminClient,
  courierId?: string,
): Promise<InFlightDelivery[]> {
  const { data, error } = await fetchAllRows((from, to) => {
    let query = admin
      .from('orders')
      .select(
        'id, short_code, status, courier_id, ready_at, picked_up_at, updated_at, total, payment_method, stores(name)',
      )
      .eq('type', 'delivery')
      .in('status', ['ready', 'picked_up'])
    if (courierId) query = query.eq('courier_id', courierId)
    return query
      .order('updated_at', { ascending: true })
      .order('id')
      .range(from, to)
  })
  throwOnQueryError(error, 'in-flight deliveries')
  return data.map((row) => ({
    id: row.id,
    short_code: row.short_code,
    status: row.status as InFlightStatus,
    courier_id: row.courier_id,
    ready_at: row.ready_at,
    picked_up_at: row.picked_up_at,
    updated_at: row.updated_at,
    total: Number(row.total),
    payment_method: row.payment_method,
    storeName: row.stores?.name ?? 'Restaurante',
  }))
}
