'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

/** Shown from the moment an order exists until its page, or the payment's, opens. */
export function OrderSending({
  href,
  paying,
  earlier,
  onReturn,
}: {
  href: string
  /** `href` is the payment gateway rather than the order. */
  paying: boolean
  /** Unpaid, and maybe not what the cart has now: they decide to go on. */
  earlier?: boolean
  onReturn: () => void
}) {
  // Going back from the gateway restores the page exactly as it was left.
  useEffect(() => {
    window.addEventListener('pageshow', onReturn)
    return () => window.removeEventListener('pageshow', onReturn)
  }, [onReturn])

  return (
    <EmptyState
      illustration="bag"
      title={earlier ? 'Tienes un pedido sin pagar' : 'Enviando tu pedido…'}
      description={
        earlier
          ? 'Es de un intento anterior y puede ser distinto a tu carrito, que sigue guardado.'
          : 'Un momento. Si la página no cambia sola, sigue desde aquí.'
      }
      action={
        // A plain link on purpose: it works when the in-app navigation stalls.
        <Button asChild variant="outline" className="rounded-pill">
          <a href={href}>{paying ? 'Ir al pago' : 'Ver mi pedido'}</a>
        </Button>
      }
    />
  )
}
