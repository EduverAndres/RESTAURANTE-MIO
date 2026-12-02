import Link from 'next/link'
import { DeliveryIntervention } from '@/components/admin/delivery-intervention'
import { OrderStatusBadge } from '@/components/orders/order-status-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { ActiveCourier, InFlightDelivery } from '@/lib/couriers/admin'
import { formatCOP } from '@/lib/format'
import { deliveryWait, formatWait } from '@/lib/orders/stuck'

/**
 * Deliveries between the kitchen and the customer's door, with how long
 * each has waited at its step and what an admin can do about it. A stuck one
 * (waiting longer than it should) is flagged in red.
 */
export function InFlightDeliveries({
  deliveries,
  couriers,
  courierNames,
  now,
}: {
  deliveries: InFlightDelivery[]
  /** Active couriers, for reassigning. */
  couriers: ActiveCourier[]
  /** Names to show in a courier column; omit on a single courier's page. */
  courierNames?: ReadonlyMap<string, string>
  now: Date
}) {
  return (
    <div className="rounded-card bg-card shadow-1 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Pedido</TableHead>
            <TableHead>Estado</TableHead>
            {courierNames ? <TableHead>Domiciliario</TableHead> : null}
            <TableHead>Esperando</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="text-right">Intervenir</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {deliveries.map((order) => {
            const wait = deliveryWait(order, now)
            return (
              <TableRow key={order.id}>
                <TableCell>
                  <span className="block font-mono font-medium">
                    #{order.short_code}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {order.storeName}
                  </span>
                </TableCell>
                <TableCell>
                  <OrderStatusBadge status={order.status} />
                </TableCell>
                {courierNames ? (
                  <TableCell>
                    {order.courier_id ? (
                      <Link
                        href={`/admin/domiciliarios/${order.courier_id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {courierNames.get(order.courier_id) ?? 'Domiciliario'}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        Sin domiciliario
                      </span>
                    )}
                  </TableCell>
                ) : null}
                <TableCell
                  className={
                    wait.stuck
                      ? 'text-destructive font-medium tabular-nums'
                      : 'tabular-nums'
                  }
                >
                  {formatWait(wait.minutes)}
                  {wait.stuck ? (
                    <span className="block text-xs font-normal">Revisar</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCOP(order.total)}
                  {order.payment_method === 'cash' ? (
                    <span className="text-muted-foreground block text-xs">
                      En efectivo
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right">
                  <DeliveryIntervention
                    orderId={order.id}
                    shortCode={order.short_code}
                    status={order.status}
                    currentCourierId={order.courier_id}
                    paidOnline={order.payment_method !== 'cash'}
                    couriers={couriers}
                  />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
