'use client'

import {
  BikeIcon,
  CalendarClockIcon,
  ClockIcon,
  HourglassIcon,
  MapPinIcon,
  PhoneIcon,
  StickyNoteIcon,
  UserRoundIcon,
} from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import {
  CorporateBadge,
  CorporateBillingDialog,
} from '@/components/dashboard/orders/corporate-billing-dialog'
import { OrderActions } from '@/components/dashboard/orders/order-actions'
import { OrderCardMenu } from '@/components/dashboard/orders/order-card-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import {
  KANBAN_SHORTCUTS,
  isTypingTarget,
  shortcutAction,
} from '@/lib/a11y/kanban-shortcuts'
import { formatCOP } from '@/lib/format'
import {
  ELAPSED_TONE_LABELS,
  orderElapsedTone,
  type ElapsedTone,
} from '@/lib/orders/elapsed-tone'
import {
  deliveryStageOf,
  elapsedLabel,
  isCorporateOrder,
  type BoardOrder,
  type DeliveryStageInfo,
} from '@/lib/orders/kanban'
import {
  boardClockStart,
  scheduledLabel,
  scheduledTime,
} from '@/lib/orders/schedule'
import {
  ORDER_TYPE_LABELS,
  nextMerchantActions,
  type MerchantAction,
} from '@/lib/orders/status'
import { paymentSettled } from '@/lib/orders/transitions'
import { normalizePhone } from '@/lib/orders/whatsapp'
import { cn } from '@/lib/utils'
import type { OrderStatus } from '@/types/app'

/** The delivery line under the items; tinted, never colour alone. */
const STAGE_TONES: Record<DeliveryStageInfo['tone'], string> = {
  warning: 'bg-accent/15 text-foreground',
  info: 'bg-primary/10 text-primary-on-tint',
  success: 'bg-success/12 text-success-on-tint',
}

interface OrderCardProps {
  order: BoardOrder
  now: Date
  pending: boolean
  onTransition: (orderId: string, to: OrderStatus) => void
}

/**
 * Time as colour.
 *
 * Nobody in a kitchen reads "hace 12 min" on twenty cards; everybody sees
 * that one card is red. The minutes stay for the person who then looks. The
 * tone is never the only cue: an amber or red card also carries the words
 * "Va justo" / "Con retraso", so the board still works in greyscale, under a
 * high-contrast preference, and for the one cook in twelve who is colour
 * blind.
 */
const CARD_TONES: Record<ElapsedTone, string> = {
  // shadow-1 already draws a hairline; a visible border on top doubled it.
  fresh: 'border-transparent',
  warn: 'border-accent/60 bg-accent/6',
  late: 'border-destructive/60 bg-destructive/6',
}

const DOT_TONES: Record<ElapsedTone, string> = {
  fresh: 'bg-success',
  warn: 'bg-accent',
  late: 'bg-destructive',
}

const CLOCK_TONES: Record<ElapsedTone, string> = {
  fresh: 'text-muted-foreground',
  warn: 'text-foreground font-medium',
  late: 'text-destructive-on-tint font-semibold',
}

/** `A L`, or just the keys this order can actually use right now. */
function keyShortcuts(actions: readonly MerchantAction[]): string | undefined {
  const keys = Object.entries(KANBAN_SHORTCUTS)
    .filter(([, to]) => actions.some((action) => action.to === to))
    .map(([key]) => key.toUpperCase())
  return keys.length > 0 ? keys.join(' ') : undefined
}

export function OrderCard({
  order,
  now,
  pending,
  onTransition,
}: OrderCardProps) {
  const [confirming, setConfirming] = useState<MerchantAction | null>(null)
  const actions = nextMerchantActions(order.status, order.type, {
    courierAssigned: order.courier_id !== null,
    paymentSettled: paymentSettled(order),
  })
  const delivery = deliveryStageOf(order)
  const scheduled = scheduledTime(order)
  const tone = orderElapsedTone(order.status, boardClockStart(order), now)
  // A claim arrives by realtime before the server drops the contact.
  const contact = order.courier_id === null ? order.contact : null
  const tel = normalizePhone(contact?.phone)

  /** Destructive moves always ask first, whatever triggered them. */
  function run(action: MerchantAction) {
    if (action.tone === 'destructive') setConfirming(action)
    else onTransition(order.id, action.to)
  }

  /**
   * Shortcuts are bound to the card, never to `document`: a merchant typing
   * "arepa" into the menu search two panels away must not accept an order.
   * `isTypingTarget` is the second guard, for text controls nested inside a
   * card, and a modifier key means the keystroke belongs to the browser.
   */
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      pending ||
      event.repeat ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isTypingTarget(event.target)
    ) {
      return
    }
    const action = shortcutAction(event.key, actions)
    if (!action) return
    event.preventDefault()
    run(action)
  }

  return (
    <article
      // Focusable so every card is one Tab stop: reach the card, then use the
      // actions menu or a shortcut, instead of tabbing through every button
      // of every card to get to the one you want.
      tabIndex={0}
      aria-label={`Pedido #${order.short_code}`}
      aria-keyshortcuts={keyShortcuts(actions)}
      aria-busy={pending || undefined}
      onKeyDown={onKeyDown}
      className={cn(
        'rounded-card bg-card shadow-1 min-w-0 space-y-3 overflow-hidden border p-4 transition-colors',
        CARD_TONES[tone],
      )}
    >
      {/* Wraps instead of overlapping when the column is narrow: the
          clock and the menu drop under the order code. */}
      <header className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-1.5 font-mono text-sm font-semibold">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-full', DOT_TONES[tone])}
            />
            #{order.short_code}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant="outline" className="rounded-pill text-xs">
              {ORDER_TYPE_LABELS[order.type]}
              {order.type === 'table' && order.table_number
                ? ` ${order.table_number}`
                : ''}
            </Badge>
            {tone === 'fresh' ? null : (
              <Badge
                variant="outline"
                className={cn(
                  'rounded-pill border-transparent text-xs font-semibold',
                  tone === 'late'
                    ? 'bg-destructive/12 text-destructive-on-tint'
                    : 'bg-accent/20 text-foreground',
                )}
              >
                {ELAPSED_TONE_LABELS[tone]}
              </Badge>
            )}
            {isCorporateOrder(order) ? <CorporateBadge /> : null}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {/* Relative to the clock: the server's "ahora" can be the browser's
              "hace 1 min" by the time it hydrates. The board's own tick
              corrects it, so the first paint may differ by a minute. */}
          <p
            suppressHydrationWarning
            className={cn(
              'flex items-center gap-1 text-xs whitespace-nowrap',
              CLOCK_TONES[tone],
            )}
          >
            <ClockIcon aria-hidden="true" className="size-3.5" />
            {elapsedLabel(order.created_at, now)}
          </p>
          <OrderCardMenu
            shortCode={order.short_code}
            actions={actions}
            pending={pending}
            onSelect={run}
          />
        </div>
      </header>

      {scheduled ? (
        <p className="bg-primary/10 text-primary-on-tint flex items-start gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-lg leading-tight font-semibold">
          <CalendarClockIcon
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0"
          />
          <span className="min-w-0">{scheduledLabel(scheduled, now)}</span>
        </p>
      ) : null}

      <div className="space-y-1.5 text-sm break-words">
        <p className="text-muted-foreground flex items-start gap-1.5 text-xs">
          <UserRoundIcon
            aria-hidden="true"
            className="mt-px size-3.5 shrink-0"
          />
          <span className="min-w-0">{order.customer_name ?? 'Cliente'}</span>
        </p>
        {contact ? (
          <div className="space-y-1">
            <p className="flex items-start gap-1.5">
              <MapPinIcon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
              />
              <span className="min-w-0">
                {contact.address ?? 'Dirección no disponible'}
              </span>
            </p>
            {tel ? (
              <a
                href={`tel:+${tel}`}
                className="text-primary-on-tint inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-2"
              >
                <PhoneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                Llamar al {contact.phone}
              </a>
            ) : (
              <p className="text-muted-foreground text-xs">
                Teléfono no disponible
              </p>
            )}
          </div>
        ) : order.type === 'delivery' &&
          order.courier_id === null &&
          order.status !== 'pending' ? (
          <p className="text-muted-foreground text-xs">
            Aún no tenemos los datos de entrega. Si no aparecen, recarga la
            página.
          </p>
        ) : null}
        <ul className="space-y-1.5">
          {order.items.map((item, index) => (
            <li key={index}>
              <p className="font-medium">
                {item.quantity}× {item.name}
              </p>
              {item.options.length > 0 ? (
                <ul className="text-muted-foreground pl-4">
                  {item.options.map((option, choice) => (
                    <li key={choice}>{option}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
        {delivery ? (
          <p
            className={cn(
              'flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium',
              STAGE_TONES[delivery.tone],
            )}
          >
            {delivery.stage === 'awaiting_payment' ? (
              <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <BikeIcon aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span className="min-w-0">{delivery.label}</span>
          </p>
        ) : null}
        {order.notes ? (
          <p className="flex items-start gap-1.5">
            <StickyNoteIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            <span className="min-w-0">{order.notes}</span>
          </p>
        ) : null}
        <p
          className="truncate font-semibold tabular-nums"
          title={formatCOP(order.total)}
        >
          {formatCOP(order.total)}
        </p>
        {isCorporateOrder(order) ? (
          <CorporateBillingDialog
            orderId={order.id}
            shortCode={order.short_code}
            size="xs"
          />
        ) : null}
      </div>

      <OrderActions actions={actions} pending={pending} onAction={run} />

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
      >
        <AlertDialogContent className="rounded-card">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-xl">
              {order.status === 'pending' ? 'Rechazar' : 'Cancelar'} el pedido #
              {order.short_code}
            </AlertDialogTitle>
            <AlertDialogDescription>
              El cliente recibirá la notificación al instante y no podrás
              deshacerlo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-pill">
              Volver
            </AlertDialogCancel>
            <AlertDialogAction
              className="rounded-pill bg-destructive hover:bg-destructive/90 text-white"
              onClick={() => {
                if (confirming) onTransition(order.id, confirming.to)
                setConfirming(null)
              }}
            >
              Sí, {order.status === 'pending' ? 'rechazar' : 'cancelar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  )
}
