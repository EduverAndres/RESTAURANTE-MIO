import { createHash, timingSafeEqual } from 'node:crypto'
import { serverEnv } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'

const MIN_SECRET_LENGTH = 32

/**
 * Whether a call comes from the server's crontab. These routes are reachable
 * from outside too, so the secret is the only thing that lets a call through.
 */
export function cronAuthorized(request: Request): boolean {
  const secret = serverEnv.CRON_SECRET
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    logger.warn('cron.secret_missing_or_short')
    return false
  }
  // Hashed so both sides have the same length, which timingSafeEqual needs.
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(
    digest(request.headers.get('authorization') ?? ''),
    digest(`Bearer ${secret}`),
  )
}
