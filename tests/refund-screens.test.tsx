import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import AdminOverviewPage from '@/app/admin/page'
import AdminPaymentsPage from '@/app/admin/payments/page'
import { HistorySection } from '@/components/dashboard/orders/history-section'
import type { BoardOrder } from '@/lib/orders/kanban'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/auth', () => ({ requireRole: vi.fn() }))
/** Answers `db.events` to every read of the admin's session. */
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const query: Row = { data: db.events, count: db.events.length }
    for (const step of ['from', 'select', 'is', 'eq', 'neq', 'order', 'limit'])
      query[step] = () => query
    return query
  },
}))
type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ events: [{}], orders: [{}], error: '' }))
const OWED = {
  ...{ status: 'cancelled', payment_status: 'paid', payment_method: 'wompi' },
  ...{ total: 25000, payment_ref: 'tx', created_at: '2026-12-01' },
  stores: { name: 'Donde Javi' },
}
const event = (id: string, event_id = 'tx') => ({
  ...{ id: `${id}-${event_id}`, event_id, status: 'APPROVED' },
  ...{ amount_in_cents: 2_500_000, received_at: '2026-12' },
  orders: { ...OWED, id, short_code: id },
})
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

it('dates the closed orders of another day, by the day in Bogotá', () => {
  // 00:30 of the 26th in Bogotá.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T05:30:00Z') })
  const closed = { status: 'delivered', payment_method: 'cash', items: [] }
  const orders = ['2026-12-26T05:10:00Z', '2026-12-26T04:50:00Z'].map(
    (created_at) => ({ ...closed, id: created_at, total: 1, created_at }),
  )
  render(<HistorySection orders={orders as never as BoardOrder[]} />)
  vi.useRealTimers()
  const [today, before] = screen.getAllByRole('listitem', { hidden: true })
  expect(today).toHaveTextContent(/12:10/)
  expect(today).not.toHaveTextContent(/dic/)
  expect(before).toHaveTextContent(/25 (de )?dic.*11:50/)
})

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
  db.events = [event('B')]
  db.orders = [
    { id: 'A' },
    { id: 'B' },
    { id: 'cash', payment_method: 'cash' },
    { id: 'company', payment_method: 'corporate' },
    { id: 'alive', status: 'preparing' },
    { id: 'returned', payment_status: 'refunded' },
  ].map((other) => ({
    ...{ ...OWED, short_code: other.id, ...other },
  }))
  render(await AdminPaymentsPage())
  const text = document.body.textContent
  expect(text?.match(/#./g)).toEqual(['#B', '#A'])
  expect(text).toMatch(/#A.*Donde Javi.*25\.000.*BUTTON/)
  expect(text).toMatch(/3 sin cerrar.*2 de los mostrados.*2 más.*Faltan 1/)
  db.error = 'down'
  await expect(AdminPaymentsPage()).rejects.toThrow('Query failed')
})

it('keeps the refund of an order that was also charged twice', async () => {
  // Two payments to give back: hiding either one keeps the customer's money.
  const orders = [{ ...OWED, id: 'A', short_code: 'A' }]
  Object.assign(db, { events: [event('A', 'tx2')], orders, error: '' })
  render(await AdminPaymentsPage())
  expect(document.body.textContent).toMatch(/Por devolver.*Cobrado dos veces/)
})

it('counts the refunds due on the overview too', async () => {
  Object.assign(db, { events: [], orders: [{ ...OWED, id: 'A' }], error: '' })
  render(await AdminOverviewPage())
  expect(document.body.textContent).toMatch(/1Pagos por revisar3 sin cerrar/)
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
