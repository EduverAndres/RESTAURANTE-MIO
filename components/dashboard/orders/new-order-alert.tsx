'use client'

import {
  CalendarClockIcon,
  LoaderCircleIcon,
  StickyNoteIcon,
  Volume2Icon,
  WifiOffIcon,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { toast } from 'sonner'
import { fetchPendingOrders, updateOrderStatus } from '@/app/dashboard/actions'
import { useReturnFocus } from '@/components/a11y/use-return-focus'
import { CancelOrderDialogContent } from '@/components/dashboard/orders/cancel-order-dialog'
import { useNow } from '@/components/map/use-now'
import {
  useRealtimeChannel,
  useRealtimeStatus,
} from '@/components/providers/realtime-provider'
import { AlertDialog, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatCOP } from '@/lib/format'
import type { BoardOrder } from '@/lib/orders/kanban'
import {
  SNOOZE_MS,
  orderTypeLine,
  ordersToAnswer,
  paymentLine,
  spokenOrder,
  waitingLabel,
} from '@/lib/orders/new-order-alert'
import { scheduledLabel, scheduledTime } from '@/lib/orders/schedule'
import { ORDER_STATUS_LABELS } from '@/lib/orders/status'
import {
  audioBlocked,
  onAudioStateChange,
  playSoundEvent,
  unlockAudio,
} from '@/lib/sound/player'
import { useSoundPreferences } from '@/lib/sound/preferences'
import { speak, stopSpeaking } from '@/lib/sound/speech'
import type { Order } from '@/types/app'

/** Realtime is the fast path; this read is the one that cannot be missed. */
const POLL_MS = 30_000
const RING_MS = 10_000
/** Changing page reopens channels; only a longer gap is worth a notice. */
const OFFLINE_GRACE_MS = 5_000
/** The order row commits before its dishes; read once both are there. */
const INSERT_SETTLE_MS = 1_500
/**
 * The screen appears under a finger that was doing something else, and the
 * next order takes the place of the one just answered: a tap this soon was
 * never meant for the order now on screen.
 */
const STRAY_TAP_MS = 600

/** At the bottom a toast would cover the buttons of the next order. */
const TOAST_POSITION = 'top-center'

type Answer = 'accepted' | 'cancelled'

const never = () => () => {}

/** The store's unanswered orders, kept true by realtime and by polling. */
function usePendingOrders(storeId: string) {
  const [orders, setOrders] = useState<BoardOrder[]>([])
  const [failed, setFailed] = useState(false)
  /** The order whose answer is on its way to the server. */
  const answering = useRef<string | null>(null)
  /** Answered from here: an older read in flight must not bring it back. */
  const answered = useRef(new Set<string>())

  const remove = useCallback((orderId: string) => {
    setOrders((current) => current.filter((order) => order.id !== orderId))
  }, [])

  const load = useCallback(async () => {
    try {
      const result = await fetchPendingOrders(storeId)
      setFailed(!result.ok)
      if (!result.ok) return
      setOrders(
        result.orders.filter((order) => !answered.current.has(order.id)),
      )
    } catch {
      // Offline: what is on screen stays, and the next round tries again.
      setFailed(true)
    }
  }, [storeId])

  useEffect(() => {
    void load()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [load])

  // Same scope as the board, so both share one channel.
  useRealtimeChannel({
    name: `store-orders-${storeId}`,
    table: 'orders',
    event: '*',
    filter: `store_id=eq.${storeId}`,
    onEvent: (payload) => {
      if (payload.eventType === 'INSERT') {
        setTimeout(() => void load(), INSERT_SETTLE_MS)
        return
      }
      const row = payload.new as Partial<Order>
      // Not the echo of our own answer: its result decides what happens.
      if (
        payload.eventType === 'UPDATE' &&
        row.id &&
        row.status !== 'pending' &&
        row.id !== answering.current
      ) {
        remove(row.id)
      }
      void load()
    },
    // Runs on reconnect and when the tab becomes visible again.
    onResync: () => void load(),
  })

  return { orders, failed, load, remove, answering, answered }
}

/** True once realtime has been down for longer than a hiccup. */
function useOffline(): boolean {
  const connected = useRealtimeStatus() === 'connected'
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    if (connected) {
      setOffline(false)
      return
    }
    const timer = setTimeout(() => setOffline(true), OFFLINE_GRACE_MS)
    return () => clearTimeout(timer)
  }, [connected])
  return offline
}

/**
 * Rings while any order waits and reads each one aloud once. Returns whether
 * the browser is holding the sound back until somebody touches the page.
 */
function useOrderSound(queue: readonly BoardOrder[]): boolean {
  const enabled = useSoundPreferences((state) => state.enabled)
  const ringing = queue.length > 0
  const blocked = useSyncExternalStore(
    ringing ? onAudioStateChange : never,
    () => ringing && audioBlocked(),
    () => false,
  )
  const spoken = useRef(new Set<string>())
  const waiting = queue.map((order) => order.id).join()

  useEffect(() => {
    if (!waiting || !enabled) return
    // Tones scheduled on a blocked context pile up and all sound at once
    // when it opens, so meanwhile only ask for it to open.
    const ring = () =>
      audioBlocked() ? unlockAudio() : playSoundEvent('new_order')
    ring()
    const timer = setInterval(ring, RING_MS)
    return () => clearInterval(timer)
  }, [waiting, enabled, blocked])

  useEffect(() => {
    if (!enabled || blocked) return
    for (const order of queue) {
      if (spoken.current.has(order.id)) continue
      spoken.current.add(order.id)
      speak(spokenOrder(order))
    }
  }, [queue, enabled, blocked])

  useEffect(() => {
    if (ringing) return stopSpeaking
  }, [ringing])

  return blocked && enabled
}

/**
 * The full-screen call for an answer: on any page of the panel, an order
 * nobody has answered takes over the screen, rings and is read aloud until
 * someone accepts it, rejects it or puts it off. It opens on top of the page
 * instead of navigating, so whatever the merchant was editing is still there.
 */
export function NewOrderAlert({ storeId }: { storeId: string }) {
  const { orders, failed, load, remove, answering, answered } =
    usePendingOrders(storeId)
  const offline = useOffline()
  const now = useNow(orders.length > 0)
  const [snoozedUntil, setSnoozedUntil] = useState<Record<string, number>>({})
  const [shown, setShown] = useState<BoardOrder | null>(null)
  const [sending, setSending] = useState<Answer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const shownAt = useRef(0)
  const contentRef = useRef<HTMLDivElement>(null)

  const queue = useMemo(
    () => ordersToAnswer(orders, snoozedUntil, now.getTime()),
    [orders, snoozedUntil, now],
  )
  // The order on screen stays there while it needs an answer: an older one
  // coming back must not slip under a finger already reaching for a button.
  const position = Math.max(
    0,
    queue.findIndex((order) => order.id === shown?.id),
  )
  const current = queue[position] ?? null
  const soundBlocked = useOrderSound(queue)
  useReturnFocus(current !== null)

  useEffect(() => {
    if (shown?.id === current?.id) return
    if (
      shown &&
      !answered.current.has(shown.id) &&
      !orders.some((order) => order.id === shown.id)
    ) {
      toast(`El pedido #${shown.short_code} ya no espera respuesta`, {
        description: 'Se canceló o se respondió desde otro dispositivo.',
        position: TOAST_POSITION,
      })
    }
    shownAt.current = Date.now()
    setError(null)
    setShown(current)
  }, [answered, current, orders, shown])

  async function answer(order: BoardOrder, to: Answer) {
    if (answering.current) return
    answering.current = order.id
    setSending(to)
    setError(null)
    try {
      const result = await updateOrderStatus(order.id, to)
      if (result.ok) {
        answered.current.add(order.id)
        remove(order.id)
        toast.success(
          `Pedido #${order.short_code}: ${ORDER_STATUS_LABELS[to]}.`,
          { position: TOAST_POSITION },
        )
      } else {
        setError(result.error)
      }
    } catch {
      setError(
        'No pudimos enviar tu respuesta. Revisa tu conexión e inténtalo de nuevo.',
      )
    } finally {
      answering.current = null
      setSending(null)
    }
    // After a refusal the order may already be gone; the read tells.
    void load()
  }

  function snooze(order: BoardOrder) {
    if (answering.current) return
    setSnoozedUntil((until) => ({
      ...until,
      [order.id]: Date.now() + SNOOZE_MS,
    }))
  }

  const strayTap = () => Date.now() - shownAt.current < STRAY_TAP_MS
  const scheduled = current ? scheduledTime(current) : null

  return (
    <>
      {/* Always mounted: a live region has to exist before it changes. */}
      <div role="status" className="sticky top-20 z-20">
        {offline || failed ? (
          <p className="rounded-card bg-card border-destructive/60 shadow-1 mb-4 flex items-start gap-2 border p-3 text-sm">
            <WifiOffIcon
              aria-hidden="true"
              className="text-destructive mt-0.5 size-4 shrink-0"
            />
            <span>
              <strong>Sin conexión en vivo.</strong> Reintentando…{' '}
              {failed
                ? 'Revisa tu internet: puede haber pedidos que todavía no ves.'
                : 'Mientras tanto revisamos los pedidos cada 30 segundos.'}
            </span>
          </p>
        ) : null}
      </div>

      {current ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) snooze(current)
          }}
        >
          <DialogContent
            ref={contentRef}
            role="alertdialog"
            showCloseButton={false}
            // On the screen itself, not on "Aceptar": someone typing when it
            // appears must not accept the order with the next space bar.
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              contentRef.current?.focus()
            }}
            className="inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 text-base ring-0 sm:max-w-none"
          >
            {/* Keyed: the next order starts unscrolled and unconfirmed. */}
            <div
              key={current.id}
              role="group"
              aria-label="Detalle del pedido"
              tabIndex={0}
              className="focus-visible:ring-ring grid min-h-0 flex-1 content-start gap-6 overflow-y-auto p-4 break-words outline-none focus-visible:ring-2 focus-visible:ring-inset sm:p-8 lg:grid-cols-2 lg:gap-12 lg:p-12"
            >
              <div className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-lg font-semibold sm:text-2xl">
                  <p className="text-primary-on-tint">Nuevo pedido</p>
                  {queue.length > 1 ? (
                    <p className="bg-primary/10 text-primary-on-tint rounded-pill px-3 py-1 tabular-nums">
                      {position + 1} de {queue.length}
                    </p>
                  ) : null}
                </div>
                <DialogTitle className="font-display leading-none font-bold">
                  <span className="block text-2xl sm:text-4xl">Pedido</span>{' '}
                  <span className="block font-mono text-[clamp(3rem,17vw,7.5rem)] leading-tight tracking-tight lg:text-[clamp(4rem,9vw,9rem)]">
                    #{current.short_code}
                  </span>
                </DialogTitle>
                <DialogDescription asChild>
                  <div className="text-foreground space-y-2 text-xl sm:text-3xl">
                    <p className="font-semibold">{orderTypeLine(current)}</p>
                    <p>{current.customer_name ?? 'Cliente'}</p>
                    <p>
                      <span className="font-bold tabular-nums">
                        {formatCOP(current.total)}
                      </span>{' '}
                      · {paymentLine(current.payment_method)}
                    </p>
                    <p className="text-muted-foreground text-lg sm:text-2xl">
                      {waitingLabel(current.created_at, now)}
                    </p>
                  </div>
                </DialogDescription>
                {scheduled ? (
                  <p className="bg-primary/10 text-primary-on-tint rounded-card flex items-start gap-3 p-4 text-xl font-semibold sm:text-3xl">
                    <CalendarClockIcon
                      aria-hidden="true"
                      className="mt-0.5 size-7 shrink-0"
                    />
                    <span className="min-w-0">
                      {scheduledLabel(scheduled, now)}
                    </span>
                  </p>
                ) : null}
              </div>

              <div className="min-w-0 space-y-6">
                <ul className="space-y-4 text-2xl sm:text-4xl">
                  {current.items.map((item, index) => (
                    <li key={index}>
                      <p className="font-semibold">
                        {item.quantity}× {item.name}
                      </p>
                      {item.options.length > 0 ? (
                        <ul className="text-muted-foreground pl-6 text-lg sm:text-2xl">
                          {item.options.map((option, choice) => (
                            <li key={choice}>{option}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {current.notes ? (
                  <p className="bg-accent/15 rounded-card flex items-start gap-3 p-4 text-xl sm:text-3xl">
                    <StickyNoteIcon
                      aria-hidden="true"
                      className="mt-0.5 size-7 shrink-0"
                    />
                    <span className="min-w-0">{current.notes}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="bg-muted/50 space-y-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8 lg:px-12">
              {error ? (
                <p
                  role="alert"
                  className="text-destructive-on-tint text-lg font-semibold sm:text-xl"
                >
                  {error}
                </p>
              ) : null}
              {soundBlocked ? (
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-pill h-auto min-h-12 w-full gap-2 text-lg whitespace-normal"
                  onClick={unlockAudio}
                >
                  <Volume2Icon aria-hidden="true" className="size-6" />
                  Activar sonido
                </Button>
              ) : null}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                <Button
                  type="button"
                  disabled={sending !== null}
                  className="rounded-pill col-span-2 h-auto min-h-16 text-2xl font-bold sm:col-span-1 sm:min-h-20 sm:text-3xl"
                  onClick={() => {
                    if (!strayTap()) void answer(current, 'accepted')
                  }}
                >
                  {sending === 'accepted' ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="size-7 animate-spin"
                    />
                  ) : null}
                  Aceptar pedido
                </Button>
                <AlertDialog key={current.id}>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={sending !== null}
                      className="rounded-pill text-destructive h-auto min-h-14 text-lg sm:text-xl"
                    >
                      {sending === 'cancelled' ? (
                        <LoaderCircleIcon
                          aria-hidden="true"
                          className="size-6 animate-spin"
                        />
                      ) : null}
                      Rechazar
                    </Button>
                  </AlertDialogTrigger>
                  <CancelOrderDialogContent
                    shortCode={current.short_code}
                    rejecting
                    onConfirm={() => void answer(current, 'cancelled')}
                  />
                </AlertDialog>
                <Button
                  type="button"
                  variant="outline"
                  disabled={sending !== null}
                  className="rounded-pill h-auto min-h-14 text-lg sm:text-xl"
                  onClick={() => {
                    if (!strayTap()) snooze(current)
                  }}
                >
                  Ver después
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
