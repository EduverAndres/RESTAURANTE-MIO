'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { updateOrderStatus } from '@/app/dashboard/actions'
import { BoardColumn } from '@/components/dashboard/orders/board-column'
import { HistorySection } from '@/components/dashboard/orders/history-section'
import {
  useRealtimeChannel,
  useRealtimeRefresh,
  useRealtimeStatus,
} from '@/components/providers/realtime-provider'
import { useWakeLock } from '@/hooks/use-wake-lock'
import { KANBAN_SHORTCUT_HINT } from '@/lib/a11y/kanban-shortcuts'
import {
  KANBAN_COLUMNS,
  groupOrdersForBoard,
  type BoardOrder,
} from '@/lib/orders/kanban'
import { ownAnswers } from '@/lib/orders/own-answers'
import { ORDER_STATUS_LABELS } from '@/lib/orders/status'
import { playSoundEvent } from '@/lib/sound/player'
import { orUnconfirmed, refreshWhenReachable } from '@/lib/unconfirmed'
import type { Order, OrderStatus } from '@/types/app'

interface OrderBoardProps {
  storeId: string
  initial: BoardOrder[]
}

const CLOCK_TICK_MS = 30_000
/** How often the board re-reads itself while realtime is down. */
const OFFLINE_REFRESH_MS = 30_000

/**
 * One sentence for every move, whoever made it.
 *
 * The board has a single live region, so a transition the merchant performed
 * and the realtime echo that follows it must read identically — otherwise the
 * region changes twice and the same move is announced twice in different
 * words. Naming the destination column is the point: "moved" is the part a
 * keyboard user cannot see happen.
 */
function movedAnnouncement(shortCode: string, to: OrderStatus): string {
  const column = KANBAN_COLUMNS.find((entry) => entry.status === to)
  return column
    ? `Pedido ${shortCode} movido a ${column.title}.`
    : `Pedido ${shortCode}: ${ORDER_STATUS_LABELS[to]}.`
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

/**
 * Client container for the Kanban: local order state, realtime sync for the
 * active store and the status transition action with optimistic updates.
 */
export function OrderBoard({ storeId, initial }: OrderBoardProps) {
  const router = useRouter()
  const now = useNow()
  const refresh = useRealtimeRefresh()
  // The board lives on a counter tablet: a sleeping screen shows no orders.
  useWakeLock(true)
  const [orders, setOrders] = useState(initial)
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  // One live region for the whole board: twenty cards each announcing
  // themselves would be worse than none.
  const [announcement, setAnnouncement] = useState('')
  // Latest committed orders, readable from the realtime handler without
  // depending on which render its closure was captured in.
  const ordersRef = useRef(orders)
  useEffect(() => {
    ordersRef.current = orders
  }, [orders])

  useEffect(() => setOrders(initial), [initial])

  // One question at a time, however long the network is gone.
  const asking = useRef(false)
  const connected = useRealtimeStatus() === 'connected'
  useEffect(() => {
    if (connected) return
    const timer = setInterval(() => {
      if (asking.current) return
      asking.current = true
      void refreshWhenReachable(() => {
        asking.current = false
        refresh()
      })
    }, OFFLINE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [connected, refresh])

  useRealtimeChannel({
    name: `store-orders-${storeId}`,
    table: 'orders',
    event: '*',
    filter: `store_id=eq.${storeId}`,
    onEvent: (payload) => {
      // A new order is announced by NewOrderAlert, on every page of the
      // panel; the board only has to show the card.
      if (payload.eventType === 'UPDATE') {
        const updated = payload.new as unknown as Order
        // Only a remote move sounds (a courier picking up, a cancellation).
        // The merchant's own transitions are applied optimistically, so by
        // the time their echo arrives the local status already matches; what
        // they answered on NewOrderAlert is in `ownAnswers`.
        // `accepted` stays silent: only the restaurant accepts, and its tone
        // is the one that means "new order".
        const previous = ordersRef.current.find(
          (order) => order.id === updated.id,
        )?.status
        if (
          previous &&
          previous !== updated.status &&
          updated.status !== 'accepted' &&
          updated.status !== ownAnswers.get(updated.id)
        ) {
          playSoundEvent(updated.status)
        }
        // A courier claiming the order changes no status: announce it, so
        // the merchant knows someone is coming without watching the card.
        const previousCourier = ordersRef.current.find(
          (order) => order.id === updated.id,
        )?.courier_id
        if (updated.courier_id && previousCourier === null) {
          toast(`Domiciliario asignado al #${updated.short_code}`, {
            description: 'Va en camino a recoger el pedido.',
          })
        }
        setOrders((current) =>
          current.map((order) =>
            order.id === updated.id
              ? {
                  ...order,
                  status: updated.status,
                  payment_status: updated.payment_status,
                  courier_id: updated.courier_id,
                  // The name arrives with the refresh below.
                  courier_name:
                    updated.courier_id === order.courier_id
                      ? order.courier_name
                      : null,
                }
              : order,
          ),
        )
        setAnnouncement(movedAnnouncement(updated.short_code, updated.status))
      }
      // Items and customer names only come from the server query.
      refresh()
    },
  })

  const transition = useCallback(
    (orderId: string, to: OrderStatus) => {
      const previous = orders.find((order) => order.id === orderId)
      if (!previous) return
      const moved = { ...previous, status: to }
      setPendingIds((current) => new Set(current).add(orderId))
      setOrders((current) =>
        current.map((order) => (order === previous ? moved : order)),
      )
      void orUnconfirmed(
        updateOrderStatus(orderId, to),
        `No pudimos confirmar el cambio del pedido #${previous.short_code}. Cuando vuelva la conexión, el tablero se actualiza solo: mira dónde queda antes de tocarlo otra vez.`,
      ).then((result) => {
        setPendingIds((current) => {
          const next = new Set(current)
          next.delete(orderId)
          return next
        })
        if (!result.ok) {
          // Anything the server said meanwhile replaced `moved`, and wins.
          setOrders((current) =>
            current.map((order) => (order === moved ? previous : order)),
          )
          toast.error(result.error)
          void refreshWhenReachable(() => router.refresh())
          return
        }
        toast.success(
          `Pedido #${previous.short_code}: ${ORDER_STATUS_LABELS[to]}.`,
        )
        setAnnouncement(movedAnnouncement(previous.short_code, to))
        // Realtime may be disconnected; refresh so the server state lands.
        router.refresh()
      })
    },
    [orders, router],
  )

  const board = useMemo(() => groupOrdersForBoard(orders), [orders])

  return (
    <div className="space-y-6">
      {/*
        The board's single live region. Twenty cards each announcing
        themselves would be worse than none, so every move — button, card
        menu or keyboard shortcut — reports here and nowhere else.
      */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <p className="text-muted-foreground text-xs">{KANBAN_SHORTCUT_HINT}</p>
      {/*
        Sized by the space the board actually gets (a container query), not
        by the viewport: with the sidebar open a 1280px screen leaves less
        room than a 1100px one with it collapsed. Five columns only when each
        can hold a readable card (about 12.5rem); below that, a scroller of
        full-size columns that snap into place, the next one peeking in so
        it is obvious there is more to the right. `relative` makes the
        scroller the containing block of the cards' visually hidden
        (absolute) labels; without it they escaped the clipping and stretched
        the whole page sideways on phones.
      */}
      <div className="@container">
        <div className="relative flex snap-x snap-proximity scroll-px-1 gap-4 overflow-x-auto px-1 pb-3 @[66rem]:grid @[66rem]:grid-cols-5 @[66rem]:overflow-visible @[66rem]:px-0 @[66rem]:pb-0">
          {KANBAN_COLUMNS.map((column) => (
            <BoardColumn
              key={column.status}
              column={column}
              orders={board.columns[column.status]}
              now={now}
              pendingIds={pendingIds}
              onTransition={transition}
            />
          ))}
        </div>
      </div>
      <HistorySection orders={board.history} />
    </div>
  )
}
