import 'server-only'

import { serverEnv } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import type { NotificationMessage } from '@/lib/notifications/vocabulary'
import { absoluteUrl } from '@/lib/site-url'
import type { createAdminClient } from '@/lib/supabase/admin'

/** The address the sign-up emails already use (scripts/setup-auth.mjs). */
const SENDER = 'Cerquita <hola@cerquita.online>'

/**
 * Emails a notification's own words to each person through Resend. Best
 * effort, like the push: it never throws, and does nothing without a key.
 */
export async function emailUsers(
  admin: ReturnType<typeof createAdminClient>,
  userIds: readonly string[],
  message: NotificationMessage,
): Promise<void> {
  if (!serverEnv.RESEND_API_KEY) {
    logger.info('email.skipped_no_key', { kind: message.kind })
    return
  }
  for (const userId of userIds) {
    try {
      const { data, error } = await admin.auth.admin.getUserById(userId)
      if (error) throw error
      if (!data.user.email) continue
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serverEnv.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: SENDER,
          to: data.user.email,
          subject: message.title,
          text: `${message.body}\n\nVer el detalle: ${absoluteUrl(message.url)}`,
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`Resend answered ${response.status}`)
    } catch (error) {
      logger.error('email.failed', { kind: message.kind }, error)
    }
  }
}
