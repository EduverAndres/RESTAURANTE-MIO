'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { publishLocation } from '@/app/courier/actions'
import {
  compassHeading,
  shouldPublishPosition,
  type TimedPosition,
} from '@/lib/courier/eta'
import {
  classifyPositionError,
  detectGeolocationSupport,
} from '@/lib/geo/geolocation-availability'
import { logger } from '@/lib/log/logger'

export type GeolocationPublisherState =
  | 'idle'
  | 'watching'
  | 'denied'
  | 'unsupported'
  | 'insecure'
  | 'timeout'
  | 'error'

export interface GeolocationPublisher {
  state: GeolocationPublisherState
  /** When the last fix reached the server (epoch ms), or null. */
  lastSentAt: number | null
}

const THROTTLE = { minMeters: 15, minMs: 4000 }
const WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 5_000,
  timeout: 15_000,
}

/**
 * A courier waiting at a light or at the counter does not move, and
 * `watchPosition` may stay silent. Every HEARTBEAT_MS without a publish the
 * hook asks the GPS for a fresh, real fix and sends it, so the customer's
 * map keeps saying "en vivo" instead of "sin señal". Nothing is invented:
 * a heartbeat that gets no fix sends nothing.
 */
const HEARTBEAT_MS = 20_000

/**
 * While `enabled`, follows the device position and publishes it through the
 * server action, throttled so GPS jitter and rapid fixes do not flood the
 * database. Permission and hardware problems surface as a single toast and a
 * state the UI can describe; they never throw. A position is only marked as
 * sent once the server accepted it, so a dropped connection is retried on
 * the next fix.
 */
export function useGeolocationPublisher(
  enabled: boolean,
): GeolocationPublisher {
  const [state, setState] = useState<GeolocationPublisherState>('idle')
  const [lastSentAt, setLastSentAt] = useState<number | null>(null)
  const lastRef = useRef<TimedPosition | null>(null)
  const sentAtRef = useRef(0)
  const warnedRef = useRef(false)

  useEffect(() => {
    if (!enabled) {
      lastRef.current = null
      sentAtRef.current = 0
      warnedRef.current = false
      setState('idle')
      return
    }
    const support = detectGeolocationSupport(window)
    if (support === 'unsupported') {
      setState('unsupported')
      toast.error('Tu dispositivo no permite compartir la ubicación.')
      return
    }
    if (support === 'insecure') {
      logger.warn('geolocation.insecure_context', {
        origin: window.location.origin,
        surface: 'courier',
      })
      setState('insecure')
      toast.error(
        'El navegador bloquea la ubicación en conexiones sin https. Abre la app desde una dirección segura.',
      )
      return
    }

    let cancelled = false
    let inFlight = false
    setState('watching')

    function warnOnce(message: string) {
      if (warnedRef.current) return
      warnedRef.current = true
      toast.error(message)
    }

    function send(position: GeolocationPosition, force: boolean) {
      if (cancelled || inFlight) return
      const next: TimedPosition = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        at: position.timestamp || Date.now(),
      }
      if (!force && !shouldPublishPosition(lastRef.current, next, THROTTLE))
        return

      const deviceHeading = position.coords.heading
      const heading =
        typeof deviceHeading === 'number' && Number.isFinite(deviceHeading)
          ? deviceHeading
          : lastRef.current
            ? compassHeading(lastRef.current, next)
            : null

      inFlight = true
      // Accuracy travels with the fix so the customer's map can draw how
      // much to trust it; the schema drops anything non-finite.
      void publishLocation({
        lat: next.lat,
        lng: next.lng,
        heading,
        accuracyM: position.coords.accuracy,
      })
        .then((result) => {
          if (cancelled) return
          if (result.ok) {
            lastRef.current = next
            sentAtRef.current = Date.now()
            setLastSentAt(sentAtRef.current)
            setState('watching')
            // A later failure deserves a warning again.
            warnedRef.current = false
          } else {
            warnOnce(result.error)
          }
        })
        .catch(() => {
          // A dropped connection rejects the action outright; the next fix
          // retries, so it is worth one warning, not one per ping.
          if (!cancelled) warnOnce('No pudimos compartir tu ubicación.')
        })
        .finally(() => {
          inFlight = false
        })
    }

    function onError(error: GeolocationPositionError) {
      if (cancelled) return
      const reason = classifyPositionError(error.code)
      if (reason === 'denied') {
        setState('denied')
        warnOnce('Permite el acceso a tu ubicación para ponerte en línea.')
        return
      }
      setState(reason === 'timeout' ? 'timeout' : 'error')
      warnOnce('No pudimos obtener tu ubicación. Seguiremos intentando.')
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => send(position, false),
      onError,
      WATCH_OPTIONS,
    )

    const heartbeat = window.setInterval(() => {
      if (Date.now() - sentAtRef.current < HEARTBEAT_MS) return
      navigator.geolocation.getCurrentPosition(
        (position) => send(position, true),
        onError,
        { ...WATCH_OPTIONS, maximumAge: HEARTBEAT_MS / 2 },
      )
    }, HEARTBEAT_MS / 2)

    return () => {
      cancelled = true
      navigator.geolocation.clearWatch(watchId)
      window.clearInterval(heartbeat)
    }
  }, [enabled])

  return { state, lastSentAt }
}
