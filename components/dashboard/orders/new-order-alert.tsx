'use client'

import {
  CalendarClockIcon,
  LoaderCircleIcon,
  StickyNoteIcon,
  TriangleAlertIcon,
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
import type { UpdateOrderStatusResult } from '@/app/dashboard/actions'
import { useReturnFocus } from '@/components/a11y/use-return-focus'
import { CancelOrderDialogContent } from '@/components/dashboard/orders/cancel-order-dialog'
import { useNow } from '@/components/map/use-now'
import {
  useRealtimeChannel,
  useRealtimeRefresh,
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
import { ownAnswers } from '@/lib/orders/own-answers'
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
import type { Order, OrderStatus } from '@/types/app'

/** Realtime is the fast path; this read is the one that cannot be missed. */
const POLL_MS = 30_000
const READ_TIMEOUT_MS = 10_000
/** An answer slower than this stops holding the screen. */
const SLOW_ANSWER_MS = 15_000
/** And after this one it counts as lost, so that it can be sent again. */
const ANSWER_TIMEOUT_MS = 60_000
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

/**
 * How the answer to an order is going. `lost` is an answer whose result never
 * came: it may have been applied, so only the same one can be sent again.
 */
interface Reply {
  to: Answer
  state: 'sending' | 'slow' | 'refused' | 'lost'
  error?: string
}

/** Why the last read brought no orders. */
type Problem = 'session' | 'account' | 'network' | 'server'

/** The problems that only the merchant can solve, and where. */
const ACCESS_NOTICES = {
  session: {
    title: 'Tu sesión terminó.',
    text: 'Los pedidos nuevos no te llegan hasta que vuelvas a entrar.',
    href: '/login?next=/dashboard',
    link: 'Iniciar sesión',
  },
  // Not the login page, which sends back whoever is already signed in.
  account: {
    title: 'Entraste con otra cuenta.',
    text: 'Esa cuenta no administra este restaurante y aquí no llegan sus pedidos. Cierra esa sesión y entra con la cuenta del restaurante.',
    href: '/account',
    link: 'Cambiar de cuenta',
  },
}

/** Rejects when nobody can tell whether the answer was applied. */
async function sendAnswer(
  storeId: string,
  orderId: string,
  to: Answer,
): Promise<UpdateOrderStatusResult> {
  const response = await fetch(`/api/pending-orders/${storeId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId, to }),
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Answer failed: ${response.status}`)
  return response.json()
}

const never = () => () => {}

/** The store's unanswered orders, kept true by realtime and by polling. */
function usePendingOrders(storeId: string) {
  const [orders, setOrders] = useState<BoardOrder[]>([])
  const [problem, setProblem] = useState<Problem | null>(null)
  const connected = useRealtimeStatus() === 'connected'
  const connectedRef = useRef(connected)
  useEffect(() => {
    connectedRef.current = connected
  }, [connected])
  const lastRead = useRef(0)
  const lastSettled = useRef(0)
  const lastApplied = useRef(0)
  /** The same as `orders`, for code that cannot wait for a render. */
  const listed = useRef<BoardOrder[]>([])
  /** What each answered order became, and the last read that may be older. */
  const closed = useRef(new Map<string, { to?: OrderStatus; read: number }>())

  const show = useCallback((next: BoardOrder[]) => {
    listed.current = next
    setOrders(next)
  }, [])

  const remove = useCallback(
    (orderId: string, to?: OrderStatus) => {
      if (!closed.current.has(orderId)) {
        closed.current.set(orderId, { to, read: lastRead.current })
      }
      show(listed.current.filter((order) => order.id !== orderId))
    },
    [show],
  )

  const load = useCallback(async () => {
    const read = ++lastRead.current
    let found: BoardOrder[] | null = null
    let failure: Problem | null = null
    try {
      const response = await fetch(`/api/pending-orders/${storeId}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      })
      if (response.ok) {
        found = ((await response.json()) as { orders: BoardOrder[] }).orders
      } else {
        failure =
          response.status === 401
            ? 'session'
            : response.status === 403
              ? 'account'
              : 'server'
      }
    } catch (error) {
      // What `fetch` rejects with when it cannot reach the server; nearly
      // always the network, though a server that is off looks the same.
      failure = error instanceof TypeError ? 'network' : 'server'
    }
    if (read > lastSettled.current) {
      lastSettled.current = read
      setProblem(failure)
    }
    // After a failure what is on screen stays; the next round tries again.
    // Not "only the newest": on a slow link there is always a newer one.
    if (!found || read < lastApplied.current) return
    lastApplied.current = read
    show(found.filter(({ id }) => read > (closed.current.get(id)?.read ?? 0)))
  }, [show, storeId])

  useEffect(() => {
    void load()
    const timer = setInterval(() => {
      // Realtime covers a hidden tab; while it is down, only this does.
      if (!connectedRef.current || document.visibilityState === 'visible') {
        void load()
      }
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
      if (
        payload.eventType === 'UPDATE' &&
        row.id &&
        row.status !== 'pending'
      ) {
        remove(row.id, row.status)
      }
      void load()
    },
    // Runs on reconnect and when the tab becomes visible again.
    onResync: () => void load(),
  })

  return { orders, problem, load, remove, listed, closed }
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
  const { orders, problem, load, remove, listed, closed } =
    usePendingOrders(storeId)
  const refresh = useRealtimeRefresh()
  const offline = useOffline()
  const now = useNow(orders.length > 0)
  const [snoozedUntil, setSnoozedUntil] = useState<Record<string, number>>({})
  const [shown, setShown] = useState<BoardOrder | null>(null)
  const [replies, setReplies] = useState<Record<string, Reply>>({})
  const screen = useRef({ orderId: null as string | null, since: 0 })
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

  // One toast per order: what is learnt later replaces what was said first.
  const tellGone = useCallback(
    ({ id, short_code }: BoardOrder) => {
      const cancelled = closed.current.get(id)?.to === 'cancelled'
      toast(
        `El pedido #${short_code} ${cancelled ? 'se canceló' : 'ya no espera respuesta'}`,
        {
          id,
          description: cancelled
            ? 'No hace falta prepararlo.'
            : 'Ya se respondió o se canceló.',
          position: TOAST_POSITION,
        },
      )
    },
    [closed],
  )

  useEffect(() => {
    if (shown?.id === current?.id) return
    if (shown && !orders.some((order) => order.id === shown.id)) {
      // While an answer from here is on its way, only a cancellation is news.
      const own = ownAnswers.get(shown.id)
      const cancelled = closed.current.get(shown.id)?.to === 'cancelled'
      if (!own || (own === 'accepted' && cancelled)) tellGone(shown)
    }
    screen.current = { orderId: current?.id ?? null, since: Date.now() }
    setShown(current)
  }, [closed, current, orders, shown, tellGone])

  // An answer that fails after a store switch has no screen to say it on.
  useEffect(
    () => () => {
      screen.current = { orderId: null, since: 0 }
    },
    [],
  )

  const reply = current ? replies[current.id] : undefined
  const waiting = current !== null && ownAnswers.has(current.id)
  const sending = waiting && reply?.state === 'sending'
  const message = waiting
    ? sending
      ? null
      : 'Tu respuesta todavía no está confirmada. No la envíes otra vez: puedes salir con “Ver después” y te avisamos cuando llegue el resultado.'
    : reply?.error
  const cannotSend = (to: Answer) =>
    waiting || (reply?.state === 'lost' && reply.to !== to)

  async function answer(order: BoardOrder, to: Answer) {
    if (ownAnswers.has(order.id)) return
    ownAnswers.set(order.id, to)
    const note = (state: Reply['state'], error?: string) =>
      setReplies((all) => ({ ...all, [order.id]: { to, state, error } }))
    note('sending')
    const slow = setTimeout(() => note('slow'), SLOW_ANSWER_MS)
    const about = { id: order.id, position: TOAST_POSITION } as const
    const isListed = () => listed.current.some(({ id }) => id === order.id)
    let result: UpdateOrderStatusResult | null = null
    let unreachable = false
    try {
      result = await sendAnswer(storeId, order.id, to)
    } catch {
      // It may have been applied: the echo or a fresh read can tell.
      await load()
      // Answered, but nobody said how. Sending it again changes nothing by
      // now, and the refusal brings the status.
      if (!isListed() && !closed.current.has(order.id)) {
        result = await sendAnswer(storeId, order.id, to).catch((error) => {
          unreachable = /^(Type|Timeout)Error$/.test(error?.name)
          return null
        })
      }
    }
    clearTimeout(slow)
    if (result && !result.ok && result.status) remove(order.id, result.status)
    if (result?.ok || closed.current.get(order.id)?.to === to) {
      remove(order.id, to)
      toast.success(
        `Pedido #${order.short_code}: ${ORDER_STATUS_LABELS[to]}.`,
        about,
      )
      refresh()
    } else {
      ownAnswers.delete(order.id)
      if (isListed()) {
        const error =
          result?.error ??
          'No pudimos confirmar tu respuesta. Envíala otra vez.'
        note(result ? 'refused' : 'lost', error)
        // It needs an answer again, even if it was put off meanwhile.
        setSnoozedUntil((until) => ({ ...until, [order.id]: 0 }))
        if (screen.current.orderId !== order.id) {
          toast.error(`Pedido #${order.short_code}: ${error}`, about)
        }
      } else {
        tellGone(order)
        // Without network Next turns a failed refresh into a full page load.
        if (!unreachable) refresh()
      }
    }
    // After a refusal the order may already be gone; the read tells.
    void load()
  }

  function snooze(order: BoardOrder) {
    if (sending) return
    setSnoozedUntil((until) => ({
      ...until,
      [order.id]: Date.now() + SNOOZE_MS,
    }))
  }

  const strayTap = () => Date.now() - screen.current.since < STRAY_TAP_MS
  const scheduled = current ? scheduledTime(current) : null
  // Another tab: the page behind may hold work nobody has saved yet.
  const access =
    problem === 'session' || problem === 'account'
      ? ACCESS_NOTICES[problem]
      : null
  const accessNotice = access && (
    <span>
      <strong>{access.title}</strong> {access.text}{' '}
      <a
        href={access.href}
        target="_blank"
        rel="noopener"
        className="font-semibold underline underline-offset-4"
      >
        {access.link} (se abre en otra pestaña)
      </a>
    </span>
  )
  const NoticeIcon =
    access || problem === 'server' ? TriangleAlertIcon : WifiOffIcon

  return (
    <>
      {/* Always mounted: a live region has to exist before it changes. */}
      <div role="status" className="sticky top-20 z-20">
        {offline || problem ? (
          <p className="rounded-card bg-card border-destructive/60 shadow-1 mb-4 flex items-start gap-2 border p-3 text-sm">
            <NoticeIcon
              aria-hidden="true"
              className="text-destructive mt-0.5 size-4 shrink-0"
            />
            {accessNotice ? (
              accessNotice
            ) : problem === 'server' ? (
              <span>
                <strong>No pudimos consultar los pedidos.</strong> Reintentando…
                Puede haber pedidos que todavía no ves.
              </span>
            ) : (
              <span>
                <strong>Sin conexión en vivo.</strong> Reintentando…{' '}
                {problem === 'network'
                  ? 'Revisa tu internet: puede haber pedidos que todavía no ves.'
                  : `Mientras tanto revisamos los pedidos cada ${POLL_MS / 1000} segundos.`}
              </span>
            )}
          </p>
        ) : null}
      </div>

      {current ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !strayTap()) snooze(current)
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
              {/* The notice behind is out of reach while this is open. */}
              {accessNotice ? <p className="text-lg">{accessNotice}</p> : null}
              {message ? (
                <p
                  role="alert"
                  className="text-destructive-on-tint text-lg font-semibold sm:text-xl"
                >
                  {message}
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
                  disabled={cannotSend('accepted')}
                  className="rounded-pill col-span-2 h-auto min-h-16 text-2xl font-bold sm:col-span-1 sm:min-h-20 sm:text-3xl"
                  onClick={() => {
                    if (!strayTap()) void answer(current, 'accepted')
                  }}
                >
                  {waiting && reply?.to === 'accepted' ? (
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
                      disabled={cannotSend('cancelled')}
                      className="rounded-pill text-destructive h-auto min-h-14 text-lg sm:text-xl"
                    >
                      {waiting && reply?.to === 'cancelled' ? (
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
                  disabled={sending}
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
