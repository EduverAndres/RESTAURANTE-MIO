'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { setPlatformFees } from '@/app/admin/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { COURIER_FREE_DELIVERIES } from '@/lib/couriers/ledger'
import {
  MAX_COURIER_FEE,
  MAX_SERVICE_FEE,
  platformFeesSchema,
  type PlatformFees,
} from '@/lib/validations/admin'

const FIELDS = [
  {
    key: 'serviceFee',
    label: 'Tarifa de servicio ($)',
    hint: 'La paga el cliente en domicilio y para recoger. No aplica en la mesa ni en pedidos de empresas.',
    max: MAX_SERVICE_FEE,
  },
  {
    key: 'courierFee',
    label: 'Tarifa por entrega ($)',
    hint: `Sale del valor del domicilio, nunca de la propina. Las primeras ${COURIER_FREE_DELIVERIES} entregas de cada domiciliario no pagan.`,
    max: MAX_COURIER_FEE,
  },
] as const

export function PlatformFeesForm({ initial }: { initial: PlatformFees }) {
  const router = useRouter()
  // Text, so an emptied field is an error and not a silent 0.
  const [values, setValues] = useState({
    serviceFee: String(initial.serviceFee),
    courierFee: String(initial.courierFee),
  })
  const [pending, startTransition] = useTransition()

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = platformFeesSchema.safeParse({
      serviceFee: parseFloat(values.serviceFee),
      courierFee: parseFloat(values.courierFee),
    })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Datos inválidos.')
      return
    }
    startTransition(async () => {
      const result = await setPlatformFees(parsed.data)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Tarifas actualizadas.')
      router.refresh()
    })
  }

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-card bg-card shadow-1 p-card space-y-5"
    >
      {FIELDS.map(({ key, label, hint, max }) => (
        <div key={key} className="space-y-1.5">
          <Label htmlFor={key}>{label}</Label>
          <Input
            id={key}
            type="number"
            inputMode="numeric"
            required
            min={0}
            max={max}
            step={1}
            aria-describedby={`${key}-hint`}
            value={values[key]}
            onChange={(event) =>
              setValues((current) => ({
                ...current,
                [key]: event.target.value,
              }))
            }
            className="rounded-control h-11 max-w-40 tabular-nums"
          />
          <p id={`${key}-hint`} className="text-muted-foreground text-xs">
            {hint}
          </p>
        </div>
      ))}
      <Button
        type="submit"
        disabled={pending}
        aria-busy={pending}
        className="rounded-pill"
      >
        {pending ? (
          <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
        ) : null}
        Guardar
      </Button>
    </form>
  )
}
