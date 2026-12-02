import type { Metadata } from 'next'
import Link from 'next/link'
import { CourierLedgerEntryDialog } from '@/components/admin/courier-ledger-entry-dialog'
import { CourierReviewActions } from '@/components/admin/courier-review-actions'
import { InFlightDeliveries } from '@/components/admin/in-flight-deliveries'
import { StatusBadge } from '@/components/orders/order-status-badge'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { requireRole } from '@/lib/auth'
import {
  fetchActiveCouriers,
  fetchInFlightDeliveries,
} from '@/lib/couriers/admin'
import {
  bogotaToday,
  expiringDocuments,
  isCourierActive,
} from '@/lib/couriers/profile'
import { toCourierProfile, type CourierProfile } from '@/lib/couriers/server'
import {
  COURIER_STATUS_LABELS,
  COURIER_STATUS_TONES,
  VEHICLE_LABELS,
  type CourierStatus,
} from '@/lib/couriers/vocabulary'
import { formatCOP } from '@/lib/format'
import { formatDateCO } from '@/lib/format-date'
import { deliveryWait } from '@/lib/orders/stuck'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { throwOnQueryError } from '@/lib/supabase/query-error'

export const metadata: Metadata = { title: 'Domiciliarios' }
export const dynamic = 'force-dynamic'

/** Review order: whoever is waiting first, then the rest. */
const STATUS_ORDER: Record<CourierStatus | 'none', number> = {
  pending: 0,
  none: 1,
  approved: 2,
  suspended: 3,
}

const date = (value: string | null) =>
  value ? formatDateCO(new Date(`${value}T00:00:00`)) : '—'

/**
 * Every courier account and its review. Approving opens the order pool to
 * that courier; the pool closes again by itself when a licence or SOAT
 * expires.
 */
export default async function AdminCouriersPage() {
  await requireRole(['admin'], '/admin/domiciliarios')
  const admin = createAdminClient()
  // Every courier, every profile and every balance, page by page: PostgREST
  // answers at most 1000 rows per request, and a capped read silently left
  // couriers out of the list and balances out of the totals.
  const [couriersRead, profilesRead, balancesRead, inFlight, active] =
    await Promise.all([
      fetchAllRows((from, to) =>
        admin
          .from('profiles')
          .select('id, full_name, phone, created_at')
          .eq('role', 'courier')
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      ),
      fetchAllRows((from, to) =>
        admin
          .from('courier_profiles')
          .select('*')
          .order('user_id')
          .range(from, to),
      ),
      // One aggregate per courier (`courier_cash_balance` in SQL), instead of
      // reading every unsettled ledger row into memory.
      fetchAllRows((from, to) =>
        admin.rpc('admin_courier_balances').order('courier_id').range(from, to),
      ),
      fetchInFlightDeliveries(admin),
      fetchActiveCouriers(admin),
    ])
  throwOnQueryError(couriersRead.error, 'admin couriers')
  throwOnQueryError(profilesRead.error, 'admin courier profiles')
  throwOnQueryError(balancesRead.error, 'admin courier balances')
  const couriers = couriersRead.data
  const profiles = profilesRead.data

  const balanceOf = new Map<string, number>(
    balancesRead.data.map((row) => [row.courier_id, Number(row.balance)]),
  )

  const byUser = new Map<string, CourierProfile>(
    (profiles ?? []).map((row) => [row.user_id, toCourierProfile(row)]),
  )
  const today = bogotaToday()
  const rows = (couriers ?? [])
    .map((courier) => ({ courier, profile: byUser.get(courier.id) ?? null }))
    .sort(
      (a, b) =>
        STATUS_ORDER[a.profile?.status ?? 'none'] -
        STATUS_ORDER[b.profile?.status ?? 'none'],
    )
  const waiting = rows.filter((row) => row.profile?.status === 'pending').length
  const now = new Date()
  const stuck = inFlight.filter(
    (order) => deliveryWait(order, now).stuck,
  ).length
  const names = new Map(
    (couriers ?? []).map((courier) => [
      courier.id,
      courier.full_name?.trim() || 'Sin nombre',
    ]),
  )

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-h1 font-display font-semibold">Domiciliarios</h1>
        <p className="text-muted-foreground text-sm">
          Solo un domiciliario aprobado y con sus documentos al día ve la bolsa
          de pedidos.{' '}
          {waiting > 0
            ? `${waiting} perfil${waiting === 1 ? '' : 'es'} esperando revisión.`
            : 'No hay perfiles esperando revisión.'}{' '}
          <Link
            href="/admin/domiciliarios/liquidaciones"
            className="text-primary-on-tint font-medium underline underline-offset-2"
          >
            Ver liquidaciones de domiciliarios
          </Link>
        </p>
      </header>

      <section aria-labelledby="in-flight-heading" className="space-y-3">
        <div className="space-y-1">
          <h2
            id="in-flight-heading"
            className="font-display text-xl font-semibold"
          >
            Domicilios en curso
          </h2>
          <p className="text-muted-foreground text-sm text-pretty">
            {inFlight.length === 0
              ? 'Ningún domicilio está esperando domiciliario ni en camino.'
              : stuck > 0
                ? `${stuck} ${stuck === 1 ? 'domicilio lleva' : 'domicilios llevan'} demasiado tiempo en su paso. Puedes liberarlo, asignarlo a otro domiciliario o cancelarlo.`
                : 'Todos avanzan a tiempo.'}
          </p>
        </div>
        {inFlight.length > 0 ? (
          <InFlightDeliveries
            deliveries={inFlight}
            couriers={active}
            courierNames={names}
            now={now}
          />
        ) : null}
      </section>

      <section aria-labelledby="profiles-heading" className="space-y-3">
        <h2
          id="profiles-heading"
          className="font-display text-xl font-semibold"
        >
          Perfiles
        </h2>
        {rows.length === 0 ? (
          <EmptyState
            title="Todavía no hay domiciliarios"
            description="Aparecerán aquí cuando alguien se registre como domiciliario."
          />
        ) : (
          <div className="rounded-card bg-card shadow-1 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Domiciliario</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Vehículo</TableHead>
                  <TableHead>Documento</TableHead>
                  <TableHead>Licencia</TableHead>
                  <TableHead>SOAT</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                  <TableHead className="text-right">Revisión</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ courier, profile }) => {
                  const name = names.get(courier.id) ?? 'Sin nombre'
                  const expiring = profile
                    ? expiringDocuments(profile, today)
                    : []
                  const lapsed =
                    profile?.status === 'approved' &&
                    !isCourierActive(profile, today)
                  return (
                    <TableRow key={courier.id}>
                      <TableCell>
                        <Link
                          href={`/admin/domiciliarios/${courier.id}`}
                          className="block font-medium underline-offset-2 hover:underline"
                        >
                          {name}
                        </Link>
                        <span className="text-muted-foreground text-xs">
                          {courier.phone ?? 'Sin teléfono'}
                          {profile?.zone ? ` · ${profile.zone}` : ''}
                        </span>
                      </TableCell>
                      <TableCell>
                        {profile ? (
                          <StatusBadge
                            label={COURIER_STATUS_LABELS[profile.status]}
                            tone={COURIER_STATUS_TONES[profile.status]}
                          />
                        ) : (
                          <StatusBadge label="Sin perfil" tone="neutral" />
                        )}
                        {lapsed ? (
                          <span className="text-destructive mt-1 block text-xs">
                            Documentos vencidos: no ve la bolsa
                          </span>
                        ) : null}
                        {profile?.status_note ? (
                          <span className="text-muted-foreground mt-1 block max-w-48 text-xs whitespace-normal">
                            {profile.status_note}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {profile?.vehicle_type
                          ? VEHICLE_LABELS[profile.vehicle_type]
                          : '—'}
                        {profile?.plate ? (
                          <span className="text-muted-foreground block font-mono text-xs">
                            {profile.plate}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-sm">
                        {profile?.document_number ?? '—'}
                      </TableCell>
                      <TableCell
                        className={
                          expiring.some((doc) => doc.document === 'license')
                            ? 'text-destructive'
                            : undefined
                        }
                      >
                        {date(profile?.license_expires_on ?? null)}
                      </TableCell>
                      <TableCell
                        className={
                          expiring.some((doc) => doc.document === 'soat')
                            ? 'text-destructive'
                            : undefined
                        }
                      >
                        {date(profile?.soat_expires_on ?? null)}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {(() => {
                          const balance = balanceOf.get(courier.id) ?? 0
                          return (
                            <div className="flex flex-col items-end gap-1">
                              <span
                                className={
                                  balance < 0
                                    ? 'text-destructive font-medium tabular-nums'
                                    : 'tabular-nums'
                                }
                              >
                                {balance < 0
                                  ? `Debe ${formatCOP(-balance)}`
                                  : balance > 0
                                    ? `Se le debe ${formatCOP(balance)}`
                                    : formatCOP(0)}
                              </span>
                              {profile ? (
                                <CourierLedgerEntryDialog
                                  courierId={courier.id}
                                  name={name}
                                  owed={Math.max(0, -balance)}
                                />
                              ) : null}
                            </div>
                          )
                        })()}
                      </TableCell>
                      <TableCell className="text-right">
                        <CourierReviewActions
                          userId={courier.id}
                          name={name}
                          status={profile?.status ?? null}
                          hasProfile={profile !== null}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  )
}
