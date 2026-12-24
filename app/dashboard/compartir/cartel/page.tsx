import { ChevronLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { StorePoster } from '@/components/dashboard/share/store-poster'
import { PrintButton } from '@/components/dashboard/tables/print-button'
import { QrReachNotice } from '@/components/dashboard/tables/qr-reach-notice'
import { requireShareKit } from '@/lib/dashboard/share-kit'
import { renderQrSvg } from '@/lib/tables/server'

export const metadata: Metadata = { title: 'Imprimir cartel' }
export const dynamic = 'force-dynamic'

export default async function PrintPosterPage() {
  const { store, theme, logoUrl, url, qrBase, qrUrl } = await requireShareKit(
    '/dashboard/compartir/cartel',
  )
  if (store.status !== 'active') redirect('/dashboard/compartir')

  return (
    <div className="mx-auto max-w-2xl space-y-6 print:max-w-none print:space-y-0">
      <style>{`@media print { @page { margin: 0 } }`}</style>

      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div className="space-y-1">
          <Link
            href="/dashboard/compartir"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
            Compartir
          </Link>
          <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Imprimir cartel
          </h1>
          <p className="text-muted-foreground text-sm text-pretty">
            Sirve en tamaño carta o A4. Si el color no sale, activa «Gráficos de
            fondo» en las opciones de impresión.
          </p>
        </div>
        {qrBase.reachable ? <PrintButton /> : null}
      </header>

      <QrReachNotice base={qrBase} className="print:hidden" />

      <StorePoster
        name={store.name}
        theme={theme}
        logoUrl={logoUrl}
        url={url}
        qrSvg={await renderQrSvg(qrUrl)}
        className="aspect-[17/22] print:aspect-auto print:h-screen print:w-screen print:overflow-hidden"
      />
    </div>
  )
}
