import 'server-only'

import { serverEnv, wompiConfigured } from '@/lib/env.server'
import { logger } from '@/lib/log/logger'
import { integritySignature } from '@/lib/payments/wompi/signature'
import {
  buildCheckoutUrl,
  mapWompiStatus,
  paymentReference,
  wompiAcceptsRedirect,
  wompiBaseUrl,
} from '@/lib/payments/wompi/status'
import type { PaymentProvider, PaymentResult } from '@/lib/payments/types'
import { siteUrl } from '@/lib/site-url'

let warnedBlockedSite = false

/**
 * Wompi's firewall refuses a return address on an IP or localhost (see
 * `wompiAcceptsRedirect`), so on such a deployment every customer who chose
 * Wompi landed on a CloudFront 403 page. The option is withheld instead, and
 * the log says why once per process.
 */
function siteReachableByWompi(): boolean {
  const site = siteUrl()
  if (wompiAcceptsRedirect(site)) return true
  if (!warnedBlockedSite) {
    warnedBlockedSite = true
    logger.warn('wompi.provider.site_url_blocked', {
      siteUrl: site,
      fix: 'Publica el sitio con un dominio (docs/HTTPS.md) o, para pruebas, con <ip-con-guiones>.sslip.io en NEXT_PUBLIC_SITE_URL y recompila.',
    })
  }
  return false
}

export interface WompiTransactionData {
  id: string
  status: string
  reference: string
  amount_in_cents: number
  currency: string
  payment_method_type?: string
  status_message?: string | null
  finalized_at?: string | null
}

/** Upper bound for a transaction lookup; a hung gateway must not hang a page. */
export const WOMPI_REQUEST_TIMEOUT_MS = 6000

/** How long a Web Checkout link stays payable after it is created. */
export const CHECKOUT_TTL_MS = 30 * 60 * 1000

/**
 * Authenticated GET. Returns null on any failure (non-2xx, network error,
 * timeout) so callers treat "unknown" and "unreachable" the same way.
 */
async function wompiGet<T>(
  path: string,
  context: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<T | null> {
  const { WOMPI_PUBLIC_KEY: publicKey, WOMPI_PRIVATE_KEY: privateKey } =
    serverEnv
  if (!publicKey || !privateKey) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), WOMPI_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetchImpl(`${wompiBaseUrl(publicKey)}${path}`, {
      headers: { Authorization: `Bearer ${privateKey}` },
      signal: controller.signal,
    })
    if (!response.ok) {
      logger.error('wompi.provider.lookup_failed', {
        httpStatus: response.status,
        ...context,
      })
      return null
    }
    const body = (await response.json()) as { data?: T }
    return body.data ?? null
  } catch (error) {
    logger.error('wompi.provider.unreachable', context, error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Raw GET of a transaction by id; used by verifyPayment and reconciliation.
 * `fetchImpl` is injectable for tests.
 */
export function fetchWompiTransaction(
  transactionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WompiTransactionData | null> {
  return wompiGet(
    `/transactions/${encodeURIComponent(transactionId)}`,
    { transactionId },
    fetchImpl,
  )
}

/**
 * Every transaction Wompi has for one of our references. An empty list means
 * nobody was charged, so anything that is not clearly the answer to this
 * question (no list, or other references in it) is null: "we do not know".
 */
export async function fetchWompiTransactionsByReference(
  reference: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WompiTransactionData[] | null> {
  const found = await wompiGet<WompiTransactionData[]>(
    `/transactions?reference=${encodeURIComponent(reference)}`,
    { reference },
    fetchImpl,
  )
  if (!found) return null
  if (
    !Array.isArray(found) ||
    found.some((transaction) => transaction.reference !== reference)
  ) {
    logger.error('wompi.provider.unexpected_search_answer', { reference })
    return null
  }
  return found
}

export const wompiProvider: PaymentProvider = {
  method: 'wompi',
  label: 'Tarjeta, PSE o Nequi',
  description: 'Pago seguro con Wompi',
  isAvailable() {
    return wompiConfigured() && siteReachableByWompi()
  },
  async createPayment(input): Promise<PaymentResult> {
    const {
      WOMPI_PUBLIC_KEY: publicKey,
      WOMPI_INTEGRITY_SECRET: integritySecret,
    } = serverEnv
    const reference = paymentReference(input.orderId)
    if (!publicKey || !integritySecret) {
      logger.error('wompi.provider.not_configured', { orderId: input.orderId })
      return {
        status: 'failed',
        reference,
        message: 'El pago con Wompi no está disponible en este momento.',
      }
    }
    const amountInCents = Math.round(input.amount * 100)
    // The expiration is part of the integrity hash, so it must be the exact
    // same string in both the signature and the checkout URL.
    const expirationTime = new Date(Date.now() + CHECKOUT_TTL_MS).toISOString()
    const signature = integritySignature({
      reference,
      amountInCents,
      currency: input.currency,
      expirationTime,
      secret: integritySecret,
    })
    const redirectUrl = buildCheckoutUrl({
      publicKey,
      currency: input.currency,
      amountInCents,
      reference,
      signature,
      redirectUrl: input.returnUrl,
      expirationTime,
      customerEmail: input.customer.email,
      customerFullName: input.customer.name,
    })
    return { status: 'pending', reference, redirectUrl }
  },
  async verifyPayment(transactionId): Promise<PaymentResult> {
    const data = await fetchWompiTransaction(transactionId)
    if (!data) {
      return {
        status: 'pending',
        reference: transactionId,
        message: 'No pudimos confirmar el pago con Wompi todavía.',
      }
    }
    const mapped = mapWompiStatus(data.status)
    return {
      status: mapped.paymentStatus,
      reference: data.reference,
      message: data.status_message ?? undefined,
    }
  },
}
