'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { markCourierPayoutPaid, markPayoutPaid } from '@/app/admin/actions'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatCOP } from '@/lib/format'
import {
  PAYOUT_PAYMENT_METHOD_LABELS,
  type PayoutPaymentMethod,
} from '@/lib/payouts/labels'

interface PayoutMarkPaidButtonProps {
  payoutId: string
  /** Negative when the store is the one paying Cerquita. */
  net: number
  /** A store payout (default) or a courier payout. */
  target?: 'stores' | 'couriers'
}

/** Records how a payout was paid, which is what closes it. */
export function PayoutMarkPaidButton({
  payoutId,
  net,
  target = 'stores',
}: PayoutMarkPaidButtonProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [method, setMethod] = useState<PayoutPaymentMethod>('bank_transfer')
  const [reference, setReference] = useState('')
  const [pending, startTransition] = useTransition()
  const received = net < 0
  const action = received ? 'Registrar pago recibido' : 'Marcar pagado'
  const amount = formatCOP(Math.abs(net))

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    startTransition(async () => {
      const markPaid =
        target === 'couriers' ? markCourierPayoutPaid : markPayoutPaid
      const result = await markPaid(payoutId, { method, reference })
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(
        received
          ? 'Pago de la tienda registrado.'
          : 'Liquidación marcada como pagada.',
      )
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-pill"
        >
          {action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Registrar el pago</DialogTitle>
            <DialogDescription>
              <strong className="text-foreground block">
                {received
                  ? `La tienda le paga ${amount} a Cerquita.`
                  : `Cerquita le paga ${amount} ${target === 'couriers' ? 'al domiciliario' : 'a la tienda'}.`}
              </strong>{' '}
              {received
                ? 'Regístralo solo si ese dinero ya llegó: la deuda queda saldada y deja de descontarse de sus próximas liquidaciones. '
                : null}
              Queda guardado con tu usuario. La otra parte verá el medio y la
              referencia.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`payout-method-${payoutId}`}>Cómo se pagó</Label>
            <Select
              value={method}
              onValueChange={(value) => setMethod(value as PayoutPaymentMethod)}
            >
              <SelectTrigger
                id={`payout-method-${payoutId}`}
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PAYOUT_PAYMENT_METHOD_LABELS).map(
                  ([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`payout-reference-${payoutId}`}>
              Referencia o número del comprobante
            </Label>
            <Input
              id={`payout-reference-${payoutId}`}
              value={reference}
              required
              maxLength={80}
              onChange={(event) => setReference(event.target.value)}
              className="rounded-control h-11"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="size-3.5 animate-spin"
                />
              ) : null}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
