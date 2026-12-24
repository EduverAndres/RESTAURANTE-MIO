import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import DashboardPage from '@/app/dashboard/page'
import type { BoardOrder } from '@/lib/orders/kanban'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/dashboard/store-context', () => ({
  requireActiveStore: async () => ({
    active: { id: 'store-1', name: 'Arepa', status: 'active', is_open: true },
  }),
}))
vi.mock('@/lib/orders/delivery-contact', () => ({
  fetchDeliveryContacts: async (storeId: string) =>
    new Map([[`${storeId}-order`, { phone: '300', address: 'Cra 50' }]]),
}))
vi.mock('@/components/dashboard/orders/order-board', () => ({
  OrderBoard: ({ initial }: { initial: BoardOrder[] }) => (
    <pre data-testid="orders">{JSON.stringify(initial)}</pre>
  ),
}))

const selects: string[] = []
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from() {
      let active = false
      const chain = {
        select: (columns: string) => (selects.push(columns), chain),
        eq: () => chain,
        not: () => ((active = true), chain),
        in: () => chain,
        gte: () => chain,
        order: () => chain,
        limit: () => chain,
        then: (resolve: (answer: unknown) => void) =>
          resolve({
            error: null,
            data: active
              ? [
                  {
                    id: 'store-1-order',
                    total: 1,
                    estimated_at: '2026-12-25T00:30:00+00:00',
                    customer: null,
                    courier: null,
                    order_items: [
                      {
                        name_snapshot: 'Combo',
                        quantity: 2,
                        options: [
                          {
                            option: 'Bebida',
                            value: 'Limonada',
                            price_delta: 0,
                          },
                        ],
                      },
                    ],
                  },
                ]
              : [],
          }),
      }
      return chain
    },
  }),
}))

afterEach(cleanup)

it('hands the board the choices, the promised time and the delivery contact', async () => {
  render(await DashboardPage())
  const [order] = JSON.parse(screen.getByTestId('orders').textContent!)
  expect(order).toMatchObject({
    estimated_at: '2026-12-25T00:30:00+00:00',
    contact: { phone: '300', address: 'Cra 50' },
    items: [{ name: 'Combo', quantity: 2, options: ['Bebida: Limonada'] }],
  })
  expect(selects[0]).toMatch(/estimated_at/)
  expect(selects[0]).toMatch(/order_items\([^)]*options/)
})
