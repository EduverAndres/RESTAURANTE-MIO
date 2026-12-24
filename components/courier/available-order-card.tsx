'use client'

import {
  BanknoteIcon,
  BuildingIcon,
  ClockIcon,
  CreditCardIcon,
  LoaderCircleIcon,
  MapPinIcon,
  RouteIcon,
  StoreIcon,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { claimOrder } from '@/app/courier/actions'
import { Button } from '@/components/ui/button'
import type { CourierOrderSummary } from '@/lib/courier/orders'
import { formatCOP } from '@/lib/format'
import { formatTimeCO } from '@/lib/format-date'
import { formatDistance } from '@/lib/geo'

/**
 * One order waiting in the pool, with everything a courier decides on at a
 * glance: what they earn (tip apart), what to collect, where to pick it up,
 * where it goes (the street; the apartment and gate details come with the
 * order) and how far. Taking it needs the "En línea" switch on, because the
 * customer is about to be told someone is coming and will look for them on
 * the map; the server checks the same thing.
 */
export function AvailableOrderCard({
  order,
  canClaim = true,
  online = true,
}: {
  order: CourierOrderSummary
  canClaim?: boolean
  online?: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function claim() {
    startTransition(async () => {
      const result = await claimOrder(order.id, order.courierFee)
      if (!result.ok) {
        toast.error(result.error)
        router.refresh()
        return
      }
      toast.success('Pedido asignado. ¡A rodar!')
      // A full navigation, not `router.push`: the claim itself fires a
      // realtime event, and the debounced `router.refresh()` it triggers
      // landed while the soft navigation was in flight and cancelled it —
      // the courier saw "Pedido asignado" and stayed on the pool.
      window.location.assign(`/courier/${order.id}`)
    })
  }

  const facts = [
    {
      key: 'pago',
      label: 'Pago',
      icon:
        order.cashToCollect !== null ? (
          <BanknoteIcon
            aria-hidden="true"
            className="text-accent-strong size-4 shrink-0"
          />
        ) : order.corporate ? (
          <BuildingIcon
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
        ) : (
          <CreditCardIcon
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
        ),
      value:
        order.cashToCollect !== null
          ? `Efectivo: cobra ${formatCOP(order.cashToCollect)}`
          : order.corporate
            ? 'Cuenta de empresa: no cobres nada'
            : 'Pagado en línea: no cobres nada',
      strong: order.cashToCollect !== null,
    },
    {
      key: 'recogida',
      label: 'Recoge en',
      icon: (
        <StoreIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0"
        />
      ),
      value: order.storeAddress ?? order.storeName,
      strong: false,
    },
    {
      key: 'entrega',
      label: 'Entrega en',
      icon: (
        <MapPinIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0"
        />
      ),
      value: order.addressLine ?? 'Dirección disponible al tomar el pedido',
      strong: false,
    },
    {
      key: 'distancia',
      label: 'Distancia',
      icon: (
        <RouteIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0"
        />
      ),
      value:
        order.distanceKm !== null
          ? `${formatDistance(order.distanceKm)} en línea recta`
          : 'Distancia no disponible',
      strong: false,
    },
    order.rideMinutes !== null
      ? {
          key: 'tiempo',
          label: 'Tiempo estimado',
          icon: (
            <ClockIcon
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0"
            />
          ),
          value: `~${order.rideMinutes} min de recorrido`,
          strong: false,
        }
      : null,
  ].filter((fact) => fact !== null)

  return (
    <article
      aria-label={`Pedido #${order.shortCode}`}
      className="rounded-card border-border bg-card shadow-soft flex h-full flex-col gap-3 border p-4"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-muted-foreground font-mono text-xs">
            #{order.shortCode} · {formatTimeCO(order.createdAt)}
          </p>
          <p className="flex items-center gap-1.5 font-semibold">
            <StoreIcon aria-hidden="true" className="text-primary size-4" />
            <span className="truncate">{order.storeName}</span>
          </p>
        </div>
        <p className="text-right">
          <span className="text-muted-foreground block text-xs">Ganas</span>
          <span className="font-display text-xl font-semibold tabular-nums">
            {formatCOP(order.earnings)}
          </span>
          {order.tip > 0 ? (
            <span className="text-success-on-tint block text-xs font-medium tabular-nums">
              incluye {formatCOP(order.tip)} de propina
            </span>
          ) : null}
          {order.courierFee > 0 ? (
            <span className="text-muted-foreground block text-xs tabular-nums">
              ya descontada la tarifa de {formatCOP(order.courierFee)}
            </span>
          ) : null}
        </p>
      </header>

      <dl className="space-y-1.5 text-sm">
        {facts.map((fact) => (
          <div key={fact.key} className="flex items-start gap-1.5">
            {/* Inside the dt: a description list allows only dt and dd. */}
            <dt className="mt-0.5">
              <span className="sr-only">{fact.label}</span>
              {fact.icon}
            </dt>
            <dd
              className={fact.strong ? 'font-medium' : 'text-muted-foreground'}
            >
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>

      {canClaim ? (
        <div className="mt-auto space-y-1.5 pt-1">
          <Button
            type="button"
            onClick={claim}
            disabled={pending || !online}
            aria-describedby={online ? undefined : `offline-${order.id}`}
            className="rounded-pill h-12 w-full text-base transition-transform active:scale-[0.98]"
          >
            {pending ? (
              <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
            ) : null}
            Tomar pedido
          </Button>
          {online ? null : (
            <p
              id={`offline-${order.id}`}
              className="text-muted-foreground text-center text-xs"
            >
              Ponte en línea para tomar pedidos.
            </p>
          )}
        </div>
      ) : null}
    </article>
  )
}
