import { describe, expect, it } from 'vitest'
import {
  DELIVERY_CODE_LOCK_MINUTES,
  deliveryAttemptOutcome,
  lockedMessage,
  lockLapsesAt,
  MAX_DELIVERY_CODE_ATTEMPTS,
  mismatchMessage,
} from '@/lib/tracking/delivery-attempts'

const NOW = new Date('2026-09-23T12:00:00Z')

describe('deliveryAttemptOutcome', () => {
  it('allows five attempts', () => {
    expect(MAX_DELIVERY_CODE_ATTEMPTS).toBe(5)
  })

  it('is ok on a match with no lock', () => {
    expect(
      deliveryAttemptOutcome({
        attempts: 4,
        lockedAt: null,
        matches: true,
        now: NOW,
      }),
    ).toEqual({ kind: 'ok' })
  })

  it('counts a mismatch without locking below the limit', () => {
    expect(
      deliveryAttemptOutcome({
        attempts: 0,
        lockedAt: null,
        matches: false,
        now: NOW,
      }),
    ).toEqual({ kind: 'mismatch', attempts: 1, locked: false })
    expect(
      deliveryAttemptOutcome({
        attempts: 3,
        lockedAt: null,
        matches: false,
        now: NOW,
      }),
    ).toEqual({ kind: 'mismatch', attempts: 4, locked: false })
  })

  it('locks when the mismatch reaches the limit', () => {
    expect(
      deliveryAttemptOutcome({
        attempts: MAX_DELIVERY_CODE_ATTEMPTS - 1,
        lockedAt: null,
        matches: false,
        now: NOW,
      }),
    ).toEqual({
      kind: 'mismatch',
      attempts: MAX_DELIVERY_CODE_ATTEMPTS,
      locked: true,
    })
  })

  it('refuses every attempt while the lock runs, even the right code', () => {
    const lockedAt = '2026-09-23T11:55:00Z'
    expect(
      deliveryAttemptOutcome({
        attempts: 5,
        lockedAt,
        matches: true,
        now: NOW,
      }),
    ).toEqual({ kind: 'locked', retryAt: new Date('2026-09-23T12:05:00Z') })
    expect(
      deliveryAttemptOutcome({
        attempts: 5,
        lockedAt,
        matches: false,
        now: NOW,
      }),
    ).toEqual({ kind: 'locked', retryAt: new Date('2026-09-23T12:05:00Z') })
  })

  it('lets the code be tried again once the lock lapses, counting from zero', () => {
    const lockedAt = '2026-09-23T11:40:00Z'
    expect(
      deliveryAttemptOutcome({
        attempts: 5,
        lockedAt,
        matches: true,
        now: NOW,
      }),
    ).toEqual({ kind: 'ok' })
    expect(
      deliveryAttemptOutcome({
        attempts: 5,
        lockedAt,
        matches: false,
        now: NOW,
      }),
    ).toEqual({ kind: 'mismatch', attempts: 1, locked: false })
  })

  it('pauses for ten minutes by default', () => {
    expect(DELIVERY_CODE_LOCK_MINUTES).toBe(10)
    expect(lockLapsesAt('2026-09-23T12:00:00Z')).toEqual(
      new Date('2026-09-23T12:10:00Z'),
    )
  })

  it('tells the courier how many tries are left and when to retry', () => {
    expect(mismatchMessage(1)).toContain('Te quedan 4 intentos')
    expect(mismatchMessage(4)).toContain('Te queda 1 intento')
    expect(lockedMessage(new Date('2026-09-23T17:05:00Z'))).toContain('12:05')
  })

  it('treats a stored count already past the limit as a lock on mismatch', () => {
    expect(
      deliveryAttemptOutcome({
        attempts: MAX_DELIVERY_CODE_ATTEMPTS + 2,
        lockedAt: null,
        matches: false,
        now: NOW,
      }),
    ).toEqual({
      kind: 'mismatch',
      attempts: MAX_DELIVERY_CODE_ATTEMPTS + 3,
      locked: true,
    })
  })
})
