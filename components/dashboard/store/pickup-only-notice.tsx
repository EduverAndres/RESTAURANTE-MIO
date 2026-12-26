import { InfoIcon } from 'lucide-react'
import Link from 'next/link'
import { offersDelivery } from '@/lib/geo'

/** Tells the merchant why no delivery order arrives, and where to fix it. */
export function PickupOnlyNotice({
  store,
}: {
  store: Parameters<typeof offersDelivery>[0]
}) {
  if (offersDelivery(store)) return null

  return (
    <div
      role="note"
      className="rounded-card border-accent/40 bg-accent/10 text-foreground flex gap-3 border p-4 text-sm"
    >
      <InfoIcon
        aria-hidden="true"
        className="text-accent-strong mt-0.5 size-5 shrink-0"
      />
      <div className="space-y-1">
        <p className="font-medium">
          Tu tienda solo recibe pedidos para recoger
        </p>
        <p className="text-muted-foreground">
          Falta ubicar el local en el mapa, y sin ese punto no ofrecemos
          domicilio a tus clientes. Los pedidos desde la mesa siguen igual.
          Ubícalo en{' '}
          <Link
            href="/dashboard/store#store-address"
            className="text-foreground font-medium underline underline-offset-4"
          >
            Tienda, «Ubicación y entregas»
          </Link>{' '}
          y guarda los cambios.
        </p>
      </div>
    </div>
  )
}
