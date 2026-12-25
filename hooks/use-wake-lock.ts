'use client'

import { useEffect } from 'react'

/**
 * Keeps the screen awake while `active`, where the browser allows it: a
 * courier's phone that locks mid-ride stops the GPS, and a kitchen tablet
 * that sleeps never shows the next order. Re-acquired when the tab comes
 * back, since the browser releases it on hide.
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    async function acquire() {
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (cancelled) void sentinel.release()
      } catch {
        // Battery saver or an unsupported browser: everything else still
        // works while the screen is on.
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
