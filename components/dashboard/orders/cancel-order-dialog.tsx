'use client'

import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

interface CancelOrderDialogContentProps {
  shortCode: string
  /** A new order is rejected; one already accepted is cancelled. */
  rejecting: boolean
  onConfirm: () => void
}

/** The question asked before turning an order down, wherever it is asked. */
export function CancelOrderDialogContent({
  shortCode,
  rejecting,
  onConfirm,
}: CancelOrderDialogContentProps) {
  return (
    <AlertDialogContent className="rounded-card">
      <AlertDialogHeader>
        <AlertDialogTitle className="font-display text-xl">
          {rejecting ? 'Rechazar' : 'Cancelar'} el pedido #{shortCode}
        </AlertDialogTitle>
        <AlertDialogDescription>
          El cliente recibirá la notificación al instante y no podrás
          deshacerlo.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel className="rounded-pill">Volver</AlertDialogCancel>
        <AlertDialogAction
          className="rounded-pill bg-destructive hover:bg-destructive/90 text-white"
          onClick={onConfirm}
        >
          Sí, {rejecting ? 'rechazar' : 'cancelar'}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
