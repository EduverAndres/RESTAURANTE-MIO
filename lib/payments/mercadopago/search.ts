import 'server-only'

import { serverEnv } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import { mercadopagoProvider } from '@/lib/payments/providers/mercadopago'
import type { PaymentResult } from '@/lib/payments/types'

const SEARCH_URL = 'https://api.mercadopago.com/v1/payments/search'
const TIMEOUT_MS = 6000

export interface FoundPayment {
  id: string
  payment: PaymentResult
  approvedAt?: number
}

/**
 * Every payment Mercado Pago has for one order code. An empty list means
 * nobody was charged, so any other doubt (an error, an answer about other
 * orders) is null: "we do not know". Each payment is then read one by one,
 * so its status means the same here as in the webhook.
 */
export async function fetchMercadoPagoPayments(
  shortCode: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FoundPayment[] | null> {
  const token = serverEnv.MERCADOPAGO_ACCESS_TOKEN
  if (!token) return null
  try {
    const response = await fetchImpl(
      `${SEARCH_URL}?external_reference=${encodeURIComponent(shortCode)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    const body = response.ok
      ? ((await response.json()) as {
          results?: {
            id: number | string
            external_reference?: string
            date_approved?: string | null
          }[]
        })
      : null
    if (
      !Array.isArray(body?.results) ||
      body.results.some((found) => found.external_reference !== shortCode)
    ) {
      logger.error('mercadopago.search.unexpected_answer', {
        httpStatus: response.status,
        shortCode,
      })
      return null
    }
    return await Promise.all(
      body.results.map(async ({ id, date_approved }) => ({
        id: String(id),
        approvedAt: Date.parse(date_approved ?? ''),
        payment: await mercadopagoProvider.verifyPayment(String(id)),
      })),
    )
  } catch (error) {
    logger.error('mercadopago.search.unreachable', { shortCode }, error)
    return null
  }
}
