import type { Metadata } from 'next'
import { FirstSteps } from '@/components/dashboard/first-steps'
import { OrderBoard } from '@/components/dashboard/orders/order-board'
import { StoreStatusBadge } from '@/components/orders/order-status-badge'
import { requireActiveStore } from '@/lib/dashboard/store-context'
import {
  TERMINAL_STATUSES,
  startOfLocalDay,
  type BoardOrder,
} from '@/lib/orders/kanban'
import { firstNameOnly } from '@/lib/reviews/dish-rating'
import { firstSteps, type FirstStep } from '@/lib/store/first-steps'
import { createClient } from '@/lib/supabase/server'
import { throwOnQueryError } from '@/lib/supabase/query-error'

export const metadata: Metadata = { title: 'Pedidos' }
export const dynamic = 'force-dynamic'

const BOARD_SELECT =
  'id, short_code, status, type, table_number, total, payment_status, payment_method, notes, created_at, courier_id, customer:profiles!orders_customer_id_fkey(full_name), courier:profiles!orders_courier_id_fkey(full_name), order_items(name_snapshot, quantity)'

/** Today's closed orders shown under the board; active ones are all shown. */
const HISTORY_LIMIT = 100

async function fetchBoardOrders(storeId: string): Promise<BoardOrder[]> {
  const supabase = await createClient()
  const since = startOfLocalDay(new Date()).toISOString()
  const terminal = TERMINAL_STATUSES.map((status) => `"${status}"`).join(',')
  // Two reads: every active order, however many, and the latest closed ones
  // of the day. One capped query sorted oldest first used to drop the
  // newest orders on a busy day.
  const [active, history] = await Promise.all([
    supabase
      .from('orders')
      .select(BOARD_SELECT)
      .eq('store_id', storeId)
      .not('status', 'in', `(${terminal})`)
      .order('created_at', { ascending: true }),
    supabase
      .from('orders')
      .select(BOARD_SELECT)
      .eq('store_id', storeId)
      .in('status', [...TERMINAL_STATUSES])
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(HISTORY_LIMIT),
  ])
  // An empty board must mean "no orders", never "the read failed".
  throwOnQueryError(active.error, 'merchant order board')
  throwOnQueryError(history.error, 'merchant order history')

  return [...(active.data ?? []), ...(history.data ?? [])].map((order) => ({
    id: order.id,
    short_code: order.short_code,
    status: order.status,
    type: order.type,
    table_number: order.table_number,
    total: Number(order.total),
    payment_status: order.payment_status,
    payment_method: order.payment_method,
    notes: order.notes,
    created_at: order.created_at,
    customer_name: order.customer?.full_name ?? null,
    courier_id: order.courier_id,
    courier_name: firstNameOnly(order.courier?.full_name),
    items: order.order_items.map((item) => ({
      name: item.name_snapshot,
      quantity: item.quantity,
    })),
  }))
}

/** A failed read hides the checklist; it never takes the orders down. */
async function fetchFirstSteps(storeId: string): Promise<FirstStep[] | null> {
  const supabase = await createClient()
  const [store, products] = await Promise.all([
    supabase
      .from('stores')
      .select('logo_url, cover_url, schedule, whatsapp_phone, theme')
      .eq('id', storeId)
      .maybeSingle(),
    supabase
      .from('products')
      // What customers see: a dish in a hidden category does not count.
      .select('image_url, menu_categories!inner(is_visible)')
      .eq('store_id', storeId)
      .eq('is_available', true)
      .eq('menu_categories.is_visible', true),
  ])
  const error = store.error ?? products.error
  if (error) console.error('Failed to load the first steps', error)
  if (!store.data || !products.data) return null
  return firstSteps({ ...store.data, products: products.data })
}

export default async function DashboardPage() {
  const { active } = await requireActiveStore('/dashboard')
  const [orders, steps] = await Promise.all([
    fetchBoardOrders(active.id),
    fetchFirstSteps(active.id),
  ])

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-h1 font-display font-semibold">Pedidos</h1>
          <p className="text-muted-foreground text-sm">
            {active.name} · los pedidos nuevos aparecen al instante.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StoreStatusBadge status={active.status} />
          <span className="text-muted-foreground text-xs">
            {active.is_open ? 'Recibiendo pedidos' : 'Pausada'}
          </span>
        </div>
      </header>
      {steps ? <FirstSteps steps={steps} status={active.status} /> : null}
      <OrderBoard storeId={active.id} initial={orders} />
    </div>
  )
}
