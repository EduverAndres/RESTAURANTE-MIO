// Spanish labels for payout statuses. Pure module, safe on client and server.
import type { PayoutDisplayStatus } from '@/lib/payouts/carry'
import type { StatusTone } from '@/lib/orders/status'

export const PAYOUT_STATUS_LABELS: Record<PayoutDisplayStatus, string> = {
  pending: 'Pendiente',
  paid: 'Pagada',
  carried: 'Arrastrada',
  zero: 'Cerró en cero',
}

export const PAYOUT_STATUS_TONES: Record<PayoutDisplayStatus, StatusTone> = {
  pending: 'warning',
  paid: 'success',
  carried: 'neutral',
  zero: 'neutral',
}

/** How a payout was settled, as the admin records it. */
export const PAYOUT_PAYMENT_METHOD_LABELS = {
  bank_transfer: 'Transferencia bancaria',
  nequi: 'Nequi',
  daviplata: 'Daviplata',
  cash: 'Efectivo',
} as const

export type PayoutPaymentMethod = keyof typeof PAYOUT_PAYMENT_METHOD_LABELS

export interface PayoutPayment {
  method: PayoutPaymentMethod
  reference: string
}

/** The payment kept with a payout, or null for one closed before it was. */
export function paymentOf(payout: {
  paid_method?: string | null
  paid_reference?: string | null
}): string | null {
  return payout.paid_method && payout.paid_reference
    ? paymentLabel({
        method: payout.paid_method as PayoutPaymentMethod,
        reference: payout.paid_reference,
      })
    : null
}

/** "Nequi, referencia M1234567" */
export function paymentLabel({ method, reference }: PayoutPayment): string {
  return `${PAYOUT_PAYMENT_METHOD_LABELS[method]}, referencia ${reference}`
}
