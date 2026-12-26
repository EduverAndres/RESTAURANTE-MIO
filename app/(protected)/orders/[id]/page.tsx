import {
  ChevronLeftIcon,
  MapPinIcon,
  MessageCircleIcon,
  StoreIcon,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CancelOrderButton } from './cancel-order-button'
import { OrderTimeline } from './order-tracker'
import { RepeatOrderButton } from './repeat-order-button'
import type { ReviewableDish } from './dish-ratings'
import { ReviewForm } from './review-form'
import { DeliveryCodePanel } from '@/components/orders/delivery-code-panel'
import { DeliveryMap } from '@/components/orders/delivery-map'
import { OrderConfirmation } from '@/components/orders/order-confirmation'
import { OrderReceipt } from '@/components/orders/order-receipt'
import {
  OrderStatusBadge,
  PaymentStatusBadge,
} from '@/components/orders/order-status-badge'
import { Button } from '@/components/ui/button'
import { requireUser } from '@/lib/auth'
import {
  fetchCourierPosition,
  fetchProfileName,
  type CourierPosition,
} from '@/lib/courier/server'
import { isUuid } from '@/lib/dashboard/active-store'
import { latLngOf, type LatLng } from '@/lib/geo'
import { logger } from '@/lib/log/logger'
import { ORDER_TYPE_LABELS } from '@/lib/orders/status'
import { buildCustomerInquiry, buildWhatsAppUrl } from '@/lib/orders/whatsapp'
import { reconcileMercadoPagoPayment } from '@/lib/payments/mercadopago/reconcile'
import { reconcileWompiTransaction } from '@/lib/payments/wompi/reconcile'
import { REVIEW_ANCHOR } from '@/lib/push/messages'
import { estimateRoute } from '@/lib/routing'
import { createClient } from '@/lib/supabase/server'
import type { OrderStatus } from '@/types/app'

const TRACKABLE: readonly OrderStatus[] = ['ready', 'picked_up']

type FetchedOrder = NonNullable<Awaited<ReturnType<typeof fetchOrder>>>

interface DeliveryTracking {
  courierId: string | null
  courierName: string | null
  store: LatLng | null
  customer: LatLng | null
  courier: CourierPosition | null
  path: [number, number][]
  /** Handover code, only while the courier is on the way. */
  deliveryCode: string | null
}

/**
 * The customer's own handover code. Read under RLS: the policy on
 * delivery_codes resolves to exactly this customer's orders, and nobody
 * else on the platform has a select policy on the table.
 */
async function fetchDeliveryCode(orderId: string): Promise<string | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('delivery_codes')
    .select('code')
    .eq('order_id', orderId)
    .maybeSingle()
  return data?.code ?? null
}

/**
 * Live-tracking inputs for an active delivery. Routing runs here (server)
 * so the browser never calls the provider; any failure just drops the line.
 */
async function loadDeliveryTracking(
  order: FetchedOrder,
): Promise<DeliveryTracking | null> {
  if (order.type !== 'delivery' || !TRACKABLE.includes(order.status)) {
    return null
  }
  const supabase = await createClient()
  const enRoute = order.status === 'picked_up'
  const [courierName, courier, deliveryCode] = await Promise.all([
    fetchProfileName(order.courier_id),
    fetchCourierPosition(supabase, order.courier_id),
    enRoute ? fetchDeliveryCode(order.id) : Promise.resolve(null),
  ])
  const store = latLngOf(order.stores)
  const customer = latLngOf(order.addresses)
  const origin = enRoute && courier ? courier : store

  let path: [number, number][] = []
  if (order.courier_id && origin && customer) {
    try {
      path = (await estimateRoute(origin, customer)).geometry
    } catch (error) {
      logger.error('orders.tracking.route_failed', { orderId: order.id }, error)
    }
  }
  return {
    courierId: order.courier_id,
    courierName,
    store,
    customer,
    courier,
    path,
    deliveryCode,
  }
}

export const dynamic = 'force-dynamic'

interface OrderPageProps {
  params: Promise<{ id: string }>
  /** `id`: Wompi's transaction; `payment_id`/`collection_id`: Mercado Pago's. */
  searchParams: Promise<{
    id?: string
    payment_id?: string
    collection_id?: string
  }>
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  mock: 'Tarjeta de prueba',
  wompi: 'Wompi',
  mercadopago: 'Mercado Pago',
  corporate: 'Cuenta de empresa',
}

async function fetchOrder(id: string) {
  if (!isUuid(id)) return null
  const supabase = await createClient()
  const { data } = await supabase
    .from('orders')
    .select(
      '*, stores(name, slug, whatsapp_phone, address, lat, lng), addresses(label, line1, line2, lat, lng), order_items(id, product_id, name_snapshot, unit_price, quantity, options, line_total), reviews(id, rating)',
    )
    .eq('id', id)
    .maybeSingle()
  return data
}

export async function generateMetadata({
  params,
}: OrderPageProps): Promise<Metadata> {
  const { id } = await params
  const order = await fetchOrder(id)
  return { title: order ? `Pedido #${order.short_code}` : 'Pedido' }
}

/**
 * One rating slot per dish still on the menu: the same product ordered twice
 * (say, with different options) is rated once, and a line whose product was
 * deleted has nothing left to rate.
 */
function reviewableDishes(
  items: { id: string; product_id: string | null; name_snapshot: string }[],
): ReviewableDish[] {
  const seen = new Set<string>()
  const dishes: ReviewableDish[] = []
  for (const item of items) {
    if (!item.product_id || seen.has(item.product_id)) continue
    seen.add(item.product_id)
    dishes.push({ orderItemId: item.id, name: item.name_snapshot })
  }
  return dishes
}

export default async function OrderPage({
  params,
  searchParams,
}: OrderPageProps) {
  const { id } = await params
  const { profile, user } = await requireUser(`/orders/${id}`)
  let order = await fetchOrder(id)
  if (!order) notFound()

  // Wompi redirects back with `?id=<transaction_id>`; reconcile it here in
  // case the webhook has not arrived yet (e.g. local dev with no public URL).
  const {
    id: transactionId,
    payment_id: mpPaymentId,
    collection_id: mpCollectionId,
  } = await searchParams
  if (
    transactionId &&
    order.payment_method === 'wompi' &&
    order.payment_status === 'pending'
  ) {
    await reconcileWompiTransaction(order.id, transactionId)
    order = (await fetchOrder(id)) ?? order
  }

  // Mercado Pago comes back with `?payment_id=` (older flows send
  // `collection_id`). The webhook used to be the only way the order learned
  // it was paid; when it did not arrive the order stayed pending forever.
  const mercadoPagoPaymentId = mpPaymentId ?? mpCollectionId
  if (
    mercadoPagoPaymentId &&
    order.payment_method === 'mercadopago' &&
    order.payment_status === 'pending'
  ) {
    await reconcileMercadoPagoPayment(order.id, mercadoPagoPaymentId)
    order = (await fetchOrder(id)) ?? order
  }

  const tracking = await loadDeliveryTracking(order)
  const store = order.stores
  const whatsappUrl = buildWhatsAppUrl(
    store?.whatsapp_phone,
    buildCustomerInquiry(order.short_code, store?.name ?? 'restaurante'),
  )
  // reviews.order_id is unique, so the embed may come back as one object.
  const reviewed = Array.isArray(order.reviews)
    ? order.reviews.length > 0
    : order.reviews !== null
  const customerName = profile?.full_name ?? user.email ?? ''

  return (
    <div className="container-page py-8 lg:py-12">
      <Link
        href="/account#pedidos"
        className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4" />
        Mis pedidos
      </Link>

      <OrderConfirmation orderId={order.id} shortCode={order.short_code} />

      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-muted-foreground font-mono text-sm">
            #{order.short_code}
          </p>
          <h1 className="text-h1 font-display font-semibold">
            {store?.name ?? 'Pedido'}
          </h1>
          {/*
            Type and payment stay in one line of text: it is read as one
            sentence, and the e2e journey asserts on exactly that shape.
          */}
          <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            {ORDER_TYPE_LABELS[order.type]} ·{' '}
            {PAYMENT_LABELS[order.payment_method] ?? order.payment_method}
            <PaymentStatusBadge status={order.payment_status} />
          </p>
        </div>
        <OrderStatusBadge status={order.status} className="text-sm" />
      </header>

      <div className="gap-inline grid lg:grid-cols-[1.1fr_1fr]">
        <div className="space-y-6">
          <OrderTimeline
            initial={{
              id: order.id,
              status: order.status,
              type: order.type,
              courier_id: order.courier_id,
              estimated_at: order.estimated_at,
              accepted_at: order.accepted_at,
              preparing_at: order.preparing_at,
              ready_at: order.ready_at,
              picked_up_at: order.picked_up_at,
              delivered_at: order.delivered_at,
              cancelled_at: order.cancelled_at,
              created_at: order.created_at,
              payment_method: order.payment_method,
              payment_status: order.payment_status,
            }}
            courierName={tracking?.courierName ?? null}
          />

          {tracking ? (
            <DeliveryMap
              orderId={order.id}
              status={order.status}
              courierId={tracking.courierId}
              courierName={tracking.courierName}
              store={tracking.store}
              customer={tracking.customer}
              initialCourier={tracking.courier}
              path={tracking.path}
              estimatedAt={order.estimated_at}
            />
          ) : null}

          {tracking?.deliveryCode && order.status === 'picked_up' ? (
            <DeliveryCodePanel
              orderId={order.id}
              code={tracking.deliveryCode}
            />
          ) : null}

          {/*
            Talking to the restaurant is the escape hatch for everything the
            tracker cannot answer, so it is the full-width primary action
            rather than a link in a row of three. It is painted with the
            success token instead of WhatsApp's own green: the brand green
            carries white text at about 2:1, and a button nobody can read is
            not prominent, it is just loud.
          */}
          <div className="space-y-2">
            {whatsappUrl ? (
              <Button
                asChild
                size="lg"
                className="rounded-pill bg-success text-success-foreground hover:bg-success/90 h-14 w-full text-base"
              >
                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                  <MessageCircleIcon aria-hidden="true" />
                  Escribir al restaurante por WhatsApp
                </a>
              </Button>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {store?.slug ? <RepeatOrderButton orderId={order.id} /> : null}
              {order.status === 'pending' ? (
                <CancelOrderButton orderId={order.id} />
              ) : null}
            </div>
          </div>

          {/* The "delivered" push opens this page on this block. */}
          {order.status === 'delivered' || reviewed ? (
            <div
              id={REVIEW_ANCHOR}
              className="scroll-mt-[calc(var(--app-header-h)+1rem)]"
            >
              {reviewed ? (
                <p className="rounded-card bg-muted/60 text-muted-foreground p-4 text-sm">
                  Gracias por valorar este pedido.
                </p>
              ) : (
                <ReviewForm
                  orderId={order.id}
                  storeName={store?.name ?? 'el restaurante'}
                  dishes={reviewableDishes(order.order_items ?? [])}
                />
              )}
            </div>
          ) : null}
        </div>

        <aside className="rounded-card border-border bg-card shadow-1 p-card space-y-4 border lg:sticky lg:top-[calc(var(--app-header-h)+1.5rem)]">
          <h2 className="text-h3 font-display font-semibold">Detalle</h2>
          {order.type === 'delivery' && order.addresses ? (
            <p className="flex items-start gap-2 text-sm">
              <MapPinIcon
                aria-hidden="true"
                className="text-primary mt-0.5 size-4"
              />
              <span>
                <span className="block font-medium">
                  {order.addresses.label ?? 'Dirección'}
                </span>
                <span className="text-muted-foreground block">
                  {order.addresses.line1}
                  {order.addresses.line2 ? `, ${order.addresses.line2}` : ''}
                </span>
              </span>
            </p>
          ) : null}
          {order.type === 'pickup' && store?.address ? (
            <p className="flex items-start gap-2 text-sm">
              <StoreIcon
                aria-hidden="true"
                className="text-primary mt-0.5 size-4"
              />
              <span>
                <span className="block font-medium">Recoger en</span>
                <span className="text-muted-foreground block">
                  {store.address}
                </span>
              </span>
            </p>
          ) : null}

          <OrderReceipt
            items={order.order_items ?? []}
            subtotal={Number(order.subtotal)}
            deliveryFee={Number(order.delivery_fee)}
            tip={Number(order.tip)}
            total={Number(order.total)}
            merchantDiscount={Number(order.merchant_discount ?? 0)}
            platformDiscount={Number(order.platform_discount ?? 0)}
            notes={order.notes}
            footer={
              <p className="text-muted-foreground text-xs">
                Pedido a nombre de {customerName}.
              </p>
            }
          />
        </aside>
      </div>
    </div>
  )
}
