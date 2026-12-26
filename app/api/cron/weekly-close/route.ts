import { NextResponse } from 'next/server'
import { cronAuthorized } from '@/app/api/cron/authorized'
import { closeFinishedWeeks } from '@/lib/payouts/weekly-close'

// Called by the server's crontab (scripts/cierre-semanal.sh).
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { weeks, created, skipped, failures } = await closeFinishedWeeks()
  return NextResponse.json(
    { weeks, created, skipped, failures },
    { status: failures > 0 ? 500 : 200 },
  )
}
