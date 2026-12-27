'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { cancelStoreInvitation, linkStoreOwner } from '@/app/admin/actions'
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
import { emailSchema } from '@/lib/validations/auth'

interface StoreOwnerCellProps {
  storeId: string
  storeName: string
  ownerName: string | null
  ownerEmail: string | null
  /** Invited to own the store and not in yet. */
  pendingEmail: string | null
  /** The accounts could not be read: emails and invitations are unknown. */
  unavailable?: boolean
}

/** Who owns a store, and the way to hand it to someone else by email. */
export function StoreOwnerCell({
  storeId,
  storeName,
  ownerName,
  ownerEmail,
  pendingEmail,
  unavailable = false,
}: StoreOwnerCellProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  /** The validated email, once the admin moves on to the confirmation. */
  const [email, setEmail] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function onOpenChange(next: boolean) {
    setOpen(next)
    setValue('')
    setEmail(null)
    setError(null)
  }

  function link(target: string, onError: (message: string) => void) {
    startTransition(async () => {
      const result = await linkStoreOwner(storeId, target)
      // Even a failure can have changed what the table shows.
      router.refresh()
      if (!result.ok) {
        onError(result.error)
        return
      }
      toast.success(
        result.outcome === 'assigned'
          ? `${target} ya es titular de ${storeName}.`
          : `Correo enviado a ${target}. El titular no cambia hasta que cree su contraseña.`,
      )
      onOpenChange(false)
    })
  }

  function cancel() {
    startTransition(async () => {
      const result = await cancelStoreInvitation(storeId)
      router.refresh()
      if (result.ok) toast.success('Invitación cancelada.')
      else toast.error(result.error)
    })
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (email) {
      link(email, setError)
      return
    }
    const parsed = emailSchema.safeParse(value)
    if (parsed.success) setEmail(parsed.data)
    else setError(parsed.error.issues[0]?.message ?? 'Correo inválido.')
  }

  const inputId = `store-owner-${storeId}`
  const errorId = `${inputId}-error`

  return (
    <div className="space-y-1.5">
      <div>
        <span className="block">{ownerName ?? 'Sin nombre'}</span>
        <span className="text-muted-foreground block text-xs">
          {ownerEmail ?? (unavailable ? 'Correo no disponible' : 'Sin correo')}
        </span>
      </div>

      {pendingEmail ? (
        <div className="space-y-1">
          <p className="text-xs">
            {`Invitación enviada a ${pendingEmail} — pendiente`}
          </p>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-pill"
              disabled={pending}
              aria-label={`Reenviar invitación de ${storeName}`}
              onClick={() => link(pendingEmail, toast.error)}
            >
              Reenviar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-pill"
              disabled={pending}
              aria-label={`Cancelar invitación de ${storeName}`}
              onClick={cancel}
            >
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-pill"
            disabled={unavailable}
            aria-label={`Vincular titular de ${storeName}`}
          >
            Vincular titular
          </Button>
        </DialogTrigger>
        <DialogContent>
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {email ? 'Confirma el cambio de titular' : 'Vincular titular'}
              </DialogTitle>
              <DialogDescription>
                {email ? (
                  <>
                    <strong className="text-foreground block break-words">
                      {email} será titular de {storeName}.
                    </strong>{' '}
                    Tendrá el panel, los pedidos y las ventas de la tienda,
                    incluidas las liquidaciones sin pagar. El titular actual (
                    {ownerEmail ?? ownerName ?? 'sin correo'}) pierde el acceso
                    a ella.
                  </>
                ) : (
                  `Escribe el correo de la persona dueña de ${storeName}. Entrará con su propia cuenta y su propia contraseña.`
                )}
              </DialogDescription>
            </DialogHeader>
            {email ? (
              <p className="text-muted-foreground">
                Si ese correo ya tiene cuenta activa, el cambio es inmediato. Si
                no, le enviamos un correo y el titular actual sigue hasta que la
                persona cree su contraseña.
                {pendingEmail && pendingEmail !== email
                  ? ` La invitación pendiente a ${pendingEmail} queda sin efecto.`
                  : null}
              </p>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor={inputId}>Correo del titular</Label>
                <Input
                  id={inputId}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={value}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? errorId : undefined}
                  onChange={(event) => setValue(event.target.value)}
                  className="rounded-control h-11"
                />
              </div>
            )}
            {error ? (
              <p id={errorId} role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              {email ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setEmail(null)
                    setError(null)
                  }}
                >
                  Corregir correo
                </Button>
              ) : null}
              <Button type="submit" disabled={pending} aria-busy={pending}>
                {pending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="size-3.5 animate-spin"
                  />
                ) : null}
                {email ? 'Sí, vincular' : 'Continuar'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
