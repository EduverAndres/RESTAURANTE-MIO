import type { Metadata } from 'next'
import { PlatformFeesForm } from '@/components/admin/platform-fees-form'
import { requireRole } from '@/lib/auth'
import { fetchPlatformFees } from '@/lib/platform-fees'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Tarifas' }
export const dynamic = 'force-dynamic'

export default async function AdminFeesPage() {
  await requireRole(['admin'], '/admin/tarifas')
  const fees = await fetchPlatformFees(await createClient())
  // An editable form that starts at 0 would switch the fees off by accident.
  if (!fees) throw new Error('Could not read the platform fees')

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-h1 font-display font-semibold">Tarifas</h1>
        <p className="text-muted-foreground text-sm text-pretty">
          Lo que cobra la plataforma en cada pedido, además de la comisión del
          comercio. En $0 la tarifa está apagada y nadie la ve. Un cambio aplica
          a los pedidos nuevos y a las entregas que se tomen desde ahora; los
          pedidos que ya existen conservan la suya.
        </p>
      </header>
      <PlatformFeesForm initial={fees} />
    </div>
  )
}
