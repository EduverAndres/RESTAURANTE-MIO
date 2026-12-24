import { DownloadIcon, MessageCircleIcon, PrinterIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { StorePoster } from '@/components/dashboard/share/store-poster'
import { CopyLink } from '@/components/referrals/copy-link'
import { Button } from '@/components/ui/button'
import { requireShareKit } from '@/lib/dashboard/share-kit'
import { shareWhatsAppUrl } from '@/lib/store/share-kit'
import { renderQrSvg } from '@/lib/tables/server'

export const metadata: Metadata = { title: 'Compartir' }
export const dynamic = 'force-dynamic'

export default async function SharePage() {
  const { store, theme, logoUrl, url, qrUrl } = await requireShareKit(
    '/dashboard/compartir',
  )

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="space-y-1">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Comparte tu página
        </h1>
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          Tu enlace, una imagen para tus estados y un cartel para el local, con
          los colores y la letra de {store.name}.
        </p>
      </header>

      {store.status === 'active' ? (
        <ShareKit
          name={store.name}
          url={url}
          imageUrl={`/dashboard/compartir/historia?tienda=${store.slug}`}
          fileName={`historia-${store.slug}.png`}
          poster={
            <StorePoster
              name={store.name}
              theme={theme}
              logoUrl={logoUrl}
              url={url}
              qrSvg={await renderQrSvg(qrUrl)}
              className="aspect-[17/22] w-full"
            />
          }
        />
      ) : (
        <p className="border-border max-w-prose border-t pt-6 text-pretty">
          {store.status === 'suspended'
            ? 'Tu tienda está suspendida y tu página no abre para los clientes. Cuando se reactive, podrás volver a compartirla desde aquí.'
            : 'Tu tienda todavía está en revisión. Cuando la aprobemos, aquí tendrás el enlace, la imagen y el cartel listos para usar.'}
        </p>
      )}
    </div>
  )
}

function ShareKit({
  name,
  url,
  imageUrl,
  fileName,
  poster,
}: {
  name: string
  url: string
  imageUrl: string
  fileName: string
  poster: React.ReactNode
}) {
  return (
    <>
      <section aria-labelledby="enlace-title" className="max-w-xl space-y-3">
        <h2 id="enlace-title" className="font-display text-xl font-semibold">
          Tu enlace
        </h2>
        <CopyLink value={url} label="Enlace de tu página" />
        <Button asChild className="rounded-pill h-11 px-5">
          <a
            href={shareWhatsAppUrl(name, url)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircleIcon aria-hidden="true" />
            Enviar por WhatsApp
          </a>
        </Button>
      </section>

      <div className="border-border grid gap-10 border-t pt-8 sm:grid-cols-[9fr_13fr]">
        <section aria-labelledby="historia-title" className="space-y-4">
          <div className="space-y-1">
            <h2
              id="historia-title"
              className="font-display text-xl font-semibold"
            >
              Imagen para estados
            </h2>
            <p className="text-muted-foreground text-sm text-pretty">
              Para WhatsApp e Instagram. Usa la foto de tu plato destacado o tu
              portada.
            </p>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private
              route: the image optimizer has no session to load it with. */}
          <img
            src={imageUrl}
            alt={`Imagen para estados de ${name}`}
            width={1080}
            height={1920}
            className="bg-muted h-auto w-full max-w-72"
          />
          <Button asChild variant="outline" className="rounded-pill h-11 px-5">
            <a href={imageUrl} download={fileName}>
              <DownloadIcon aria-hidden="true" />
              Descargar imagen
            </a>
          </Button>
        </section>

        <section aria-labelledby="cartel-title" className="space-y-4">
          <div className="space-y-1">
            <h2
              id="cartel-title"
              className="font-display text-xl font-semibold"
            >
              Cartel con QR
            </h2>
            <p className="text-muted-foreground text-sm text-pretty">
              Para el mostrador, la vitrina o las bolsas. El código abre tu
              página.
            </p>
          </div>
          {poster}
          <Button asChild variant="outline" className="rounded-pill h-11 px-5">
            <Link href="/dashboard/compartir/cartel">
              <PrinterIcon aria-hidden="true" />
              Imprimir cartel
            </Link>
          </Button>
        </section>
      </div>
    </>
  )
}
