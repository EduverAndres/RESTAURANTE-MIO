import { describe, expect, it } from 'vitest'
import {
  rideMinutesFor,
  splitCourierOrders,
  toCourierOrderSummary,
  type CourierOrderRow,
} from '@/lib/courier/orders'

const row: CourierOrderRow = {
  id: 'o1',
  short_code: 'AB12',
  status: 'ready',
  created_at: '2026-01-01T12:00:00.000Z',
  delivery_fee: 4500,
  tip: 1000,
  courier_fee: 0,
  total: 30500,
  payment_method: 'wompi',
  estimated_at: null,
  address_id: 'a1',
  stores: { name: 'La Esquina', lat: 4.65, lng: -74.08 },
}

describe('toCourierOrderSummary', () => {
  it('maps the row and computes the store→customer distance', () => {
    const summary = toCourierOrderSummary(row, {
      line1: 'Calle 1 # 2-3',
      line2: 'Apto 401',
      lat: 4.66,
      lng: -74.08,
    })
    expect(summary).toMatchObject({
      id: 'o1',
      shortCode: 'AB12',
      status: 'ready',
      storeName: 'La Esquina',
      deliveryFee: 4500,
      addressLine: 'Calle 1 # 2-3, Apto 401',
    })
    expect(summary.distanceKm).toBeGreaterThan(1)
    expect(summary.distanceKm).toBeLessThan(1.2)
  })

  it('degrades when the address or coordinates are missing', () => {
    const noAddress = toCourierOrderSummary(row, null)
    expect(noAddress.addressLine).toBeNull()
    expect(noAddress.distanceKm).toBeNull()
    expect(noAddress.storeName).toBe('La Esquina')

    const noCoords = toCourierOrderSummary(
      { ...row, stores: null },
      { line1: 'Calle 1', line2: null, lat: 4.66, lng: -74.08 },
    )
    expect(noCoords.storeName).toBe('Tienda')
    expect(noCoords.addressLine).toBe('Calle 1')
    expect(noCoords.distanceKm).toBeNull()
  })
})

describe('splitCourierOrders', () => {
  it('separates active deliveries from finished ones', () => {
    const base = toCourierOrderSummary(row, null)
    const list = [
      { ...base, id: '1', status: 'ready' as const },
      { ...base, id: '2', status: 'delivered' as const },
      { ...base, id: '3', status: 'picked_up' as const },
      { ...base, id: '4', status: 'cancelled' as const },
    ]
    const { active, history } = splitCourierOrders(list)
    expect(active.map((order) => order.id)).toEqual(['1', '3'])
    expect(history.map((order) => order.id)).toEqual(['2', '4'])
  })
})

describe('what the courier sees about money', () => {
  it('shows the tip in the earnings and nothing to collect when paid online', () => {
    const summary = toCourierOrderSummary(row, null)
    expect(summary.earnings).toBe(5500)
    expect(summary.cashToCollect).toBeNull()
  })

  it('takes the courier fee off the earnings and shows it apart', () => {
    const summary = toCourierOrderSummary({ ...row, courier_fee: 500 }, null)
    expect(summary.earnings).toBe(5000)
    expect(summary.courierFee).toBe(500)
    expect(summary.deliveryFee).toBe(4500)
  })

  it('tells them how much cash to collect on a cash order', () => {
    const summary = toCourierOrderSummary(
      { ...row, payment_method: 'cash' },
      null,
    )
    expect(summary.cashToCollect).toBe(30500)
  })

  it('marks an order paid with a company account: nothing to collect', () => {
    const summary = toCourierOrderSummary(
      { ...row, payment_method: 'corporate' },
      null,
    )
    expect(summary.cashToCollect).toBeNull()
    expect(summary.corporate).toBe(true)
  })
})

describe('the pool card', () => {
  const address = {
    line1: 'Calle 1 # 2-3',
    line2: 'Torre 2 Apto 401',
    lat: 4.66,
    lng: -74.08,
  }

  it('shows the street but keeps the apartment for whoever takes the order', () => {
    expect(
      toCourierOrderSummary(row, address, { pool: true }).addressLine,
    ).toBe('Calle 1 # 2-3')
    expect(toCourierOrderSummary(row, address).addressLine).toBe(
      'Calle 1 # 2-3, Torre 2 Apto 401',
    )
  })

  it('shows the tip apart from the fee', () => {
    const summary = toCourierOrderSummary(row, address)
    expect(summary.tip).toBe(1000)
    expect(summary.earnings).toBe(5500)
  })
})

describe('rideMinutesFor', () => {
  it('estimates city riding from the straight line, at least a minute', () => {
    expect(rideMinutesFor(5)).toBe(21)
    expect(rideMinutesFor(0)).toBe(1)
  })

  it('has no estimate without a distance', () => {
    expect(rideMinutesFor(null)).toBeNull()
    expect(rideMinutesFor(Number.NaN)).toBeNull()
  })
})
