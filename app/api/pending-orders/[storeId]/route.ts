import { NextResponse } from 'next/server'
import { updateOrderStatus } from '@/app/dashboard/actions'
import { isUuid } from '@/lib/dashboard/active-store'
import { logger } from '@/lib/log/logger'
import { fetchPendingBoardOrders } from '@/lib/orders/board-server'
import { throwOnQueryError } from '@/lib/supabase/query-error'
import { createClient } from '@/lib/supabase/server'

// The store's unanswered orders and their answers, for the new-order alert.
//
// A route and not server actions: Next sends actions one at a time, so a read
// or an answer that hangs would hold back the next answer. It never redirects
// either: a read tells an ended session (401) and an account that does not own
// the store (403) from a failure (503). An answer says why in its body.
export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'no-store' }
const refuse = (status: number) =>
  new NextResponse(null, { status, headers: HEADERS })

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params
  if (!isUuid(storeId)) return refuse(400)

  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (!user) {
      // Signing in again does not help while Auth is down or saturated.
      const status = authError ? (authError.status ?? 0) : 401
      return refuse(status >= 400 && status < 500 && status !== 429 ? 401 : 503)
    }

    const { data: store, error } = await supabase
      .from('stores')
      .select('id')
      .eq('id', storeId)
      .eq('owner_id', user.id)
      .maybeSingle()
    throwOnQueryError(error, 'merchant store')
    if (!store) return refuse(403)

    const orders = await fetchPendingBoardOrders(storeId)
    return NextResponse.json({ orders }, { headers: HEADERS })
  } catch (error) {
    logger.error('orders.pending.load_failed', { storeId }, error)
    return refuse(503)
  }
}

/**
 * Answers one order. `updateOrderStatus` checks the session and that the user
 * owns the order's store, whichever of theirs it is: the `storeId` of the
 * address is not compared.
 */
export async function POST(request: Request) {
  // Another site cannot send JSON without a preflight, which nothing grants.
  if (request.headers.get('Content-Type') !== 'application/json') {
    return refuse(400)
  }
  const body = await request.json().catch(() => null)
  const { orderId, to } = (body ?? {}) as Record<string, unknown>
  if (
    typeof orderId !== 'string' ||
    (to !== 'accepted' && to !== 'cancelled')
  ) {
    return refuse(400)
  }
  return NextResponse.json(await updateOrderStatus(orderId, to, 'pending'), {
    headers: HEADERS,
  })
}
