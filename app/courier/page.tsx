import { CourierBoard } from '@/components/courier/courier-board'
import { CourierStatusBanner } from '@/components/courier/courier-status-banner'
import { requireRole } from '@/lib/auth'
import { courierFeeFor } from '@/lib/couriers/ledger'
import { bogotaToday, isCourierActive } from '@/lib/couriers/profile'
import { fetchOwnCourierProfile } from '@/lib/couriers/server'
import {
  splitCourierOrders,
  toCourierOrderSummary,
  type CourierOrderRow,
} from '@/lib/courier/orders'
import { fetchAddressesById } from '@/lib/courier/server'
import { fetchPlatformFees } from '@/lib/platform-fees'
import { createClient } from '@/lib/supabase/server'
import { throwOnQueryError } from '@/lib/supabase/query-error'

export const dynamic = 'force-dynamic'

const ORDER_COLUMNS =
  'id, short_code, status, created_at, delivery_fee, tip, courier_fee, total, payment_method, estimated_at, address_id, stores(name, address, lat, lng)'
const HISTORY_LIMIT = 20

export default async function CourierPage() {
  const { user, role } = await requireRole(['courier', 'admin'], '/courier')
  const supabase = await createClient()
  const profile =
    role === 'courier' ? await fetchOwnCourierProfile(supabase, user.id) : null
  const today = bogotaToday()
  const active = role === 'courier' && isCourierActive(profile, today)

  // RLS already limits the pool to unclaimed, ready deliveries; the filters
  // are repeated so admins (who see everything) get the same list.
  const [
    { data: pool, error: poolError },
    { data: mine, error: mineError },
    { count: completed, error: completedError },
    fees,
  ] = await Promise.all([
    supabase
      .from('orders')
      .select(ORDER_COLUMNS)
      .is('courier_id', null)
      .eq('status', 'ready')
      .eq('type', 'delivery')
      // An online payment still unconfirmed cannot be claimed (the
      // database refuses it), so it is not offered either.
      .or('payment_method.eq.cash,payment_status.eq.paid')
      .order('created_at', { ascending: true }),
    supabase
      .from('orders')
      .select(ORDER_COLUMNS)
      .eq('courier_id', user.id)
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('courier_id', user.id)
      .eq('type', 'delivery')
      .eq('status', 'delivered'),
    fetchPlatformFees(supabase),
  ])
  throwOnQueryError(poolError, 'courier pool')
  throwOnQueryError(mineError, 'courier deliveries')
  throwOnQueryError(completedError, 'courier completed deliveries')

  // What the database will stamp on each one if this courier takes it.
  const poolRows: CourierOrderRow[] = (pool ?? []).map((row) => ({
    ...row,
    courier_fee: courierFeeFor(
      Number(row.delivery_fee),
      completed ?? 0,
      fees?.courierFee ?? 0,
    ),
  }))
  const mineRows: CourierOrderRow[] = mine ?? []
  const addresses = await fetchAddressesById(
    [...poolRows, ...mineRows].map((row) => row.address_id),
  )
  const summarize = (row: CourierOrderRow, pool = false) =>
    toCourierOrderSummary(
      row,
      row.address_id ? (addresses.get(row.address_id) ?? null) : null,
      { pool },
    )

  const available = poolRows.map((row) => summarize(row, true))
  const { active: inProgress, history } = splitCourierOrders(
    mineRows.map((row) => summarize(row)),
  )

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-1">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Mis entregas
        </h1>
        <p className="text-muted-foreground text-sm">
          Toma pedidos listos, avanza tus entregas y comparte tu ubicación en
          vivo con los clientes.
        </p>
      </header>
      {role === 'courier' ? (
        <CourierStatusBanner profile={profile} today={today} />
      ) : null}
      <CourierBoard
        canClaim={active}
        supervising={role !== 'courier'}
        available={available}
        active={inProgress}
        history={history.slice(0, HISTORY_LIMIT)}
      />
    </div>
  )
}
