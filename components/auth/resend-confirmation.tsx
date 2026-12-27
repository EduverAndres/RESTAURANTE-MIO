'use client'

import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { resendConfirmation } from '@/app/(auth)/actions'
import { Button } from '@/components/ui/button'

// Mirrors `[auth.email] max_frequency = "60s"` in supabase/config.toml, the
// minimum interval GoTrue enforces between confirmation emails; a shorter
// cooldown would only produce rate-limit errors.
const RESEND_COOLDOWN_SECONDS = 60

export function ResendConfirmation({
  email,
  next,
  justSent = false,
}: {
  email: string
  next: string | null
  /** An email went out just now, so the cooldown starts immediately. */
  justSent?: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [cooldown, setCooldown] = useState(
    justSent ? RESEND_COOLDOWN_SECONDS : 0,
  )

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(
      () => setCooldown((value) => value - 1),
      1000,
    )
    return () => window.clearTimeout(timer)
  }, [cooldown])

  function resend() {
    startTransition(async () => {
      const result = await resendConfirmation(email, next)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      // Supabase answers the same for an unknown or confirmed address.
      toast.success(
        'Si tu cuenta está sin confirmar, te enviamos un nuevo correo.',
      )
      setCooldown(RESEND_COOLDOWN_SECONDS)
    })
  }

  const disabled = pending || cooldown > 0

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">
        ¿No te llegó? Revisa la carpeta de spam o pide otro enlace.
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={resend}
        className="rounded-pill h-10 w-full"
      >
        {pending ? (
          <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
        ) : null}
        {cooldown > 0 ? `Reenviar en ${cooldown} s` : 'Reenviar correo'}
      </Button>
    </div>
  )
}
