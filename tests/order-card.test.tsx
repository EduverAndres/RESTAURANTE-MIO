import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoardColumn } from '@/components/dashboard/orders/board-column'
import { OrderCard } from '@/components/dashboard/orders/order-card'
import type { BoardOrder } from '@/lib/orders/kanban'

vi.mock('@/components/dashboard/orders/corporate-billing-dialog', () => ({
  CorporateBadge: () => null,
  CorporateBillingDialog: () => null,
}))

afterEach(cleanup)

const NOW = new Date('2026-12-24T17:05:00.000Z')

function orderWith(overrides: Partial<BoardOrder>): BoardOrder {
  return {
    id: 'o1',
    short_code: 'ABC123',
    status: 'accepted',
    type: 'delivery',
    table_number: null,
    total: 25000,
    payment_status: 'pending',
    payment_method: 'cash',
    notes: null,
    created_at: '2026-12-24T17:00:00.000Z',
    estimated_at: '2026-12-24T17:30:00.123Z',
    customer_name: 'Ana Pérez',
    guest: false,
    contact: null,
    courier_id: null,
    courier_name: null,
    items: [{ name: 'Hamburguesa', quantity: 1, options: [] }],
    ...overrides,
  }
}

function card(overrides: Partial<BoardOrder> = {}) {
  return render(
    <OrderCard
      order={orderWith(overrides)}
      now={NOW}
      pending={false}
      onTransition={() => {}}
    />,
  )
}

describe('OrderCard: the complete order', () => {
  it('shows every product, quantity, choice and note without clamping', () => {
    const notes = 'Sin cebolla, '.repeat(20).trim()
    const { container } = card({
      notes,
      items: [
        {
          name: 'Combo clásico · bien cocido',
          quantity: 2,
          options: [
            'Bebida: Limonada',
            'Adiciones: Queso',
            'Adiciones: Tocino',
          ],
        },
        { name: 'Papas', quantity: 1, options: [] },
        { name: 'Arepa', quantity: 3, options: [] },
        { name: 'Jugo', quantity: 4, options: [] },
        { name: 'Brownie', quantity: 5, options: ['Salsa: Arequipe'] },
      ],
    })
    for (const text of [
      '2× Combo clásico · bien cocido',
      'Bebida: Limonada',
      'Adiciones: Queso',
      'Adiciones: Tocino',
      '1× Papas',
      '3× Arepa',
      '4× Jugo',
      '5× Brownie',
      'Salsa: Arequipe',
      notes,
    ]) {
      expect(screen.getByText(text)).toBeVisible()
    }
    expect(container.querySelector('[class*="line-clamp"]')).toBeNull()
  })
})

describe('OrderCard: a delivery the restaurant carries itself', () => {
  const contact = {
    phone: '300 123 4567',
    address: 'Casa: Cra 50 # 80-10, Apto 301, portería azul',
  }

  it('shows who, where and a number to tap', () => {
    card({ contact })
    expect(screen.getByText('Ana Pérez')).toBeVisible()
    expect(screen.getByText(contact.address)).toBeVisible()
    expect(screen.getByRole('link', { name: /300 123 4567/ })).toHaveAttribute(
      'href',
      'tel:+573001234567',
    )
  })

  it('says the data is missing, not that the customer has none', () => {
    card({ contact: null })
    expect(screen.getByText(/Si no aparecen, recarga/)).toBeVisible()
    cleanup()
    card({ contact: { phone: null, address: null } })
    expect(screen.getByText('Dirección no disponible')).toBeVisible()
    expect(screen.getByText('Teléfono no disponible')).toBeVisible()
  })

  it('says nothing about delivery data where none is expected', () => {
    for (const other of [
      { status: 'pending' },
      { type: 'pickup' },
      { courier_id: 'c1' },
    ] as Partial<BoardOrder>[]) {
      card(other)
      expect(screen.queryByText(/datos de entrega/i)).toBeNull()
      cleanup()
    }
  })

  it('hides it the moment a Cerquita courier takes the order', () => {
    card({ contact, courier_id: 'c1' })
    expect(screen.queryByText(contact.address)).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('OrderCard: scheduled orders', () => {
  it('says when a scheduled order is for and does not call it late', () => {
    render(
      <BoardColumn
        column={{ status: 'accepted', title: 'Aceptados' }}
        orders={[
          orderWith({
            created_at: '2026-12-24T14:00:00.000Z',
            estimated_at: '2026-12-25T00:30:00+00:00',
          }),
        ]}
        now={NOW}
        pendingIds={new Set()}
        onTransition={() => {}}
      />,
    )
    expect(screen.getByText('Programado para hoy, 7:30 p. m.')).toBeVisible()
    expect(screen.queryByText(/con retraso/i)).toBeNull()
  })

  it('does not label an immediate order as scheduled', () => {
    card()
    expect(screen.queryByText(/Programado/)).toBeNull()
  })
})

describe('OrderCard: a table order without an account', () => {
  const WARNING = 'Sin cuenta: confirma en la mesa antes de preparar'
  const table = { type: 'table', table_number: 4, guest: true } as const

  it('asks to confirm at the table until it is being prepared', () => {
    for (const status of ['pending', 'accepted'] as const) {
      card({ ...table, status })
      expect(screen.getByText(WARNING)).toBeVisible()
      cleanup()
    }
    card({ ...table, status: 'preparing' })
    expect(screen.queryByText(WARNING)).toBeNull()
  })

  it('says nothing when the customer has an account or it is not a table', () => {
    card({ ...table, guest: false })
    card({ ...table, type: 'pickup' })
    expect(screen.queryByText(WARNING)).toBeNull()
  })
})
