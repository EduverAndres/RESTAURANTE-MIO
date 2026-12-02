import { describe, expect, it } from 'vitest'
import {
  deliveryWait,
  formatWait,
  STUCK_AFTER_MINUTES,
} from '@/lib/orders/stuck'

const NOW = new Date('2026-12-02T18:00:00.000Z')
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString()

describe('deliveryWait', () => {
  it('counts a ready order from when the food was ready', () => {
    expect(
      deliveryWait(
        {
          status: 'ready',
          ready_at: minutesAgo(12),
          picked_up_at: null,
          updated_at: minutesAgo(1),
        },
        NOW,
      ),
    ).toEqual({ minutes: 12, stuck: false })
  })

  it('flags a ready order waiting longer than it should', () => {
    expect(
      deliveryWait(
        {
          status: 'ready',
          ready_at: minutesAgo(STUCK_AFTER_MINUTES.ready),
          picked_up_at: null,
          updated_at: minutesAgo(1),
        },
        NOW,
      ).stuck,
    ).toBe(true)
  })

  it('counts an order on its way from the pickup', () => {
    expect(
      deliveryWait(
        {
          status: 'picked_up',
          ready_at: minutesAgo(90),
          picked_up_at: minutesAgo(61),
          updated_at: minutesAgo(61),
        },
        NOW,
      ),
    ).toEqual({ minutes: 61, stuck: true })
  })

  it('falls back to the last update when the step time is missing', () => {
    expect(
      deliveryWait(
        {
          status: 'picked_up',
          ready_at: null,
          picked_up_at: null,
          updated_at: minutesAgo(5),
        },
        NOW,
      ),
    ).toEqual({ minutes: 5, stuck: false })
  })
})

describe('formatWait', () => {
  it('reads as minutes, then hours and minutes', () => {
    expect(formatWait(8)).toBe('8 min')
    expect(formatWait(65)).toBe('1 h 05 min')
  })
})
