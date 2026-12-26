import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import GuestOrderPage from '@/app/(public)/t/[slug]/mesa/[token]/pedido/[orderId]/page'
import {
  FakePaymentsDb,
  ORDER_ID,
  STORE_ID,
  orderRow,
} from './helpers/fake-payments-db'

let db: FakePaymentsDb
vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('next/headers', () => ({ cookies: async () => new Map() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => db.client,
}))
vi.mock('@/lib/supabase/admin', () => ({}))
vi.mock('@/lib/payments/wompi/reconcile', () => ({}))
vi.mock('@/lib/tables/server', () => ({
  requireTableOrRedirect: async () => ({
    store: { id: STORE_ID, name: 'Arepa' },
    table: { number: 4 },
  }),
}))
vi.mock('@/components/providers/realtime-provider', () => ({
  useRealtimeChannel: () => {},
  useRealtimeRefresh: () => () => {},
}))
afterEach(cleanup)

it.each([
  ['wompi', 'pending', 'Pago pendiente'],
  ['wompi', 'paid', 'Pedido recibido'],
  ['cash', 'pending', 'Pedido recibido'],
])('a table order by %s, %s, reads "%s"', async (method, status, label) => {
  const payment = { payment_method: method, payment_status: status }
  db = new FakePaymentsDb(orderRow({ type: 'table', ...payment }))
  const params = { slug: 'arepa', token: 'tok', orderId: ORDER_ID }
  render(
    await GuestOrderPage({
      params: Promise.resolve(params),
      searchParams: Promise.resolve({}),
    }),
  )
  const card = screen.getByText('Estado actual').parentElement
  expect(card).toHaveTextContent(label)
})
