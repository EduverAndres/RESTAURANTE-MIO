import Image from 'next/image'
import Link from 'next/link'
import { StyleSample } from '@/components/home/style-sample'
import { LiveOrderDemo } from '@/components/motion/live-order-demo'
import { Button } from '@/components/ui/button'
import { corporateAccountsEnabled } from '@/lib/env.server'
import { formatCOP } from '@/lib/format'
import { supportWhatsAppUrl } from '@/lib/marketplace/support'
import { listPaymentOptions } from '@/lib/payments'
import { describeHowToPay } from '@/lib/payments/summary'
import { BASE_COMMISSION_PCT, PLAN_LABELS } from '@/lib/plans'
import { cn } from '@/lib/utils'

// The home below the stores. One section per rule of docs/PRODUCTO.md: every
// sentence is something the product does, and samples say they are samples.

const TITLE = 'text-h1 font-display font-semibold'

const EXAMPLE = { dish: 32_000, delivery: 5_000 }

export function PriceSection() {
  const rows = [
    ['Plato de la carta', EXAMPLE.dish],
    ['Domicilio', EXAMPLE.delivery],
    ['Pagas', EXAMPLE.dish + EXAMPLE.delivery],
  ] as const
  return (
    <section
      aria-labelledby="precio-title"
      className="container-page py-section"
    >
      <h2 id="precio-title" className={`${TITLE} max-w-xl`}>
        El precio de la carta es el precio
      </h2>
      <dl className="mt-10 grid gap-x-10 sm:grid-cols-3">
        {rows.map(([label, amount], index) => (
          <div
            key={label}
            className="border-foreground flex items-baseline justify-between gap-4 border-t py-4 sm:block sm:space-y-2"
          >
            <dt>{label}</dt>
            <dd
              className={`text-h1 tracking-tight tabular-nums ${index === 2 ? 'font-bold' : ''}`}
            >
              {formatCOP(amount)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-4 max-w-2xl">
        Valores de ejemplo. Cada negocio define su carta y su domicilio, y la
        propina la eliges tú.{' '}
        {describeHowToPay(listPaymentOptions().map((option) => option.method))}
      </p>
    </section>
  )
}

export function BookingSection() {
  return (
    <section
      aria-labelledby="reservar-title"
      className="surface-ink relative isolate overflow-hidden"
    >
      <Image
        src="https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=2000&q=80"
        alt=""
        fill
        sizes="100vw"
        className="-z-20 object-cover"
      />
      {/* Keeps the copy readable over the photo. */}
      <div
        aria-hidden="true"
        className="from-background via-background/75 absolute inset-0 -z-10 bg-gradient-to-t to-transparent lg:bg-gradient-to-r"
      />
      <div className="container-page flex min-h-[34rem] flex-col items-start justify-end gap-5 py-14">
        <h2 id="reservar-title" className={`${TITLE} max-w-lg`}>
          Tu mesa, lista cuando llegues
        </h2>
        <p className="text-lead max-w-md">
          Eliges personas, día y hora. El restaurante te confirma y no pagas
          nada por adelantado.
        </p>
        <Button asChild size="lg" className="h-12 px-6 text-base">
          <Link href="/reservas">Reservar mesa</Link>
        </Button>
      </div>
    </section>
  )
}

const PROMISES = [
  ['Negocios verificados', 'Revisamos cada negocio antes de publicarlo.'],
  ['Pagos protegidos', 'Los cobros en línea pasan por pasarelas certificadas.'],
  ['Trato directo', 'Hablas con el negocio cuando lo necesitas.'],
] as const

export function DeliverySection() {
  const support = supportWhatsAppUrl('Hola, necesito ayuda con un pedido.')
  const online = listPaymentOptions().some(
    ({ method }) => method === 'wompi' || method === 'mercadopago',
  )
  const promises = PROMISES.filter(
    ([title]) => online || title !== 'Pagos protegidos',
  )
  return (
    <section aria-labelledby="entrega-title" className="bg-secondary">
      <div className="container-page py-section grid items-center gap-12 lg:grid-cols-2">
        <div className="space-y-8">
          <div className="space-y-4">
            <h2 id="entrega-title" className={TITLE}>
              El domiciliario de Cerquita te pide tu código
            </h2>
            <p className="text-lead max-w-md">
              Sin ese código no puede marcar el pedido como entregado. Si lo
              lleva el propio negocio, no hay código.
            </p>
          </div>
          <dl className="space-y-4">
            {promises.map(([title, text]) => (
              <div key={title}>
                <dt className="font-semibold">{title}</dt>
                <dd className="text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
          {support ? (
            <p>
              ¿Algo salió mal?{' '}
              <a
                href={support}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline underline-offset-4"
              >
                Escríbenos por WhatsApp
              </a>
            </p>
          ) : null}
        </div>
        <LiveOrderDemo />
      </div>
    </section>
  )
}

const MERCHANT_FACTS = [
  [
    'Empieza sin mensualidad',
    `Con el plan ${PLAN_LABELS.normal} pagas solo cuando vendes: 0 % en la mesa y ${BASE_COMMISSION_PCT} % en domicilio y para recoger.`,
  ],
  [
    'Pedidos y reservas en un panel',
    `Todo llega en tiempo real. Las reservas vienen en los planes ${PLAN_LABELS.mediano} y ${PLAN_LABELS.vip}.`,
  ],
  [
    'Pedidos de empresas',
    'Equipos con cuenta corporativa: facturas al NIT de la empresa y te liquidamos.',
  ],
  [
    'Más visibilidad, si la quieres',
    'Pagas por día para aparecer primero, siempre marcado como "Patrocinado".',
  ],
] as const

export function MerchantSection() {
  const companies = corporateAccountsEnabled()
  const facts = MERCHANT_FACTS.filter(
    ([title]) => companies || title !== 'Pedidos de empresas',
  )
  return (
    <section
      id="para-negocios"
      aria-labelledby="merchant-title"
      className="container-page py-section scroll-mt-16 space-y-10"
    >
      <StyleSample>
        <h2 id="merchant-title" className={TITLE}>
          Tu carta, con tu carácter
        </h2>
        <p className="text-lead">
          De la esquina al mantel largo, cada negocio tiene su propia página,
          con sus colores y su letra.
        </p>
      </StyleSample>
      <dl
        className={cn(
          'grid gap-x-10 gap-y-6 sm:grid-cols-2',
          companies ? 'lg:grid-cols-4' : 'lg:grid-cols-3',
        )}
      >
        {facts.map(([title, text]) => (
          <div key={title} className="space-y-1">
            <dt className="font-semibold">{title}</dt>
            <dd className="text-muted-foreground text-pretty">{text}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button asChild size="lg" className="h-12 px-6 text-base">
          <Link href="/register?role=merchant">Crear mi tienda</Link>
        </Button>
        <Button
          asChild
          size="lg"
          variant="outline"
          className="h-12 px-6 text-base"
        >
          <Link href="/para-restaurantes">Ver planes y calculadora</Link>
        </Button>
      </div>
    </section>
  )
}

const AUDIENCES = [
  {
    title: 'El almuerzo del equipo, en una sola cuenta',
    text: 'Invitas a tu equipo, defines un tope por persona y por pedido, y pagas un solo estado de cuenta al mes. Cada negocio factura al NIT de tu empresa.',
    href: '/empresas',
    action: 'Cuenta para empresas',
  },
  {
    title: 'Entrega en tu barrio y gana dinero',
    text: 'Ganas el valor del domicilio y el 100 % de la propina. Sin horario ni exclusividad: tú eliges qué entregas tomas.',
    href: '/repartidores',
    action: 'Quiero repartir',
  },
] as const

export function AudienceSection() {
  const companies = corporateAccountsEnabled()
  return (
    <section
      id="para-quien"
      aria-label={
        companies ? 'Para empresas y domiciliarios' : 'Para domiciliarios'
      }
      className="surface-ink scroll-mt-16"
    >
      <div
        className={cn(
          'container-page py-section grid gap-14',
          companies && 'lg:grid-cols-2',
        )}
      >
        {AUDIENCES.filter(({ href }) => companies || href !== '/empresas').map(
          ({ title, text, href, action }) => (
            <div key={href} className="flex flex-col items-start gap-5">
              <h2 className="text-h2 font-display max-w-md font-semibold">
                {title}
              </h2>
              <p className="text-muted-foreground max-w-md">{text}</p>
              <Button asChild size="lg" className="mt-auto h-12 px-6 text-base">
                <Link href={href}>{action}</Link>
              </Button>
            </div>
          ),
        )}
      </div>
    </section>
  )
}
