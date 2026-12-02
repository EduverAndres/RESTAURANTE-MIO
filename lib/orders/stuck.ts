// How long a delivery has been waiting at its current step, and whether that
// is long enough for an admin to look at it. Pure.

/**
 * Minutes after which a delivery counts as stuck:
 * - ready: the food is waiting at the restaurant (with or without a courier);
 * - picked_up: the courier left and has not handed it over.
 */
export const STUCK_AFTER_MINUTES = { ready: 20, picked_up: 60 } as const

export type InFlightStatus = keyof typeof STUCK_AFTER_MINUTES

export interface InFlightTimes {
  status: InFlightStatus
  ready_at: string | null
  picked_up_at: string | null
  updated_at: string
}

export interface DeliveryWait {
  minutes: number
  stuck: boolean
}

/** Whole minutes since the order reached its current step. */
export function deliveryWait(
  order: InFlightTimes,
  now: Date = new Date(),
): DeliveryWait {
  const since =
    (order.status === 'ready' ? order.ready_at : order.picked_up_at) ??
    order.updated_at
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - new Date(since).getTime()) / 60_000),
  )
  return { minutes, stuck: minutes >= STUCK_AFTER_MINUTES[order.status] }
}

/** "8 min", "1 h 05 min". */
export function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
}
