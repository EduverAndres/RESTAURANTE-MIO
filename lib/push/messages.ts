// Spanish copy and payload building for web push notifications. Pure: no
// env access, no network. Each function returns the full payload `send.ts`
// hands to `webpush.sendNotification` as-is.
import type { OrderStatus } from '@/types/app'

export interface PushPayload {
  title: string
  body: string
  url: string
  tag: string
}

function orderUrl(orderId: string): string {
  return `/orders/${orderId}`
}

/** Fragment of the order page that holds the review form. */
export const REVIEW_ANCHOR = 'calificar'

function orderTag(orderId: string): string {
  return `order-${orderId}`
}

const STATUS_MESSAGES: Partial<
  Record<OrderStatus, (shortCode: string) => { title: string; body: string }>
> = {
  accepted: (shortCode) => ({
    title: 'Pedido aceptado',
    body: `Tu pedido #${shortCode} fue aceptado y ya se está preparando.`,
  }),
  preparing: (shortCode) => ({
    title: 'Preparando tu pedido',
    body: `Tu pedido #${shortCode} se está preparando.`,
  }),
  ready: (shortCode) => ({
    title: 'Pedido listo',
    body: `Tu pedido #${shortCode} está listo.`,
  }),
  picked_up: (shortCode) => ({
    title: 'Pedido en camino',
    body: `Tu pedido #${shortCode} va en camino.`,
  }),
  delivered: (shortCode) => ({
    title: 'Pedido entregado',
    body: `Tu pedido #${shortCode} fue entregado. ¡Buen provecho! Cuéntanos cómo estuvo.`,
  }),
  cancelled: (shortCode) => ({
    title: 'Pedido cancelado',
    body: `Tu pedido #${shortCode} fue cancelado.`,
  }),
}

/**
 * Customer-facing push for an order status change, or null when the status
 * has no push (order creation/`pending` is announced to the merchant, not
 * echoed back to the customer). Tagged by order so a later status replaces
 * the previous notification instead of stacking.
 *
 * "Delivered" is the moment a review is most likely, and there is no job
 * runner to send a reminder later, so that push asks for it and opens the
 * order on the review form.
 */
export function orderStatusMessage(
  status: OrderStatus,
  shortCode: string,
  orderId: string,
): PushPayload | null {
  const builder = STATUS_MESSAGES[status]
  if (!builder) return null
  const url =
    status === 'delivered'
      ? `${orderUrl(orderId)}#${REVIEW_ANCHOR}`
      : orderUrl(orderId)
  return { ...builder(shortCode), url, tag: orderTag(orderId) }
}

/** To the customer: nobody finished paying, so the order was closed. */
export function abandonedPaymentMessage(
  shortCode: string,
  orderId: string,
): PushPayload {
  return {
    title: 'Pedido cancelado',
    body: `No recibimos el pago de tu pedido #${shortCode} y lo cancelamos. No se hizo ningún cobro. Puedes volver a pedir cuando quieras.`,
    url: orderUrl(orderId),
    tag: orderTag(orderId),
  }
}

/** To the customer: the payment arrived for an order that stays cancelled. */
export function refundDueMessage(
  shortCode: string,
  orderId: string,
): PushPayload {
  return {
    title: 'Te devolveremos tu pago',
    body: `Recibimos el pago de tu pedido #${shortCode}, pero el pedido está cancelado y no se va a preparar. El equipo de Cerquita te devuelve el valor completo por el mismo medio de pago.`,
    url: orderUrl(orderId),
    tag: orderTag(orderId),
  }
}

/** Merchant-facing push for a freshly placed order, linking to the dashboard. */
export function newOrderMessage(
  shortCode: string,
  storeName: string,
): PushPayload {
  return {
    title: `Nuevo pedido #${shortCode}`,
    body: `${storeName} recibió un nuevo pedido. Revisa el panel para confirmarlo.`,
    url: '/dashboard',
    tag: 'new-order',
  }
}

/** Customer-facing push once a courier claims their delivery. */
export function courierAssignedMessage(
  shortCode: string,
  orderId: string,
): PushPayload {
  return {
    title: 'Domiciliario asignado',
    body: `Un domiciliario va en camino con tu pedido #${shortCode}.`,
    url: orderUrl(orderId),
    tag: orderTag(orderId),
  }
}

/**
 * Customer-facing push once the courier picks up a delivery: the handover
 * code is waiting on the order page. The code itself is never put in the
 * body — a notification sits on the lock screen for anyone to read — and
 * the tag is distinct so this does not replace the "en camino" one.
 */
export function deliveryCodeMessage(orderId: string): PushPayload {
  return {
    title: 'Tu código de entrega',
    body: 'Muéstralo al domiciliario cuando llegue.',
    url: orderUrl(orderId),
    tag: `${orderTag(orderId)}-code`,
  }
}

/** To a courier, when an admin reviews their profile. */
/** To a company's admins when Cerquita approves or suspends the account. */
export function companyReviewMessage(
  status: 'active' | 'suspended',
  companyName: string,
): PushPayload {
  return status === 'active'
    ? {
        title: '¡Cuenta de empresa aprobada!',
        body: `${companyName} ya puede pedir con su cuenta. Invita a tu equipo.`,
        url: '/empresa/equipo',
        tag: 'company-review',
      }
    : {
        title: 'Cuenta de empresa suspendida',
        body: `Por ahora nadie puede pagar con la cuenta de ${companyName}. Escríbenos para revisarla.`,
        url: '/empresa',
        tag: 'company-review',
      }
}

export function courierReviewMessage(
  status: 'pending' | 'approved' | 'suspended',
  note: string | null,
): PushPayload {
  const bodies = {
    approved: 'Tu perfil fue aprobado. Ya puedes tomar pedidos de la bolsa.',
    suspended: note
      ? `Tu cuenta de domiciliario fue suspendida: ${note}`
      : 'Tu cuenta de domiciliario fue suspendida.',
    pending: note
      ? `Revisa tu perfil: ${note}`
      : 'Revisa tu perfil: necesitamos que actualices algunos datos.',
  } as const
  return {
    title:
      status === 'approved'
        ? '¡Ya puedes repartir!'
        : status === 'suspended'
          ? 'Cuenta suspendida'
          : 'Tu perfil necesita cambios',
    body: bodies[status],
    url: status === 'approved' ? '/courier' : '/courier/perfil',
    tag: 'courier-review',
  }
}

// ---------------------------------------------------------------------------
// Reservations
// ---------------------------------------------------------------------------

/**
 * Closes a sentence that may already end in a period: a time reads
 * "7:30 p. m.", and "p. m.." is what the bell showed.
 */
function endSentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`
}

/** To the store owner, when a customer asks for a table. */
export function newReservationMessage(input: {
  partySize: number
  when: string
  storeName: string
}): PushPayload {
  return {
    title: `Nueva reserva · ${input.partySize} ${input.partySize === 1 ? 'persona' : 'personas'}`,
    body: `${input.storeName}: ${endSentence(input.when)} Confírmala desde tu panel.`,
    url: '/dashboard/reservas',
    tag: 'new-reservation',
  }
}

/** To the customer, when the store answers or cancels. */
export function reservationStatusMessage(
  status: 'confirmed' | 'declined' | 'cancelled',
  input: { id: string; storeName: string; when: string; reason: string | null },
): PushPayload {
  const titles = {
    confirmed: '¡Reserva confirmada!',
    declined: 'No pudimos confirmar tu reserva',
    cancelled: 'Tu reserva fue cancelada',
  } as const
  const body =
    status === 'confirmed'
      ? `${input.storeName} te espera ${endSentence(input.when)}`
      : input.reason
        ? `${input.storeName}, ${input.when}: ${input.reason}`
        : `${input.storeName}, ${endSentence(input.when)}`
  return {
    title: titles[status],
    body,
    url: `/account/reservas#r-${input.id}`,
    tag: `reservation-${input.id}`,
  }
}

/** To the store owner, when a customer cancels. */
export function reservationCancelledMessage(input: {
  partySize: number
  when: string
}): PushPayload {
  return {
    title: 'Reserva cancelada',
    body: `Se liberó la mesa de ${input.partySize} ${input.partySize === 1 ? 'persona' : 'personas'} para ${endSentence(input.when)}`,
    url: '/dashboard/reservas',
    tag: 'reservation-cancelled',
  }
}

/** To the store owner, when an admin decides on a sponsored campaign. */
export function adCampaignReviewMessage(input: {
  decision: 'approved' | 'rejected'
  placement: string
  dates: string
  reason?: string | null
}): PushPayload {
  return {
    title:
      input.decision === 'approved'
        ? 'Tu campaña fue aprobada'
        : 'Tu campaña no fue aprobada',
    body:
      input.decision === 'approved'
        ? `${input.placement}, ${input.dates}. Se mostrará como «Patrocinado».`
        : `${input.placement}, ${input.dates}${input.reason ? `: ${input.reason}` : '.'}`,
    url: '/dashboard/publicidad',
    tag: 'ad-campaign-review',
  }
}
