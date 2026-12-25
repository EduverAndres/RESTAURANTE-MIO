import { z } from 'zod'

// Pure zod schema for server-only secrets. Every key is optional so the app
// builds and runs with nothing configured (cash + mock keep working); the
// `*ConfiguredFrom` predicates decide whether a feature can be offered.
// Kept free of `process.env` so it can be unit tested with plain objects.
export const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  PAYMENT_PROVIDER: z.string().min(1).optional(),
  WOMPI_PUBLIC_KEY: z.string().startsWith('pub_').optional(),
  WOMPI_PRIVATE_KEY: z.string().startsWith('prv_').optional(),
  WOMPI_EVENTS_SECRET: z.string().min(1).optional(),
  WOMPI_INTEGRITY_SECRET: z.string().min(1).optional(),
  MERCADOPAGO_ACCESS_TOKEN: z.string().min(1).optional(),
  MERCADOPAGO_PUBLIC_KEY: z.string().min(1).optional(),
  MERCADOPAGO_WEBHOOK_SECRET: z.string().min(1).optional(),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().startsWith('mailto:').optional(),
  // `https://<publicKey>@<host>/<projectId>`, as Sentry prints it. Checked
  // here rather than left to the SDK because an invalid DSN only disables
  // Sentry with a warning nobody reads: a deployment that believes it has
  // error reporting and has not is worse than one that fails to boot.
  SENTRY_DSN: z
    .string()
    .regex(/^https?:\/\/[^@\s/]+@[^\s/]+\/\d+$/, 'Must be a Sentry DSN')
    .optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  // Cuentas de empresa: off unless set to exactly "true", so a deployment
  // only offers company credit once the migrations and the legal review are
  // in place.
  CORPORATE_ACCOUNTS_ENABLED: z.enum(['true', 'false']).optional(),
  // Wompi and Mercado Pago for customer orders: off unless exactly "true",
  // even with every gateway key set. Webhooks do not look at it.
  ONLINE_PAYMENTS_ENABLED: z.enum(['true', 'false']).optional(),
  // Lets the server's crontab run the weekly close. The route refuses one
  // shorter than 32 characters; checked there so a bad value only stops the
  // close, not the whole site.
  CRON_SECRET: z.string().min(1).optional(),
  // Emails payout statements (lib/notifications/email.ts). Absent, none go out.
  RESEND_API_KEY: z.string().min(1).optional(),
})

export type ServerEnv = z.infer<typeof serverEnvSchema>
export type ServerEnvSource = Partial<
  Record<keyof ServerEnv, string | undefined>
>

/**
 * A dashboard variable created and left blank, or pasted with a stray space,
 * is an ordinary thing to have. Blank must read as "unset" -- otherwise an
 * empty SENTRY_DSN fails the DSN regex and bricks the build, which is exactly
 * what happened on an early deploy. The public env already does this
 * (); the server env now matches it.
 */
function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export function parseServerEnv(source: ServerEnvSource) {
  const normalized = Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      blankToUndefined(value),
    ]),
  ) as ServerEnvSource
  return serverEnvSchema.safeParse(normalized)
}

/** True once every key Wompi needs to create and verify payments is set. */
export function wompiConfiguredFrom(source: ServerEnvSource): boolean {
  return Boolean(
    source.WOMPI_PUBLIC_KEY &&
    source.WOMPI_PRIVATE_KEY &&
    source.WOMPI_EVENTS_SECRET &&
    source.WOMPI_INTEGRITY_SECRET,
  )
}

/** True once every key web push needs to send notifications is set. */
export function pushConfiguredFrom(source: ServerEnvSource): boolean {
  return Boolean(
    source.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
    source.VAPID_PRIVATE_KEY &&
    source.VAPID_SUBJECT,
  )
}

/**
 * True once Sentry has a destination to send to. The DSN is the only
 * required key — `SENTRY_ENVIRONMENT` merely labels the events — so error
 * reporting is exactly one variable away from live, and its absence leaves
 * the SDK initialised as a no-op rather than branching the app.
 */
export function sentryConfiguredFrom(source: ServerEnvSource): boolean {
  return Boolean(source.SENTRY_DSN)
}

/** True once every key Mercado Pago needs to create and verify payments is set. */
export function mercadopagoConfiguredFrom(source: ServerEnvSource): boolean {
  return Boolean(
    source.MERCADOPAGO_ACCESS_TOKEN &&
    source.MERCADOPAGO_PUBLIC_KEY &&
    source.MERCADOPAGO_WEBHOOK_SECRET,
  )
}

/** True only when company accounts were switched on explicitly. */
export function corporateAccountsEnabledFrom(source: ServerEnvSource): boolean {
  return source.CORPORATE_ACCOUNTS_ENABLED?.trim() === 'true'
}

/** True only when customers may pay their orders online. */
export function onlinePaymentsEnabledFrom(source: ServerEnvSource): boolean {
  return source.ONLINE_PAYMENTS_ENABLED?.trim() === 'true'
}
