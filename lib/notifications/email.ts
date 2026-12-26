import 'server-only'

import { randomUUID } from 'node:crypto'
import { serverEnv } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import type { NotificationMessage } from '@/lib/notifications/vocabulary'
import { absoluteUrl } from '@/lib/site-url'
import type { createAdminClient } from '@/lib/supabase/admin'

/** The address the sign-up emails already use (scripts/setup-auth.mjs). */
const SENDER = 'Cerquita <hola@cerquita.online>'
const RETRY_WAIT_MS = 1_500

/** Posts one email, once more if Resend was busy, down or did not answer. */
async function post(mail: Record<string, string>): Promise<void> {
  // The same key on both tries: Resend sends it once even if only the first
  // answer got lost.
  const key = randomUUID()
  let failure: unknown
  for (const wait of [0, RETRY_WAIT_MS]) {
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serverEnv.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(mail),
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) return
      failure = new Error(`Resend answered ${response.status}`)
      if (response.status !== 429 && response.status < 500) break
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

/**
 * Emails a notification's own words to each person through Resend and answers
 * how many could not be sent. It never throws, and does nothing without a key.
 */
export async function emailUsers(
  admin: ReturnType<typeof createAdminClient>,
  userIds: readonly string[],
  message: NotificationMessage,
): Promise<number> {
  if (!serverEnv.RESEND_API_KEY) {
    logger.info('email.skipped_no_key', { kind: message.kind })
    return 0
  }
  let failed = 0
  for (const userId of userIds) {
    try {
      const { data, error } = await admin.auth.admin.getUserById(userId)
      if (error) throw error
      if (!data.user.email) continue
      await post({
        from: SENDER,
        to: data.user.email,
        subject: message.title,
        text: `${message.body}\n\nVer el detalle: ${absoluteUrl(message.url)}`,
      })
    } catch (error) {
      failed += 1
      logger.error('email.failed', { kind: message.kind }, error)
    }
  }
  return failed
}
