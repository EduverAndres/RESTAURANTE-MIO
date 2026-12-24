import {
  BanknoteIcon,
  ReceiptTextIcon,
  StarIcon,
  TrendingUpIcon,
  XCircleIcon,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { BarChart } from '@/components/dashboard/metrics/bar-chart'
import { KpiTile } from '@/components/dashboard/metrics/kpi-tile'
import {
  PERIOD_PARAM,
  PeriodSelector,
} from '@/components/dashboard/metrics/period-selector'
import { requireActiveStoreRow } from '@/lib/dashboard/store-context'
import { formatCOP } from '@/lib/format'
import { planHas, planOfStore } from '@/lib/plans'
import {
  buildSeries,
  computeKpis,
  parsePeriod,
  periodBounds,
  topProducts,
  type MetricsItem,
  type MetricsOrder,
  type PeriodBounds,
} from '@/lib/metrics/aggregate'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { createClient } from '@/lib/supabase/server'
import { throwOnQueryError } from '@/lib/supabase/query-error'

export const metadata: Metadata = { title: 'Métricas' }
export const dynamic = 'force-dynamic'

interface MetricsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

async function fetchPeriodData(
  storeId: string,
  bounds: PeriodBounds,
): Promise<{ orders: MetricsOrder[]; items: MetricsItem[] }> {
  const supabase = await createClient()
  const since = bounds.start.toISOString()
  const [ordersResult, itemsResult] = await Promise.all([
    // Every row of the period: one request stops at 1000 rows.
    fetchAllRows((from, to) =>
      supabase
        .from('orders')
        .select('id, status, total, service_fee, created_at')
        .eq('store_id', storeId)
        .gte('created_at', since)
        .order('created_at')
        .order('id')
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from('order_items')
        .select(
          'order_id, product_id, name_snapshot, quantity, orders!inner(store_id, created_at)',
        )
        .eq('orders.store_id', storeId)
        .gte('orders.created_at', since)
        .order('id')
        .range(from, to),
    ),
  ])
  throwOnQueryError(ordersResult.error, 'merchant metrics orders')
  throwOnQueryError(itemsResult.error, 'merchant metrics items')

  return {
    orders: (ordersResult.data ?? []).map((order) => ({
      id: order.id,
      status: order.status,
      // What the customer paid, minus the platform's service fee.
      total: Number(order.total) - Number(order.service_fee),
      created_at: order.created_at,
    })),
    items: (itemsResult.data ?? []).map((item) => ({
      order_id: item.order_id,
      product_id: item.product_id,
      name_snapshot: item.name_snapshot,
      quantity: item.quantity,
    })),
  }
}

export default async function MetricsPage({ searchParams }: MetricsPageProps) {
  const { store } = await requireActiveStoreRow('/dashboard/metrics')
  // Normal sees today's numbers; the periods, the chart and the best sellers
  // are the "estadísticas completas" of Mediano and VIP.
  const full = planHas(planOfStore(store), 'full-metrics')
  const params = await searchParams
  const raw = params[PERIOD_PARAM]
  const period = full ? parsePeriod(Array.isArray(raw) ? raw[0] : raw) : 'hoy'
  const bounds = periodBounds(period, new Date())
  const { orders, items } = await fetchPeriodData(store.id, bounds)

  const kpis = computeKpis(orders)
  const series = buildSeries(orders, bounds)
  const top = topProducts(items, orders)
  const rating = Number(store.rating_avg ?? 0)
  const ratingCount = store.rating_count ?? 0

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-h1 font-display font-semibold">Métricas</h1>
          <p className="text-muted-foreground text-sm">
            Cómo va {store.name}. Los ingresos cuentan solo pedidos entregados.
          </p>
        </div>
        {full ? <PeriodSelector current={period} /> : null}
      </header>

      {/*
        The two tiles with a real per-bucket series get a sparkline. The other
        three are single numbers for the whole period — drawing a line through
        one point would be decoration pretending to be data.
      */}
      <dl className="gap-card grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
        <KpiTile
          label="Pedidos"
          value={String(kpis.orders)}
          icon={ReceiptTextIcon}
          trend={series.map((point) => point.orders)}
        />
        <KpiTile
          label="Ingresos"
          value={formatCOP(kpis.revenue)}
          icon={BanknoteIcon}
          trend={series.map((point) => point.revenue)}
        />
        <KpiTile
          label="Ticket promedio"
          value={formatCOP(kpis.averageTicket)}
          icon={TrendingUpIcon}
        />
        <KpiTile
          label="Cancelados"
          value={`${kpis.cancelledPct.toLocaleString('es-CO')} %`}
          icon={XCircleIcon}
        />
        <KpiTile
          label="Valoración"
          value={ratingCount > 0 ? rating.toFixed(1) : '—'}
          icon={StarIcon}
          hint={
            ratingCount > 0
              ? `${ratingCount} reseña${ratingCount === 1 ? '' : 's'}`
              : 'Sin reseñas todavía'
          }
        />
      </dl>

      {!full ? (
        <section className="rounded-card border-border bg-card shadow-1 p-card space-y-2 border">
          <h2 className="font-display text-xl font-semibold">
            Estadísticas completas
          </h2>
          <p className="text-muted-foreground text-sm text-pretty">
            Con el plan Mediano ves la semana y el mes, los pedidos por hora y
            por día y tus productos más vendidos. Hoy ves los números del día.{' '}
            <Link
              href="/dashboard/payouts"
              className="text-primary-on-tint font-medium underline underline-offset-4"
            >
              Ver tu plan
            </Link>
          </p>
        </section>
      ) : (
        <div className="gap-inline grid lg:grid-cols-[1fr_320px] lg:items-start">
          <BarChart
            title={period === 'hoy' ? 'Pedidos por hora' : 'Pedidos por día'}
            points={series}
          />
          <section
            aria-labelledby="top-products-title"
            className="rounded-card border-border bg-card shadow-1 p-card border"
          >
            <h2
              id="top-products-title"
              className="font-display mb-3 text-xl font-semibold"
            >
              Más vendidos
            </h2>
            {top.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Aún no hay ventas en este periodo.
              </p>
            ) : (
              <ol className="space-y-2">
                {top.map((product, index) => (
                  <li
                    key={product.key}
                    className="flex items-center gap-3 text-sm"
                  >
                    <span className="bg-primary/10 text-primary-on-tint flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {product.name}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {product.quantity} und.
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
