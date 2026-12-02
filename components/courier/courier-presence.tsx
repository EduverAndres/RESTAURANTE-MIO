'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { stopSharingLocation } from '@/app/courier/actions'
import {
  useGeolocationPublisher,
  type GeolocationPublisherState,
} from '@/components/courier/use-geolocation-publisher'

/**
 * The courier's "En línea" switch, owned by the courier layout so it
 * survives navigation: going from the pool to a delivery's detail page used
 * to unmount the publisher and leave the customer staring at "sin señal"
 * for the whole ride.
 *
 * The choice is kept in sessionStorage — it survives a reload and moving
 * between pages, and ends with the tab, so a phone left on a table does not
 * keep broadcasting tomorrow. Switching off also deletes the published
 * position unless a delivery is still in progress (see
 * `stopSharingLocation`).
 */

const STORAGE_KEY = 'cerquita.courier.online'

export interface CourierPresence {
  /** Only couriers share a position; an admin supervising never does. */
  enabled: boolean
  online: boolean
  setOnline: (online: boolean) => void
  state: GeolocationPublisherState
  lastSentAt: number | null
}

const OFF: CourierPresence = {
  enabled: false,
  online: false,
  setOnline: () => {},
  state: 'idle',
  lastSentAt: null,
}

const CourierPresenceContext = createContext<CourierPresence>(OFF)

function readStored(): boolean {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writeStored(online: boolean) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, online ? '1' : '0')
  } catch {
    // Private mode: the switch still works, it just does not survive a reload.
  }
}

/**
 * Keeps the screen awake while the courier is online, where the browser
 * allows it: a phone that locks mid-ride stops the GPS. Re-acquired when
 * the tab comes back, since the browser releases it on hide.
 */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    async function acquire() {
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (cancelled) void sentinel.release()
      } catch {
        // Battery saver or an unsupported browser: the GPS still runs while
        // the screen is on.
      }
    }

    function onVisible() {
      if (document.visibilityState === 'visible') void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      void sentinel?.release().catch(() => {})
    }
  }, [active])
}

export function CourierPresenceProvider({
  enabled,
  children,
}: {
  enabled: boolean
  children: React.ReactNode
}) {
  const [online, setOnlineState] = useState(false)

  // Read after mount: the server cannot see sessionStorage, and the first
  // client render must match its HTML.
  useEffect(() => {
    if (enabled && readStored()) setOnlineState(true)
  }, [enabled])

  const setOnline = useCallback((next: boolean) => {
    setOnlineState(next)
    writeStored(next)
    if (!next) void stopSharingLocation().catch(() => {})
  }, [])

  const live = enabled && online
  const { state, lastSentAt } = useGeolocationPublisher(live)
  useWakeLock(live)

  const value = useMemo<CourierPresence>(
    () => ({ enabled, online: live, setOnline, state, lastSentAt }),
    [enabled, live, setOnline, state, lastSentAt],
  )

  return (
    <CourierPresenceContext.Provider value={value}>
      {children}
    </CourierPresenceContext.Provider>
  )
}

export function useCourierPresence(): CourierPresence {
  return useContext(CourierPresenceContext)
}
