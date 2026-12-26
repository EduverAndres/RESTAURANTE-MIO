import type { Metadata } from 'next'
import { OrderBoard } from '@/components/dashboard/orders/order-board'
import { PickupOnlyNotice } from '@/components/dashboard/store/pickup-only-notice'
import { StoreStatusBadge } from '@/components/orders/order-status-badge'
import { requireActiveStore } from '@/lib/dashboard/store-context'
import { fetchBoardOrders } from '@/lib/orders/board-server'

export const metadata: Metadata = { title: 'Pedidos' }
export const dynamic = 'force-dynamic'

export default async function DashboardPage() {
  const { active } = await requireActiveStore('/dashboard')
  const orders = await fetchBoardOrders(active.id)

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
      <PickupOnlyNotice store={active} />
      <OrderBoard storeId={active.id} initial={orders} />
    </div>
  )
}
