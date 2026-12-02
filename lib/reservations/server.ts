import 'server-only'

import { cache } from 'react'
import { planHas, planOfStore } from '@/lib/plans'
import {
  loadFromRows,
  type ReservationConfig,
  type SlotLoad,
} from '@/lib/reservations/slots'
import { HOLDING_STATUSES } from '@/lib/reservations/vocabulary'
import { parseSchedule } from '@/lib/store/hours'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import type { ReservationSettingsRow, Store } from '@/types/app'

/** A store's reservation settings (public read), or null when never set. */
export const fetchReservationSettings = cache(
  async (storeId: string): Promise<ReservationSettingsRow | null> => {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('reservation_settings')
      .select('*')
      .eq('store_id', storeId)
      .maybeSingle()
    // The booking button is an extra: a failed read hides it rather than
    // breaking the storefront.
    if (error) {
      console.error('Failed to read reservation settings', error)
      return null
    }
    return data
  },
)

export function toReservationConfig(
  row: ReservationSettingsRow,
): ReservationConfig {
  return {
    slotMinutes: row.slot_minutes,
    coversPerSlot: row.covers_per_slot,
    maxPartySize: row.max_party_size,
    minLeadMinutes: row.min_lead_minutes,
    maxDaysAhead: row.max_days_ahead,
    durationMinutes: row.duration_minutes,
    blockedDates: row.blocked_dates,
  }
}

/**
 * Whether the store takes reservations right now: switched on, on a plan
 * that includes them, active, and with opening hours to offer times within.
 */
export function isReservable(
  store: Pick<Store, 'plan' | 'founder_until' | 'status' | 'schedule'>,
  settings: Pick<ReservationSettingsRow, 'enabled'> | null,
): boolean {
  return (
    settings?.enabled === true &&
    store.status === 'active' &&
    planHas(planOfStore(store), 'reservations') &&
    Object.keys(parseSchedule(store.schedule)).length > 0
  )
}

/**
 * Covers already held at each start time, from now to the end of the booking
 * window, so the flow can grey out full slots. Only aggregates leave the
 * server — start times and party sizes, never who booked — which is why the
 * read goes through the admin client: reservations are not public.
 */
export async function fetchHoldingLoad(
  storeId: string,
  config: Pick<ReservationConfig, 'maxDaysAhead'>,
  now: Date,
): Promise<SlotLoad[]> {
  const horizon = new Date(
    now.getTime() + (config.maxDaysAhead + 2) * 24 * 60 * 60_000,
  )
  const { data, error } = await createAdminClient()
    .from('reservations')
    .select('starts_at, party_size')
    .eq('store_id', storeId)
    .in('status', [...HOLDING_STATUSES])
    .gte('starts_at', now.toISOString())
    .lt('starts_at', horizon.toISOString())
    .limit(5000)
  if (error) console.error('Failed to read reservation load', error)
  return loadFromRows(data ?? [])
}
