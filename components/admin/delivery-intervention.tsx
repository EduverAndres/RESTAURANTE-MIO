'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useId, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { intervenInDelivery } from '@/app/admin/actions'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { OrderStatus } from '@/types/app'

type Mode = 'release' | 'reassign' | 'cancel'

export interface InterventionCourier {
  id: string
  name: string
}

const SUCCESS: Record<Mode, string> = {
  release: 'Pedido devuelto a la bolsa.',
  reassign: 'Domiciliario asignado.',
  cancel: 'Pedido cancelado.',
}

/**
 * What an admin can do with a delivery that got stuck, each behind a
 * confirmation that says who will be told: give it back to the pool (while
 * it is still at the restaurant), hand it to another active courier, or
 * cancel it with the reason on record.
 */
export function DeliveryIntervention({
  orderId,
  shortCode,
  status,
  currentCourierId,
  paidOnline,
  couriers,
}: {
  orderId: string
  shortCode: string
  status: OrderStatus
  currentCourierId: string | null
  /** Paid through a gateway: cancelling it leaves a refund to record. */
  paidOnline: boolean
  /** Active couriers the order can go to. */
  couriers: InterventionCourier[]
}) {
  const router = useRouter()
  const [mode, setMode] = useState<Mode | null>(null)
  const [courierId, setCourierId] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const selectId = useId()
  const reasonId = useId()

  const candidates = couriers.filter(
    (courier) => courier.id !== currentCourierId,
  )
  const canRelease = status === 'ready' && currentCourierId !== null
  const assignLabel = currentCourierId ? 'Reasignar' : 'Asignar'

  function close() {
    if (pending) return
    setMode(null)
    setCourierId('')
    setReason('')
    setError(null)
  }

  function submit() {
    if (!mode) return
    setError(null)
    startTransition(async () => {
      const result = await intervenInDelivery(
        mode === 'release'
          ? { action: 'release', orderId }
          : mode === 'reassign'
            ? { action: 'reassign', orderId, courierId }
            : { action: 'cancel', orderId, reason },
      )
      if (!result.ok) {
        setError(result.error)
        return
      }
      toast.success(SUCCESS[mode])
      setMode(null)
      setCourierId('')
      setReason('')
      router.refresh()
    })
  }

  const titles: Record<Mode, string> = {
    release: `Devolver el pedido #${shortCode} a la bolsa`,
    reassign: `${assignLabel} el pedido #${shortCode}`,
    cancel: `Cancelar el pedido #${shortCode}`,
  }
  const descriptions: Record<Mode, string> = {
    release:
      'El domiciliario actual deja de tenerlo y vuelve a estar disponible para todos. Avisamos al domiciliario, al restaurante y al cliente.',
    reassign: currentCourierId
      ? 'Pasa a otro domiciliario aprobado. El código de entrega del cliente no cambia. Avisamos a los dos domiciliarios, al restaurante y al cliente.'
      : 'Lo toma un domiciliario aprobado sin pasar por la bolsa. Avisamos al domiciliario, al restaurante y al cliente.',
    cancel: `El pedido se cancela y no genera ganancia de entrega. Avisamos al cliente, al restaurante y al domiciliario.${
      paidOnline
        ? ' Ya estaba pagado en línea: después registra el reembolso en Admin › Pedidos.'
        : ''
    }`,
  }

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {canRelease ? (
        <Button
          size="sm"
          variant="outline"
          className="rounded-pill"
          onClick={() => setMode('release')}
        >
          Liberar
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="rounded-pill"
        disabled={candidates.length === 0}
        title={
          candidates.length === 0
            ? 'No hay otro domiciliario activo'
            : undefined
        }
        onClick={() => setMode('reassign')}
      >
        {assignLabel}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="rounded-pill text-destructive"
        onClick={() => setMode('cancel')}
      >
        Cancelar
      </Button>

      <Dialog open={mode !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          {mode ? (
            <>
              <DialogHeader>
                <DialogTitle>{titles[mode]}</DialogTitle>
                <DialogDescription>{descriptions[mode]}</DialogDescription>
              </DialogHeader>
              {mode === 'reassign' ? (
                <div className="space-y-1.5">
                  <Label htmlFor={selectId}>Nuevo domiciliario</Label>
                  <select
                    id={selectId}
                    value={courierId}
                    onChange={(event) => setCourierId(event.target.value)}
                    className="border-input bg-background rounded-control h-11 w-full border px-3 text-sm"
                  >
                    <option value="">Elige un domiciliario activo</option>
                    {candidates.map((courier) => (
                      <option key={courier.id} value={courier.id}>
                        {courier.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {mode === 'cancel' ? (
                <div className="space-y-1.5">
                  <Label htmlFor={reasonId}>Motivo</Label>
                  <Textarea
                    id={reasonId}
                    value={reason}
                    maxLength={300}
                    rows={3}
                    placeholder="Ej.: el domiciliario no responde y el cliente pidió cancelar."
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              ) : null}
              <DialogFooter>
                <Button variant="ghost" onClick={close} disabled={pending}>
                  Volver
                </Button>
                <Button
                  onClick={submit}
                  disabled={
                    pending ||
                    (mode === 'reassign' && !courierId) ||
                    (mode === 'cancel' && reason.trim().length < 5)
                  }
                  className={
                    mode === 'cancel'
                      ? 'bg-destructive hover:bg-destructive/90 text-white'
                      : undefined
                  }
                >
                  {pending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                    />
                  ) : null}
                  {mode === 'release'
                    ? 'Sí, liberar'
                    : mode === 'reassign'
                      ? assignLabel
                      : 'Cancelar pedido'}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
