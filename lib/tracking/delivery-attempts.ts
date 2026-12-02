// How many times a courier may mistype the handover code before it pauses,
// and for how long. Four digits leave 10,000 possibilities: five tries every
// ten minutes means a courier guessing blindly would need about two weeks of
// non-stop attempts, while a customer who reads a digit wrong only waits a
// few minutes instead of being stuck for good.
//
// What runs is the database function `confirm_delivery_with_code`
// (20261202000200_order_state_machine.sql), which applies this exact rule
// with the order and the code locked, so concurrent guesses cannot race past
// the limit and the order closes in the same transaction as the match. This
// pure version is the tested statement of the rule; the two constants are
// passed to the function so there is one number of each.

export const MAX_DELIVERY_CODE_ATTEMPTS = 5

/** How long a code stays locked after the last allowed miss. */
export const DELIVERY_CODE_LOCK_MINUTES = 10

export interface DeliveryAttemptInput {
  /** Wrong attempts stored so far. */
  attempts: number
  /** When the code was locked, or null while it can still be tried. */
  lockedAt: string | null
  /** Whether the entered code matched the issued one. */
  matches: boolean
  now: Date
  /** Defaults to DELIVERY_CODE_LOCK_MINUTES. */
  lockMinutes?: number
}

export type DeliveryAttemptOutcome =
  | { kind: 'ok' }
  | { kind: 'mismatch'; attempts: number; locked: boolean }
  | { kind: 'locked'; retryAt: Date }

/** When a lock that started at `lockedAt` lets the code be tried again. */
export function lockLapsesAt(
  lockedAt: string,
  lockMinutes = DELIVERY_CODE_LOCK_MINUTES,
): Date {
  return new Date(Date.parse(lockedAt) + lockMinutes * 60_000)
}

/**
 * Decides what a delivery attempt means. A lock still running refuses
 * whatever was typed; once it lapses the counter starts again from zero. A
 * mismatch bumps the counter and locks once it reaches the cap.
 */
export function deliveryAttemptOutcome({
  attempts,
  lockedAt,
  matches,
  now,
  lockMinutes = DELIVERY_CODE_LOCK_MINUTES,
}: DeliveryAttemptInput): DeliveryAttemptOutcome {
  let tried = attempts
  if (lockedAt !== null) {
    const retryAt = lockLapsesAt(lockedAt, lockMinutes)
    if (retryAt.getTime() > now.getTime()) return { kind: 'locked', retryAt }
    tried = 0
  }
  if (matches) return { kind: 'ok' }
  const next = tried + 1
  return {
    kind: 'mismatch',
    attempts: next,
    locked: next >= MAX_DELIVERY_CODE_ATTEMPTS,
  }
}

const timeFormatter = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})

/** What the courier reads after a wrong code, with what is left to try. */
export function mismatchMessage(attempts: number): string {
  const left = Math.max(0, MAX_DELIVERY_CODE_ATTEMPTS - attempts)
  return left === 1
    ? 'El código no coincide. Te queda 1 intento antes de una pausa de unos minutos.'
    : `El código no coincide. Te quedan ${left} intentos. Pídeselo de nuevo al cliente.`
}

/** What the courier reads while the code is paused. */
export function lockedMessage(retryAt: Date): string {
  return `Demasiados intentos. Podrás probar de nuevo a las ${timeFormatter.format(retryAt)}. Mientras tanto, el cliente puede confirmar desde su pedido.`
}
