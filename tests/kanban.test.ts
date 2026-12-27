import { describe, expect, it } from 'vitest'
import {
  CORPORATE_BADGE_LABEL,
  KANBAN_COLUMNS,
  deliveryStageOf,
  elapsedLabel,
  groupOrdersForBoard,
  isCorporateOrder,
  itemsSummary,
  startOfLocalDay,
  type BoardOrder,
} from '@/lib/orders/kanban'

const NOW = new Date('2026-09-11T15:00:00.000Z')

function order(overrides: Partial<BoardOrder> & { id: string }): BoardOrder {
  return {
    short_code: 'ABC123',
    status: 'pending',
    type: 'delivery',
    table_number: null,
    total: 25000,
    payment_status: 'paid',
    payment_method: 'cash',
    notes: null,
    created_at: '2026-09-11T14:50:00.000Z',
    customer_name: 'Ana',
    guest: false,
    courier_id: null,
    courier_name: null,
    estimated_at: null,
    contact: null,
    items: [{ name: 'Hamburguesa', quantity: 1, options: [] }],
    ...overrides,
  }
}

describe('KANBAN_COLUMNS', () => {
  it('lists the five active statuses in flow order with Spanish titles', () => {
    expect(KANBAN_COLUMNS.map((column) => column.status)).toEqual([
      'pending',
      'accepted',
      'preparing',
      'ready',
      'picked_up',
    ])
    expect(KANBAN_COLUMNS[0].title).toBe('Nuevos')
    expect(KANBAN_COLUMNS[4].title).toBe('En camino')
  })
})

describe('groupOrdersForBoard', () => {
  it('splits active orders per column and terminal ones into history', () => {
    const board = groupOrdersForBoard([
      order({ id: '1', status: 'pending' }),
      order({ id: '2', status: 'preparing' }),
      order({ id: '3', status: 'delivered' }),
      order({ id: '4', status: 'cancelled' }),
      order({ id: '5', status: 'pending', created_at: '2026-09-11T14:00:00Z' }),
    ])
    expect(board.columns.pending.map((item) => item.id)).toEqual(['5', '1'])
    expect(board.columns.preparing.map((item) => item.id)).toEqual(['2'])
    expect(board.columns.accepted).toEqual([])
    expect(board.history.map((item) => item.id)).toEqual(['3', '4'])
  })

  it('orders active columns oldest first and history newest first', () => {
    const board = groupOrdersForBoard([
      order({
        id: 'old',
        status: 'delivered',
        created_at: '2026-09-11T10:00:00Z',
      }),
      order({
        id: 'new',
        status: 'delivered',
        created_at: '2026-09-11T12:00:00Z',
      }),
    ])
    expect(board.history.map((item) => item.id)).toEqual(['new', 'old'])
  })
})

describe('elapsedLabel', () => {
  it('formats minutes and hours in Spanish', () => {
    expect(elapsedLabel('2026-09-11T14:59:40.000Z', NOW)).toBe('ahora')
    expect(elapsedLabel('2026-09-11T14:50:00.000Z', NOW)).toBe('hace 10 min')
    expect(elapsedLabel('2026-09-11T13:30:00.000Z', NOW)).toBe(
      'hace 1 h 30 min',
    )
    expect(elapsedLabel('2026-09-11T11:00:00.000Z', NOW)).toBe('hace 4 h')
  })
})

describe('itemsSummary', () => {
  it('joins quantities and names, truncating long lists', () => {
    const item = (name: string, quantity: number) => ({
      name,
      quantity,
      options: [],
    })
    expect(itemsSummary([item('Papas', 2)])).toBe('2× Papas')
    expect(
      itemsSummary([item('A', 1), item('B', 3), item('C', 1), item('D', 1)]),
    ).toBe('1× A, 3× B, 1× C +1 más')
    expect(itemsSummary([])).toBe('Sin productos')
  })
})

describe('startOfLocalDay', () => {
  it('returns midnight of the given date in local time', () => {
    const start = startOfLocalDay(new Date(2026, 8, 11, 15, 30))
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
    expect(start.getDate()).toBe(11)
  })
})

describe('corporate orders on the board', () => {
  it('flags only orders paid with a company account', () => {
    expect(
      isCorporateOrder(order({ id: 'a', payment_method: 'corporate' })),
    ).toBe(true)
    for (const method of ['cash', 'wompi', 'mercadopago', 'mock'] as const) {
      expect(isCorporateOrder(order({ id: 'b', payment_method: method }))).toBe(
        false,
      )
    }
  })

  it('tells the kitchen not to collect', () => {
    expect(CORPORATE_BADGE_LABEL).toBe('Empresa · no cobrar')
  })
})

describe('deliveryStageOf', () => {
  it('flags an unpaid online order before anything else', () => {
    expect(
      deliveryStageOf(
        order({ id: 'a', payment_method: 'wompi', payment_status: 'pending' }),
      ),
    ).toMatchObject({ stage: 'awaiting_payment', tone: 'warning' })
    expect(
      deliveryStageOf(
        order({
          id: 'b',
          type: 'pickup',
          payment_method: 'wompi',
          payment_status: 'pending',
        }),
      )?.stage,
    ).toBe('awaiting_payment')
  })

  it('tells waiting for a courier from a courier on the way to the store', () => {
    expect(deliveryStageOf(order({ id: 'a', status: 'ready' }))).toMatchObject({
      stage: 'awaiting_courier',
      label: 'Esperando domiciliario',
    })
    expect(
      deliveryStageOf(
        order({
          id: 'b',
          status: 'ready',
          courier_id: 'c1',
          courier_name: 'Pedro',
        }),
      ),
    ).toMatchObject({
      stage: 'courier_assigned',
      label: 'Asignado a Pedro: viene por el pedido',
    })
  })

  it('names who carries an order on its way, courier or own rider', () => {
    expect(
      deliveryStageOf(
        order({
          id: 'a',
          status: 'picked_up',
          courier_id: 'c1',
          courier_name: 'Pedro',
        }),
      )?.label,
    ).toBe('Pedro va hacia el cliente')
    expect(
      deliveryStageOf(order({ id: 'b', status: 'picked_up' }))?.label,
    ).toBe('Con tu repartidor, hacia el cliente')
  })

  it('says nothing for pickup and table orders once paid', () => {
    expect(
      deliveryStageOf(order({ id: 'a', type: 'pickup', status: 'ready' })),
    ).toBeNull()
    expect(
      deliveryStageOf(order({ id: 'b', type: 'table', status: 'preparing' })),
    ).toBeNull()
  })
})
