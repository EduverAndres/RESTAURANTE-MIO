import 'server-only'

import { serverEnv, mercadopagoConfigured } from '@/lib/env.server'
import { absoluteUrl } from '@/lib/site-url'
import { logger } from '@/lib/log/logger'
import { PAYMENT_WINDOW_MS } from '@/lib/payments/wompi/apply-status'
import { SETTLEMENT_UTC_OFFSET } from '@/lib/payouts/compute'
import { BOGOTA_OFFSET_MIN } from '@/lib/store/hours'
import type {
  PaymentProvider,
  PaymentResult,
  CreatePaymentInput,
} from '@/lib/payments/types'

const MP_API = 'https://api.mercadopago.com'
/** Creating the payment page; well under ATTEMPT_MAX_MS in lib/orders/sent-order. */
const PREFERENCE_TIMEOUT_MS = 10_000
const LOOKUP_TIMEOUT_MS = 6000

/** When a link made now closes, in the format Mercado Pago documents. */
function linkExpiry(): string {
  const bogota = Date.now() + PAYMENT_WINDOW_MS + BOGOTA_OFFSET_MIN * 60_000
  return new Date(bogota).toISOString().replace('Z', SETTLEMENT_UTC_OFFSET)
}

export const mercadopagoProvider: PaymentProvider = {
  method: 'mercadopago',
  label: 'Tarjeta crédito / débito (Mercado Pago)',
  description: 'Pago con tarjeta, dinero en cuenta o PSE via Mercado Pago',

  isAvailable() {
    return mercadopagoConfigured()
  },

  async createPayment(input: CreatePaymentInput): Promise<PaymentResult> {
    const {
      MERCADOPAGO_ACCESS_TOKEN: token,
      MERCADOPAGO_PUBLIC_KEY: publicKey,
    } = serverEnv
    if (!token || !publicKey) {
      logger.error('mercadopago.not_configured', { orderId: input.orderId })
      return {
        status: 'failed',
        reference: input.shortCode,
        message: 'Mercado Pago no configurado',
      }
    }

    const preference = {
      items: [
        {
          title: `Pedido ${input.shortCode}`,
          quantity: 1,
          // Whole pesos: Mercado Pago takes COP as units, not cents.
          unit_price: Math.round(input.amount),
          currency_id: 'COP',
        },
      ],
      payer: { email: input.customer.email ?? undefined },
      back_urls: {
        success: input.returnUrl,
        failure: `${input.returnUrl}?payment=failed`,
        pending: `${input.returnUrl}?payment=pending`,
      },
      auto_return: 'approved',
      external_reference: input.shortCode,
      notification_url: absoluteUrl('/api/webhooks/mercadopago'),
      expires: true,
      expiration_date_to: linkExpiry(),
    }

    const failed: PaymentResult = {
      status: 'failed',
      reference: input.shortCode,
      message: 'No pudimos abrir la página de pago. Inténtalo de nuevo.',
    }
    try {
      const resp = await fetch(`${MP_API}/checkout/preferences`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(preference),
        signal: AbortSignal.timeout(PREFERENCE_TIMEOUT_MS),
      })

      if (!resp.ok) {
        const txt = await resp.text()
        logger.error('mercadopago.create_preference_failed', {
          status: resp.status,
          txt,
        })
        return failed
      }

      const data = await resp.json()
      return {
        status: 'pending',
        reference: input.shortCode,
        redirectUrl: data.init_point,
      }
    } catch (error) {
      logger.error('mercadopago.unreachable', { orderId: input.orderId }, error)
      return failed
    }
  },

  async verifyPayment(paymentId: string): Promise<PaymentResult> {
    const { MERCADOPAGO_ACCESS_TOKEN: token } = serverEnv
    if (!token) {
      return {
        status: 'pending',
        reference: paymentId,
        message: 'MP no configurado',
      }
    }

    const data = await fetch(`${MP_API}/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .catch((error: unknown) => {
        logger.error('mercadopago.unreachable', { paymentId }, error)
        return null
      })
    if (!data) {
      return {
        status: 'pending',
        reference: paymentId,
        message: 'No se pudo verificar el pago',
      }
    }

    const map: Record<string, PaymentResult['status']> = {
      approved: 'paid',
      pending: 'pending',
      in_process: 'pending',
      rejected: 'failed',
      cancelled: 'failed',
      refunded: 'refunded',
      charged_back: 'failed',
    }
    return {
      status: map[data.status] ?? 'pending',
      reference: data.external_reference ?? paymentId,
      message: data.status_detail,
      amountCents:
        typeof data.transaction_amount === 'number'
          ? Math.round(data.transaction_amount * 100)
          : undefined,
    }
  },
}
