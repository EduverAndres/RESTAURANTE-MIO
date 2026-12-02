'use client'

import { useEffect, useState } from 'react'
import { useCourierPresence } from '@/components/courier/courier-presence'
import type { GeolocationPublisherState } from '@/components/courier/use-geolocation-publisher'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

const STATE_COPY: Record<GeolocationPublisherState, string> = {
  idle: 'Activa el interruptor para recibir pedidos y compartir tu ubicación.',
  watching: 'Compartiendo tu ubicación con los clientes de tus entregas.',
  denied:
    'Permiso de ubicación denegado. Revísalo en los ajustes del navegador.',
  unsupported: 'Este dispositivo no permite compartir la ubicación.',
  insecure:
    'El navegador bloquea la ubicación en conexiones sin https. Abre la app desde una dirección segura.',
  timeout: 'La ubicación está tardando demasiado. Seguimos intentando.',
  error: 'Sin señal de ubicación por ahora. Seguimos intentando.',
}

/** "hace 12 s", "hace 3 min": how old the last fix the server got is. */
function sentAgo(sentAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - sentAt) / 1000))
  if (seconds < 60) return `hace ${seconds} s`
  return `hace ${Math.round(seconds / 60)} min`
}

/**
 * The courier's availability: online means taking orders and sharing the
 * position with the customers of their deliveries. The state lives in the
 * courier layout (`CourierPresenceProvider`), so this control can appear on
 * the board and on a delivery's page and always shows the same thing.
 */
export function OnlineSwitch({ className }: { className?: string }) {
  const { online, setOnline, state, lastSentAt } = useCourierPresence()
  const [now, setNow] = useState(() => Date.now())
  const live = online && state === 'watching'

  // The age of the last fix is the honest signal of a weak connection.
  useEffect(() => {
    if (!online) return
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [online])

  const stale = online && lastSentAt !== null && now - lastSentAt > 60_000

  return (
    <div
      className={cn(
        'rounded-card border-border bg-card shadow-soft flex items-center justify-between gap-4 border px-4 py-3',
        className,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <Label
          htmlFor="courier-online"
          className="flex items-center gap-2 text-sm font-semibold"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2.5 rounded-full',
              live && !stale
                ? 'bg-success animate-pulse'
                : online
                  ? 'bg-accent'
                  : 'bg-muted-foreground/40',
            )}
          />
          {online ? 'En línea' : 'Desconectado'}
        </Label>
        <p className="text-muted-foreground text-xs">
          {online ? STATE_COPY[state] : STATE_COPY.idle}
        </p>
        {online && lastSentAt !== null ? (
          <p
            className={cn(
              'text-xs tabular-nums',
              stale
                ? 'text-destructive-on-tint font-medium'
                : 'text-muted-foreground',
            )}
          >
            Última ubicación enviada {sentAgo(lastSentAt, now)}
            {stale ? ' · revisa tu conexión' : ''}
          </p>
        ) : null}
      </div>
      <Switch
        id="courier-online"
        checked={online}
        onCheckedChange={setOnline}
        aria-label="En línea"
      />
    </div>
  )
}
