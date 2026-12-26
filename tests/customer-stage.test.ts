import { describe, expect, it } from 'vitest'
import {
  ARRIVING_WITHIN_MS,
  customerStage,
  type CustomerStageInput,
} from '@/lib/tracking/customer-stage'

const NOW = new Date('2026-12-02T15:00:00Z')

function delivery(
  overrides: Partial<CustomerStageInput> = {},
): CustomerStageInput {
  return {
    status: 'pending',
    type: 'delivery',
    courier_id: null,
    estimated_at: null,
    payment_method: 'cash',
    payment_status: 'pending',
    ...overrides,
  }
}

describe('customerStage', () => {
  it('does not wait for the restaurant while the payment is pending', () => {
    const text = (payment_method: string, payment_status: string) =>
      customerStage(delivery({ payment_method, payment_status }), null, NOW)
        .label
    expect(text('wompi', 'pending')).toBe('Pago pendiente')
    expect(text('wompi', 'paid')).toBe('Pedido recibido')
    expect(text('cash', 'pending')).toBe('Pedido recibido')
  })

  // Only a Cerquita courier's delivery has a code.
  it('mentions the code only when a courier carries the order', () => {
    const arriving = { status: 'picked_up', estimated_at: NOW.toISOString() }
    const text = (courier_id: string | null) =>
      customerStage(
        delivery({ ...arriving, courier_id } as Partial<CustomerStageInput>),
        null,
        NOW,
      ).description
    expect(text('c1')).toMatch(/Ten a mano tu código/)
    expect(text(null)).not.toMatch(/código/)
  })

  it('walks a delivery through the eight stages the customer sees', () => {
    const keys = [
      customerStage(delivery(), null, NOW).key,
      customerStage(delivery({ status: 'accepted' }), null, NOW).key,
      customerStage(delivery({ status: 'preparing' }), null, NOW).key,
      customerStage(delivery({ status: 'ready' }), null, NOW).key,
      customerStage(
        delivery({ status: 'ready', courier_id: 'c1' }),
        'Jhon',
        NOW,
      ).key,
      customerStage(
        delivery({
          status: 'picked_up',
          courier_id: 'c1',
          estimated_at: '2026-12-02T15:20:00Z',
        }),
        'Jhon',
        NOW,
      ).key,
      customerStage(
        delivery({
          status: 'picked_up',
          courier_id: 'c1',
          estimated_at: '2026-12-02T15:02:00Z',
        }),
        'Jhon',
        NOW,
      ).key,
      customerStage(delivery({ status: 'delivered' }), 'Jhon', NOW).key,
    ]
    expect(keys).toEqual([
      'received',
      'accepted',
      'preparing',
      'ready',
      'courier_assigned',
      'on_the_way',
      'arriving',
      'delivered',
    ])
  })

  it('names the courier once one has the order', () => {
    expect(
      customerStage(
        delivery({ status: 'ready', courier_id: 'c1' }),
        'Jhon',
        NOW,
      ).description,
    ).toBe('Jhon va al restaurante por tu pedido.')
    expect(
      customerStage(delivery({ status: 'ready', courier_id: 'c1' }), null, NOW)
        .description,
    ).toBe('Tu domiciliario va al restaurante por tu pedido.')
  })

  it('switches to "por llegar" within three minutes of the estimate, and after it', () => {
    expect(ARRIVING_WITHIN_MS).toBe(180_000)
    const late = customerStage(
      delivery({
        status: 'picked_up',
        courier_id: 'c1',
        estimated_at: '2026-12-02T14:50:00Z',
      }),
      'Jhon',
      NOW,
    )
    expect(late.key).toBe('arriving')
  })

  it('never claims "por llegar" without an estimate', () => {
    expect(
      customerStage(
        delivery({ status: 'picked_up', courier_id: 'c1' }),
        'Jhon',
        NOW,
      ).key,
    ).toBe('on_the_way')
  })

  it('keeps pickup and table orders out of the courier stages', () => {
    expect(
      customerStage(delivery({ type: 'pickup', status: 'ready' }), null, NOW),
    ).toMatchObject({
      key: 'ready',
      description: 'Ya puedes pasar a recogerlo.',
    })
    expect(
      customerStage(delivery({ type: 'table', status: 'ready' }), null, NOW)
        .description,
    ).toBe('Ya sale para tu mesa.')
  })

  it('says cancelled plainly', () => {
    expect(
      customerStage(delivery({ status: 'cancelled' }), null, NOW).label,
    ).toBe('Cancelado')
  })
})
