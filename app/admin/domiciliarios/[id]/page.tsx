import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { CourierLedgerEntryDialog } from '@/components/admin/courier-ledger-entry-dialog'
import { CourierReviewActions } from '@/components/admin/courier-review-actions'
import { InFlightDeliveries } from '@/components/admin/in-flight-deliveries'
import { StatusBadge } from '@/components/orders/order-status-badge'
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
  COURIER_DOCUMENT_LABELS,
  missingDocuments,
  requiredDocuments,
} from '@/lib/couriers/documents'
import {
  MISSING_FIELD_LABELS,
  bogotaToday,
  expiringDocuments,
  isCourierActive,
  missingForApproval,
} from '@/lib/couriers/profile'
import { documentLinks, toCourierProfile } from '@/lib/couriers/server'
import {
  COURIER_STATUS_LABELS,
  COURIER_STATUS_TONES,
  VEHICLE_LABELS,
} from '@/lib/couriers/vocabulary'
import { formatCOP } from '@/lib/format'
import { formatDateCO, formatTimeCO } from '@/lib/format-date'
import { payoutDisplayStatus } from '@/lib/payouts/carry'
import { PAYOUT_STATUS_LABELS, PAYOUT_STATUS_TONES } from '@/lib/payouts/labels'
import { createAdminClient } from '@/lib/supabase/admin'
import { throwOnQueryError } from '@/lib/supabase/query-error'

export const metadata: Metadata = { title: 'Domiciliario' }
export const dynamic = 'force-dynamic'

const day = (value: string | null) =>
  value ? formatDateCO(new Date(`${value}T00:00:00`)) : '—'
const moment = (value: string) =>
  `${formatDateCO(value)}, ${formatTimeCO(value)}`

const LEDGER_LABELS: Record<string, string> = {
  delivery: 'Entrega',
  deposit: 'Consignación',
  adjustment: 'Ajuste',
}

function Fact({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  )
}

/**
 * One courier, everything an admin needs to decide about them: the profile
 * and its documents, what they owe or are owed, what they carry right now
 * (with the tools to step in), and their recent history.
 */
export default async function AdminCourierPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  await requireRole(['admin'], `/admin/domiciliarios/${id}`)
  if (!z.uuid().safeParse(id).success) notFound()

  const admin = createAdminClient()
  const [
    { data: account, error: accountError },
    { data: row, error: profileError },
    { data: balance, error: balanceError },
    { data: deliveries, error: deliveriesError },
    { data: ledger, error: ledgerError },
    { data: payouts, error: payoutsError },
    inFlight,
    active,
  ] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, phone, role, created_at')
      .eq('id', id)
      .maybeSingle(),
    admin.from('courier_profiles').select('*').eq('user_id', id).maybeSingle(),
    admin.rpc('admin_courier_balances').eq('courier_id', id).maybeSingle(),
    admin
      .from('orders')
      .select(
        'id, short_code, delivered_at, delivery_fee, tip, courier_fee, total, payment_method, stores(name)',
      )
      .eq('courier_id', id)
      .eq('status', 'delivered')
      .order('delivered_at', { ascending: false })
      .limit(20),
    admin
      .from('courier_ledger')
      .select(
        'id, kind, amount, earnings, cash_collected, note, occurred_at, settled_in_payout_id, orders(short_code)',
      )
      .eq('courier_id', id)
      .order('occurred_at', { ascending: false })
      .limit(30),
    admin
      .from('courier_payouts')
      .select(
        'id, period_start, period_end, deliveries, net, status, paid_at, carried_into_payout_id',
      )
      .eq('courier_id', id)
      .order('period_start', { ascending: false })
      .limit(12),
    fetchInFlightDeliveries(admin, id),
    fetchActiveCouriers(admin),
  ])
  throwOnQueryError(accountError, 'admin courier account')
  throwOnQueryError(profileError, 'admin courier profile')
  throwOnQueryError(balanceError, 'admin courier balance')
  throwOnQueryError(deliveriesError, 'admin courier deliveries')
  throwOnQueryError(ledgerError, 'admin courier ledger')
  throwOnQueryError(payoutsError, 'admin courier payouts')
  if (!account || account.role !== 'courier') notFound()

  const profile = row ? toCourierProfile(row) : null
  const name = account.full_name?.trim() || 'Sin nombre'
  const cash = Number(balance?.balance ?? 0)
  const today = bogotaToday()
  const now = new Date()
  const expiring = profile ? expiringDocuments(profile, today) : []
  const lapsed =
    profile?.status === 'approved' && !isCourierActive(profile, today)
  const missingFields = profile ? missingForApproval(profile) : []
  const required = requiredDocuments(profile?.vehicle_type ?? null)
  const missingDocs = profile ? missingDocuments(profile) : required
  const links = profile ? await documentLinks(admin.storage, profile) : {}

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <Link
        href="/admin/domiciliarios"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        Domiciliarios
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="text-h1 font-display font-semibold">{name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {profile ? (
              <StatusBadge
                label={COURIER_STATUS_LABELS[profile.status]}
                tone={COURIER_STATUS_TONES[profile.status]}
              />
            ) : (
              <StatusBadge label="Sin perfil" tone="neutral" />
            )}
            <span className="text-muted-foreground">
              {account.phone ?? 'Sin teléfono'} · Cuenta creada el{' '}
              {formatDateCO(account.created_at)}
            </span>
          </div>
        </div>
        <CourierReviewActions
          userId={id}
          name={name}
          status={profile?.status ?? null}
          hasProfile={profile !== null}
        />
      </header>

      {lapsed || expiring.length > 0 || missingDocs.length > 0 ? (
        <ul
          aria-label="Alertas"
          className="rounded-card border-destructive/30 bg-destructive/5 space-y-1 border p-4 text-sm"
        >
          {lapsed ? (
            <li className="text-destructive font-medium">
              Documentos vencidos: no ve la bolsa de pedidos.
            </li>
          ) : null}
          {expiring.map((doc) => (
            <li key={doc.document}>
              {doc.document === 'license' ? 'Licencia' : 'SOAT'}{' '}
              {doc.expired ? 'vencido el' : 'vence el'} {day(doc.expiresOn)}.
            </li>
          ))}
          {missingDocs.length > 0 ? (
            <li>
              Falta subir:{' '}
              {missingDocs
                .map((kind) => COURIER_DOCUMENT_LABELS[kind].toLowerCase())
                .join(', ')}
              .
            </li>
          ) : null}
        </ul>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="profile-heading"
          className="rounded-card bg-card shadow-1 space-y-4 p-5 lg:col-span-2"
        >
          <h2
            id="profile-heading"
            className="font-display text-xl font-semibold"
          >
            Perfil
          </h2>
          {profile ? (
            <>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Fact label="Vehículo">
                  {profile.vehicle_type
                    ? VEHICLE_LABELS[profile.vehicle_type]
                    : '—'}
                </Fact>
                <Fact label="Placa">
                  <span className="font-mono">{profile.plate ?? '—'}</span>
                </Fact>
                <Fact label="Documento">
                  <span className="font-mono">
                    {profile.document_number ?? '—'}
                  </span>
                </Fact>
                <Fact label="Ciudad">{profile.city ?? '—'}</Fact>
                <Fact label="Zona">{profile.zone ?? '—'}</Fact>
                <Fact label="Licencia vence">
                  {day(profile.license_expires_on)}
                </Fact>
                <Fact label="SOAT vence">{day(profile.soat_expires_on)}</Fact>
                <Fact label="Enviado a revisión">
                  {profile.submitted_at ? moment(profile.submitted_at) : '—'}
                </Fact>
                <Fact label="Aprobado">
                  {profile.approved_at ? moment(profile.approved_at) : '—'}
                </Fact>
              </dl>
              {profile.status_note ? (
                <p className="text-muted-foreground text-sm">
                  Nota de revisión: {profile.status_note}
                </p>
              ) : null}
              {missingFields.length > 0 ? (
                <p className="text-sm">
                  Para aprobarlo falta{' '}
                  {missingFields
                    .map((field) => MISSING_FIELD_LABELS[field])
                    .join(', ')}
                  .
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              Todavía no llenó su perfil de domiciliario.
            </p>
          )}

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Documentos</h3>
            <ul className="divide-border divide-y text-sm">
              {required.map((kind) => (
                <li
                  key={kind}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <span>{COURIER_DOCUMENT_LABELS[kind]}</span>
                  {links[kind] ? (
                    <a
                      href={links[kind]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary-on-tint inline-flex items-center gap-1 font-medium underline underline-offset-2"
                    >
                      Ver
                      <ExternalLinkIcon
                        aria-hidden="true"
                        className="size-3.5"
                      />
                      <span className="sr-only">
                        {' '}
                        {COURIER_DOCUMENT_LABELS[kind].toLowerCase()} (se abre
                        en otra pestaña)
                      </span>
                    </a>
                  ) : (
                    <span className="text-muted-foreground">Falta</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          aria-labelledby="balance-heading"
          className="rounded-card bg-card shadow-1 space-y-3 p-5"
        >
          <h2
            id="balance-heading"
            className="font-display text-xl font-semibold"
          >
            Saldo
          </h2>
          <p
            className={
              cash < 0
                ? 'text-destructive text-2xl font-semibold tabular-nums'
                : 'text-2xl font-semibold tabular-nums'
            }
          >
            {cash < 0
              ? `Debe ${formatCOP(-cash)}`
              : cash > 0
                ? `Se le debe ${formatCOP(cash)}`
                : formatCOP(0)}
          </p>
          <p className="text-muted-foreground text-sm text-pretty">
            Ganancias de entregas, menos el efectivo que cobró, más
            consignaciones y ajustes que aún no entran en una liquidación.
          </p>
          {profile ? (
            <CourierLedgerEntryDialog
              courierId={id}
              name={name}
              owed={Math.max(0, -cash)}
            />
          ) : null}
        </section>
      </div>

      <section aria-labelledby="active-heading" className="space-y-3">
        <h2 id="active-heading" className="font-display text-xl font-semibold">
          Pedidos que lleva ahora
        </h2>
        {inFlight.length > 0 ? (
          <InFlightDeliveries
            deliveries={inFlight}
            couriers={active}
            now={now}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            No tiene pedidos en curso.
          </p>
        )}
      </section>

      <section aria-labelledby="deliveries-heading" className="space-y-3">
        <h2
          id="deliveries-heading"
          className="font-display text-xl font-semibold"
        >
          Entregas recientes
        </h2>
        {deliveries && deliveries.length > 0 ? (
          <div className="rounded-card bg-card shadow-1 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Entregado</TableHead>
                  <TableHead className="text-right">
                    Domicilio + propina
                  </TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>
                      <span className="block font-mono font-medium">
                        #{order.short_code}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {order.stores?.name ?? 'Restaurante'}
                      </span>
                    </TableCell>
                    <TableCell>
                      {order.delivered_at ? moment(order.delivered_at) : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCOP(
                        Number(order.delivery_fee) + Number(order.tip),
                      )}
                      {Number(order.courier_fee) > 0 ? (
                        <span className="text-muted-foreground block text-xs">
                          Tarifa: −{formatCOP(Number(order.courier_fee))}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCOP(Number(order.total))}
                      {order.payment_method === 'cash' ? (
                        <span className="text-muted-foreground block text-xs">
                          En efectivo
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Todavía no ha entregado pedidos.
          </p>
        )}
      </section>

      <section aria-labelledby="ledger-heading" className="space-y-3">
        <h2 id="ledger-heading" className="font-display text-xl font-semibold">
          Movimientos
        </h2>
        {ledger && ledger.length > 0 ? (
          <div className="rounded-card bg-card shadow-1 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Movimiento</TableHead>
                  <TableHead className="text-right">Ganado</TableHead>
                  <TableHead className="text-right">Efectivo cobrado</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Liquidado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap">
                      {moment(entry.occurred_at)}
                    </TableCell>
                    <TableCell>
                      {LEDGER_LABELS[entry.kind] ?? entry.kind}
                      {entry.orders?.short_code ? (
                        <span className="text-muted-foreground font-mono">
                          {' '}
                          #{entry.orders.short_code}
                        </span>
                      ) : null}
                      {entry.note ? (
                        <span className="text-muted-foreground block max-w-64 text-xs whitespace-normal">
                          {entry.note}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(entry.earnings)
                        ? formatCOP(Number(entry.earnings))
                        : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(entry.cash_collected)
                        ? formatCOP(Number(entry.cash_collected))
                        : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(entry.amount)
                        ? formatCOP(Number(entry.amount))
                        : '—'}
                    </TableCell>
                    <TableCell>
                      {entry.settled_in_payout_id ? 'Sí' : 'Pendiente'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Sin movimientos.</p>
        )}
      </section>

      <section aria-labelledby="payouts-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="payouts-heading"
            className="font-display text-xl font-semibold"
          >
            Liquidaciones
          </h2>
          <Link
            href="/admin/domiciliarios/liquidaciones"
            className="text-primary-on-tint text-sm font-medium underline underline-offset-2"
          >
            Ver todas
          </Link>
        </div>
        {payouts && payouts.length > 0 ? (
          <div className="rounded-card bg-card shadow-1 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Periodo</TableHead>
                  <TableHead className="text-right">Entregas</TableHead>
                  <TableHead className="text-right">Neto</TableHead>
                  <TableHead>Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payouts.map((payout) => {
                  const status = payoutDisplayStatus(payout)
                  const net = Number(payout.net)
                  return (
                    <TableRow key={payout.id}>
                      <TableCell className="whitespace-nowrap">
                        {day(payout.period_start)} – {day(payout.period_end)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {payout.deliveries}
                      </TableCell>
                      <TableCell
                        className={
                          net < 0
                            ? 'text-destructive text-right tabular-nums'
                            : 'text-right tabular-nums'
                        }
                      >
                        {formatCOP(net)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          label={PAYOUT_STATUS_LABELS[status]}
                          tone={PAYOUT_STATUS_TONES[status]}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Todavía no tiene liquidaciones.
          </p>
        )}
      </section>
    </div>
  )
}
