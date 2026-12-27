import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import DashboardPage from '@/app/dashboard/page'
import type { BoardOrder } from '@/lib/orders/kanban'

vi.mock('server-only', () => ({}))
const active = {
  id: 'store-1',
  name: 'Arepa',
  status: 'active',
  is_open: true,
  lat: 11 as number | null,
  lng: -74.8,
}
vi.mock('@/lib/dashboard/store-context', () => ({
  requireActiveStore: async () => ({ active }),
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
const ors: string[] = []
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from() {
      let active = false
      const chain = {
        select: (columns: string) => (selects.push(columns), chain),
        eq: () => chain,
        not: () => ((active = true), chain),
        in: () => chain,
        or: (filter: string) => (ors.push(filter), chain),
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
                    customer_id: null,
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
    guest: true,
    items: [{ name: 'Combo', quantity: 2, options: ['Bebida: Limonada'] }],
  })
  expect(selects[0]).toMatch(/estimated_at/)
  expect(selects[0]).toMatch(/, customer_id,/)
  expect(selects[0]).toMatch(/order_items\([^)]*options/)
})

it('tells the owner of a store without a location, and where to set it', async () => {
  const { unmount } = render(await DashboardPage())
  expect(screen.queryByRole('note')).toBeNull()
  unmount()

  active.lat = null
  render(await DashboardPage())
  active.lat = 11
  expect(screen.getByRole('note')).toHaveTextContent(
    /solo recibe pedidos para recoger/,
  )
  expect(screen.getByRole('link', { name: /Tienda/ })).toHaveAttribute(
    'href',
    '/dashboard/store#store-address',
  )
})

it('keeps an order of last night that closed today, by the day in Bogotá', async () => {
  // 23:30 of the 25th in Bogotá, already the 26th in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T04:30:00Z') })
  ors.length = 0
  await DashboardPage()
  vi.useRealTimers()
  const today = 'gte.2026-12-25T05:00:00.000Z'
  expect(ors).toEqual([
    `created_at.${today},delivered_at.${today},cancelled_at.${today}`,
  ])
})
