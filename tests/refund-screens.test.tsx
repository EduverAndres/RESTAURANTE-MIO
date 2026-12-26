import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import AdminPaymentsPage from '@/app/admin/payments/page'
import { HistorySection } from '@/components/dashboard/orders/history-section'
import type { BoardOrder } from '@/lib/orders/kanban'

vi.mock('@/lib/auth', () => ({ requireRole: vi.fn() }))
vi.mock('@/lib/payments/stuck-events', () => ({
  STUCK_EVENTS_LIMIT: 200,
  countActionable: (rows: Row[]) => rows.length,
  fetchStuckPaymentEvents: async () => ({ rows: db.events, total: 1 }),
}))
type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ events: [{}], orders: [{}], error: '' }))
/** Runs the filters over `db.orders`; a third order is left unread. */
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const query: Row = { data: db.orders, count: 3, error: db.error }
    query.from = query.select = () => query
    query.order = (_: string, by: Row) => (by.ascending ? query : null)
    query.limit = (max: number) => (max === 200 ? query : null)
    const keep = (equal: boolean) => (key: string, value: unknown) => {
      const rows = query.data as Row[]
      query.data = rows.filter((row) => (row[key] === value) === equal)
      return query
    }
    return Object.assign(query, { eq: keep(true), neq: keep(false) })
  },
}))
vi.mock('@/components/dashboard/orders/corporate-billing-dialog', () => ({
  CorporateBadge: () => null,
}))
vi.mock('@/components/refunds/record-refund-dialog', () => ({
  RecordRefundDialog: () => 'BUTTON',
}))

afterEach(cleanup)

it.each([
  ['cancelled', 'wompi', 'paid', /Cerquita le devuelve este pago/],
  ['delivered', 'wompi', 'paid', /BUTTON/],
  ['delivered', 'cash', 'pending', /reembolso a Cerquita|en efectivo:/],
  ['preparing', 'wompi', 'paid', /25\.000$/],
] as const)(
  'tells the merchant who refunds a %s %s order',
  (status, payment_method, payment_status, expected) => {
    const order = { id: 'o1', short_code: 'ABC123', total: 25000, items: [] }
    const created_at = '2026-12-24T17:00:00.000Z'
    const state = { status, payment_method, payment_status, created_at }
    render(
      <HistorySection
        orders={[{ ...order, ...state } as never as BoardOrder]}
      />,
    )
    const text = document.body.textContent
    expect(text).toMatch(expected)
    if (status === 'preparing') return
    // One answer only, never two of them side by side.
    expect(
      text?.match(/devuelve este pago|BUTTON|reembolso a|en efectivo:/g),
    ).toHaveLength(1)
  },
)

it('lists once every cancelled order Cerquita has to refund', async () => {
  db.events = [{ orderId: 'B', reason: 'refund_due', received_at: '2026-12' }]
  db.orders = [
    { id: 'A' },
    { id: 'B' },
    { id: 'cash', payment_method: 'cash' },
    { id: 'company', payment_method: 'corporate' },
    { id: 'alive', status: 'preparing' },
    { id: 'returned', payment_status: 'refunded' },
  ].map((other) => ({
    ...{ status: 'cancelled', payment_status: 'paid', payment_method: 'wompi' },
    ...{ short_code: other.id, total: 25000, stores: { name: 'Donde Javi' } },
    ...{ created_at: '2026-12-01', ...other },
  }))
  render(await AdminPaymentsPage())
  const text = document.body.textContent
  expect(text?.match(/#./g)).toEqual(['#A'])
  expect(text).toMatch(/#A.*Donde Javi.*25\.000.*BUTTON/)
  expect(text).toMatch(/3 sin cerrar.*2 de los mostrados.*2 más.*Faltan 1/)
  db.error = 'down'
  await expect(AdminPaymentsPage()).rejects.toThrow('Query failed')
})

it('describes refunds and double charges truthfully to the admin', async () => {
  Object.assign(db, { events: [], orders: [], error: '' })
  render(await AdminPaymentsPage())
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
    'Pagos por revisar',
  )
  expect(document.body.textContent).toMatch(/por devolver.*cobros repetidos/)
  expect(document.body.textContent).not.toMatch(/sin aplicar|Cada fila/)
})
