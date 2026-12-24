// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  boardClockStart,
  orderEta,
  scheduledLabel,
  scheduledTime,
} from '@/lib/orders/schedule'

const NOW = new Date('2026-12-24T17:00:00.123Z') // 12:00 in Bogotá

describe('orderEta and scheduledTime', () => {
  it('reads back the time the customer chose', () => {
    const eta = orderEta({
      scheduledAt: new Date('2026-12-25T00:30:42.500Z'),
      etaMinutes: 30,
      now: NOW,
    })
    expect(
      scheduledTime({ type: 'delivery', estimated_at: eta.toISOString() }),
    ).toEqual(new Date('2026-12-25T00:30:00.000Z'))
  })

  it('never reads an immediate order as scheduled, not even on the exact minute', () => {
    for (const now of [NOW, new Date('2026-12-24T17:00:00.000Z')]) {
      const eta = orderEta({ scheduledAt: null, etaMinutes: 30, now })
      expect(
        scheduledTime({ type: 'pickup', estimated_at: eta.toISOString() }),
      ).toBeNull()
    }
  })

  it('has nothing to say about table orders or a missing time', () => {
    expect(
      scheduledTime({ type: 'table', estimated_at: '2026-12-25T00:30:00Z' }),
    ).toBeNull()
    expect(scheduledTime({ type: 'pickup', estimated_at: null })).toBeNull()
  })
})

describe('scheduledLabel', () => {
  it('names today, tomorrow and any other day in Bogotá time', () => {
    // 19:30 on the 24th in Bogotá, already the 25th in UTC.
    expect(scheduledLabel(new Date('2026-12-25T00:30:00Z'), NOW)).toBe(
      'Programado para hoy, 7:30 p. m.',
    )
    expect(scheduledLabel(new Date('2026-12-25T17:00:00Z'), NOW)).toBe(
      'Programado para mañana, 12:00 p. m.',
    )
    expect(scheduledLabel(new Date('2026-12-26T17:00:00Z'), NOW)).toBe(
      'Programado para el sábado 26 de diciembre, 12:00 p. m.',
    )
  })
})

describe('boardClockStart', () => {
  const order = {
    type: 'delivery',
    created_at: '2026-12-24T17:00:00Z',
    estimated_at: '2026-12-25T00:30:00Z',
  } as const

  it('starts 45 minutes before the chosen time once accepted', () => {
    expect(boardClockStart({ ...order, status: 'accepted' })).toBe(
      '2026-12-24T23:45:00.000Z',
    )
  })

  it('still counts from the order while it waits for an answer', () => {
    expect(boardClockStart({ ...order, status: 'pending' })).toBe(
      order.created_at,
    )
  })

  it('counts an immediate order from when it was placed', () => {
    expect(
      boardClockStart({
        ...order,
        status: 'accepted',
        estimated_at: '2026-12-24T17:30:00.123Z',
      }),
    ).toBe(order.created_at)
  })
})
