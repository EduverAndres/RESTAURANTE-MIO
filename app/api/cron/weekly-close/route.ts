import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { serverEnv } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import { closeFinishedWeeks } from '@/lib/payouts/weekly-close'

// Called by the server's crontab (scripts/cierre-semanal.sh). Reachable from
// outside too, so the secret is the only thing that lets a call through.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MIN_SECRET_LENGTH = 32

function authorized(request: Request): boolean {
  const secret = serverEnv.CRON_SECRET
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    logger.warn('cron.weekly_close.secret_missing_or_short')
    return false
  }
  // Hashed so both sides have the same length, which timingSafeEqual needs.
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(
    digest(request.headers.get('authorization') ?? ''),
    digest(`Bearer ${secret}`),
  )
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { weeks, created, skipped, failures } = await closeFinishedWeeks()
  return NextResponse.json(
    { weeks, created, skipped, failures },
    { status: failures > 0 ? 500 : 200 },
  )
}
