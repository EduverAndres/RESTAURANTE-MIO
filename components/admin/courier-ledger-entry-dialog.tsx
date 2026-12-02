'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { recordCourierLedgerEntry } from '@/app/admin/actions'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCOP } from '@/lib/format'
import { cn } from '@/lib/utils'

type Kind = 'deposit' | 'adjustment'
type Direction = 'credit' | 'debit'

/**
 * Records a movement on a courier's cash account:
 *
 * - a deposit: cash they handed over, always positive; it pays their debt
 *   down at once, so a courier stopped by the cash cap can take cash orders
 *   again;
 * - an adjustment: a correction either way (a missed delivery to credit, a
 *   damage to charge), always with the reason written down.
 *
 * A deposit larger than what they owe asks once more before it is saved: a
 * typo there becomes money paid out at the next settlement.
 */
export function CourierLedgerEntryDialog({
  courierId,
  name,
  owed,
}: {
  courierId: string
  name: string
  /** What the courier owes right now, as a positive amount. */
  owed: number
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [kind, setKind] = useState<Kind>('deposit')
  const [direction, setDirection] = useState<Direction>('credit')
  const [amount, setAmount] = useState(owed > 0 ? String(owed) : '')
  const [note, setNote] = useState('')
  const [confirmOver, setConfirmOver] = useState(false)

  const value = Number(amount || 0)
  const overpays = kind === 'deposit' && owed > 0 && value > owed
  const needsNote = kind === 'adjustment' && note.trim() === ''

  function reset(nextOpen: boolean) {
    setOpen(nextOpen)
    if (!nextOpen) {
      setKind('deposit')
      setDirection('credit')
      setAmount(owed > 0 ? String(owed) : '')
      setNote('')
      setConfirmOver(false)
    }
  }

  const submit = () => {
    if (overpays && !confirmOver) {
      setConfirmOver(true)
      return
    }
    startTransition(async () => {
      const signed =
        kind === 'adjustment' && direction === 'debit' ? -value : value
      const result = await recordCourierLedgerEntry({
        courierId,
        kind,
        amount: signed,
        note,
      })
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(
        kind === 'deposit'
          ? `Consignación de ${name} registrada.`
          : `Ajuste a ${name} registrado.`,
      )
      reset(false)
      router.refresh()
    })
  }

  const segment = (active: boolean) =>
    cn(
      'h-10 flex-1 rounded-[var(--radius-md)] text-sm font-medium transition-colors',
      active
        ? 'bg-primary text-primary-foreground'
        : 'bg-muted text-muted-foreground hover:text-foreground',
    )

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="rounded-pill">
          Registrar movimiento
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Movimiento de {name}</DialogTitle>
          <DialogDescription>
            {owed > 0
              ? `Debe ${formatCOP(owed)} en efectivo cobrado.`
              : 'No tiene deuda de efectivo pendiente.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div
            role="radiogroup"
            aria-label="Tipo de movimiento"
            className="flex gap-2"
          >
            <button
              type="button"
              role="radio"
              aria-checked={kind === 'deposit'}
              onClick={() => {
                setKind('deposit')
                setConfirmOver(false)
              }}
              className={segment(kind === 'deposit')}
            >
              Consignación
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={kind === 'adjustment'}
              onClick={() => {
                setKind('adjustment')
                setConfirmOver(false)
              }}
              className={segment(kind === 'adjustment')}
            >
              Ajuste
            </button>
          </div>

          {kind === 'adjustment' ? (
            <div
              role="radiogroup"
              aria-label="Sentido del ajuste"
              className="flex gap-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={direction === 'credit'}
                onClick={() => setDirection('credit')}
                className={segment(direction === 'credit')}
              >
                A favor del domiciliario
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={direction === 'debit'}
                onClick={() => setDirection('debit')}
                className={segment(direction === 'debit')}
              >
                Cargo al domiciliario
              </button>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={`ledger-amount-${courierId}`}>Valor (COP)</Label>
            <Input
              id={`ledger-amount-${courierId}`}
              inputMode="numeric"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value.replace(/[^\d]/g, ''))
                setConfirmOver(false)
              }}
              className="rounded-control h-11"
            />
            {overpays ? (
              <p
                role="status"
                className="text-destructive-on-tint text-xs font-medium"
              >
                Es más de lo que debe ({formatCOP(owed)}). La diferencia quedará
                a su favor y se le pagará en la próxima liquidación.
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`ledger-note-${courierId}`}>
              {kind === 'deposit' ? 'Referencia' : 'Motivo del ajuste'}{' '}
              {kind === 'deposit' ? (
                <span className="text-muted-foreground font-normal">
                  (opcional)
                </span>
              ) : null}
            </Label>
            <Input
              id={`ledger-note-${courierId}`}
              value={note}
              maxLength={200}
              placeholder={
                kind === 'deposit'
                  ? 'Ej.: Nequi 12:40, recibo 0045'
                  : 'Ej.: Entrega del 28/11 sin registrar'
              }
              onChange={(event) => setNote(event.target.value)}
              className="rounded-control h-11"
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => reset(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button
            onClick={submit}
            disabled={pending || value <= 0 || needsNote}
          >
            {pending ? (
              <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
            ) : null}
            {overpays && !confirmOver
              ? 'Registrar'
              : overpays
                ? 'Sí, registrar de todas formas'
                : 'Registrar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
