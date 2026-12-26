// What each important event says, as an in-app notification (which is also
// sent as a web push). Pure. Push texts that already existed live in
// lib/push/messages.ts and are reused through `fromPush`, so one event never
// reads two different ways.
import { formatCOP } from '@/lib/format'
import { paymentLabel, type PayoutPayment } from '@/lib/payouts/labels'
import type { PushPayload } from '@/lib/push/messages'
import type {
  NotificationKind,
  NotificationMessage,
} from '@/lib/notifications/vocabulary'

/** A notification plus the push tag that collapses repeats on a device. */
export interface OutgoingNotification extends NotificationMessage {
  tag: string
}

/** Wraps an existing push payload as a notification of `kind`. */
export function fromPush(
  kind: NotificationKind,
  payload: PushPayload,
): OutgoingNotification {
  return {
    kind,
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
  }
}

// ---------------------------------------------------------------------------
// To admins: something waits for a decision
// ---------------------------------------------------------------------------

export function adRequestedNotification(input: {
  storeName: string
  placement: string
  dates: string
}): OutgoingNotification {
  return {
    kind: 'ad_requested',
    title: 'Nueva solicitud de publicidad',
    body: `${input.storeName} quiere aparecer en ${input.placement}, ${input.dates}. Revísala para aprobarla.`,
    url: '/admin/publicidad',
    tag: 'ad-requested',
  }
}

export function companyRegisteredNotification(input: {
  companyName: string
}): OutgoingNotification {
  return {
    kind: 'company_registered',
    title: 'Nueva empresa por aprobar',
    body: `${input.companyName} creó su cuenta de empresa. Fija su cupo y apruébala.`,
    url: '/admin/companies',
    tag: 'company-registered',
  }
}

export function courierSubmittedNotification(input: {
  courierName: string
  again: boolean
}): OutgoingNotification {
  return {
    kind: 'courier_submitted',
    title: input.again
      ? 'Un domiciliario actualizó su perfil'
      : 'Nuevo domiciliario por revisar',
    body: input.again
      ? `${input.courierName} cambió su vehículo o documento y vuelve a revisión.`
      : `${input.courierName} envió su perfil con sus documentos.`,
    url: '/admin/domiciliarios',
    tag: 'courier-submitted',
  }
}

export function storeRegisteredNotification(input: {
  storeName: string
}): OutgoingNotification {
  return {
    kind: 'store_registered',
    title: 'Nueva tienda por activar',
    body: `${input.storeName} creó su tienda y espera la activación.`,
    url: '/admin/stores',
    tag: 'store-registered',
  }
}

/** How the weekly close of the stores went. Amounts are never negative. */
export function weeklyCloseNotification(input: {
  stores: number
  owedToStores: number
  owedByStores: number
  /** A week could not be closed, or could not even be looked up. */
  closeFailed: boolean
  /** A payout notice did not arrive, or the list could not be read. */
  noticesPending: boolean
  emailsFailed: number
}): OutgoingNotification {
  const { stores, closeFailed, noticesPending, emailsFailed } = input
  const parts: string[] = []
  if (stores > 0) {
    parts.push(
      `${stores} ${stores === 1 ? 'tienda liquidada' : 'tiendas liquidadas'}. Por transferir a las tiendas: ${formatCOP(input.owedToStores)}. Por cobrar a las tiendas: ${formatCOP(input.owedByStores)}.`,
    )
  }
  if (closeFailed) {
    parts.push('El cierre falló y puede haber semanas sin cerrar.')
  }
  if (noticesPending) parts.push('Puede haber tiendas sin avisar.')
  if (closeFailed || noticesPending) {
    parts.push('Toca «Generar liquidaciones» para completar lo que falte.')
  }
  if (emailsFailed > 0) {
    parts.push(
      `${emailsFailed} ${emailsFailed === 1 ? 'correo no salió' : 'correos no salieron'}; el aviso sí está en la app.`,
    )
  }
  return {
    kind: 'payout',
    title:
      closeFailed || noticesPending
        ? 'El cierre semanal tuvo fallas'
        : 'Cierre semanal listo',
    body: parts.join(' '),
    url: '/admin/payouts',
    tag: 'weekly-close',
  }
}

// ---------------------------------------------------------------------------
// To store owners
// ---------------------------------------------------------------------------

export function adStatusNotification(input: {
  change: 'paused' | 'resumed' | 'ended'
  placement: string
}): OutgoingNotification {
  const titles = {
    paused: 'Tu campaña quedó en pausa',
    resumed: 'Tu campaña volvió a mostrarse',
    ended: 'Tu campaña terminó',
  } as const
  const bodies = {
    paused: `${input.placement}: mientras esté en pausa no se muestra ni se cobra.`,
    resumed: `${input.placement}: ya se muestra de nuevo como «Patrocinado».`,
    ended: `${input.placement}: dejó de mostrarse. Puedes solicitar otra cuando quieras.`,
  } as const
  return {
    kind: 'ad_reviewed',
    title: titles[input.change],
    body: bodies[input.change],
    url: '/dashboard/publicidad',
    tag: 'ad-campaign-review',
  }
}

export function storeReviewedNotification(input: {
  storeName: string
  status: 'active' | 'suspended' | 'pending'
}): OutgoingNotification {
  return {
    kind: 'store_reviewed',
    title:
      input.status === 'active'
        ? '¡Tu tienda ya está activa!'
        : input.status === 'suspended'
          ? 'Tu tienda fue suspendida'
          : 'Tu tienda volvió a revisión',
    body:
      input.status === 'active'
        ? `${input.storeName} ya aparece en Cerquita y puede recibir pedidos.`
        : input.status === 'suspended'
          ? `${input.storeName} no recibe pedidos por ahora. Escríbenos para revisarlo.`
          : `${input.storeName} está en revisión.`,
    url: '/dashboard',
    tag: 'store-review',
  }
}

/** `net` is what Cerquita owes the store; negative, what the store owes. */
export function payoutNotification(input: {
  stage: 'generated' | 'paid'
  periodLabel: string
  net: number
  /** How it was paid, when `stage` is 'paid'. */
  payment?: PayoutPayment
}): OutgoingNotification {
  const { stage, periodLabel, net } = input
  const amount = formatCOP(Math.abs(net))
  const proof = input.payment ? ` ${paymentLabel(input.payment)}.` : ''
  const words = {
    generated: {
      title: 'Nueva liquidación disponible',
      owed: `Cerquita te debe ${amount} del periodo ${periodLabel}. Te avisaremos cuando hagamos la transferencia.`,
      debt: `Periodo ${periodLabel}: tu saldo por pagar a Cerquita es de ${amount}. Se descuenta de tus próximas liquidaciones.`,
    },
    paid: {
      title: net < 0 ? 'Registramos el pago de tu saldo' : 'Liquidación pagada',
      owed: `Te pagamos ${amount} del periodo ${periodLabel}.${proof}`,
      debt: `Quedó pagado lo que debías a Cerquita del periodo ${periodLabel}: ${amount}.${proof}`,
    },
  }[stage]
  return {
    kind: 'payout',
    title: words.title,
    body:
      net === 0
        ? `El periodo ${periodLabel} cerró en cero: no hay nada por transferir ni por pagar.`
        : net < 0
          ? words.debt
          : words.owed,
    url: '/dashboard/payouts',
    tag: 'payout',
  }
}

// ---------------------------------------------------------------------------
// To couriers
// ---------------------------------------------------------------------------

export function courierPayoutNotification(input: {
  stage: 'generated' | 'paid' | 'deposit'
  amountLabel: string
  /** How it was paid, when `stage` is 'paid'. */
  payment?: PayoutPayment
}): OutgoingNotification {
  const titles = {
    generated: 'Nueva liquidación de tus entregas',
    paid: 'Te pagamos tu liquidación',
    deposit: 'Registramos tu consignación',
  } as const
  const bodies = {
    generated: `Revisa el detalle en Ganancias: ${input.amountLabel}.`,
    paid: `Te pagamos ${input.amountLabel}.${input.payment ? ` ${paymentLabel(input.payment)}.` : ''}`,
    deposit: `Abonamos ${input.amountLabel} a tu saldo de efectivo.`,
  } as const
  return {
    kind: 'courier_payout',
    title: titles[input.stage],
    body: bodies[input.stage],
    url: '/courier/ganancias',
    tag: 'courier-payout',
  }
}

// ---------------------------------------------------------------------------
// To company admins
// ---------------------------------------------------------------------------

export function companyMemberJoinedNotification(input: {
  memberName: string
  companyName: string
}): OutgoingNotification {
  return {
    kind: 'company_member_joined',
    title: 'Alguien se unió a tu empresa',
    body: `${input.memberName} ya pide con la cuenta de ${input.companyName}.`,
    url: '/empresa/equipo',
    tag: 'company-member-joined',
  }
}

export function companyStatementNotification(input: {
  periodLabel: string
  amountLabel: string
  dueLabel: string
}): OutgoingNotification {
  return {
    kind: 'company_statement',
    title: 'Nuevo estado de cuenta',
    body: `${input.periodLabel}: ${input.amountLabel}, vence el ${input.dueLabel}.`,
    url: '/empresa/estados-de-cuenta',
    tag: 'company-statement',
  }
}

// ---------------------------------------------------------------------------
// The delivery cycle: customer, restaurant and courier hear about each step
// ---------------------------------------------------------------------------

/** How a delivery was closed, as the restaurant reads it. */
export type DeliveryClosedBy = 'code' | 'customer' | 'merchant'

/** A courier as the other parties see them: first name, or a neutral word. */
function courierLabel(name: string | null): string {
  return name?.trim() || 'Tu domiciliario'
}

/** To the customer, when a courier takes their order from the pool. */
export function orderCourierAssignedNotification(input: {
  shortCode: string
  orderId: string
  courierName: string | null
}): OutgoingNotification {
  const who = courierLabel(input.courierName)
  return {
    kind: 'order_update',
    title: input.courierName
      ? `${input.courierName} llevará tu pedido`
      : 'Domiciliario asignado',
    body: `${who} va al restaurante por tu pedido #${input.shortCode}. Te avisamos cuando salga hacia ti.`,
    url: `/orders/${input.orderId}`,
    tag: `order-${input.orderId}`,
  }
}

/** To the customer, when the courier has the order and heads their way. */
export function orderPickedUpNotification(input: {
  shortCode: string
  orderId: string
  courierName: string | null
}): OutgoingNotification {
  const who = courierLabel(input.courierName)
  return {
    kind: 'order_update',
    title: 'Tu pedido va en camino',
    body: `${who} recogió tu pedido #${input.shortCode} y va hacia ti. Ten a mano tu código de entrega.`,
    url: `/orders/${input.orderId}`,
    tag: `order-${input.orderId}`,
  }
}

/** To the restaurant, at each step a platform courier takes. */
export function storeDeliveryNotification(
  input:
    | {
        step: 'claimed' | 'picked_up'
        shortCode: string
        courierName: string | null
      }
    | { step: 'delivered'; shortCode: string; closedBy: DeliveryClosedBy },
): OutgoingNotification {
  const base = {
    kind: 'delivery_update' as const,
    url: '/dashboard',
    tag: `store-order-${input.shortCode}`,
  }
  if (input.step === 'delivered') {
    const how = {
      code: 'El cliente lo confirmó con su código de entrega.',
      customer: 'El cliente confirmó que lo recibió.',
      merchant: 'Lo cerraste desde el panel.',
    } as const
    return {
      ...base,
      title: `Pedido #${input.shortCode} entregado`,
      body: how[input.closedBy],
    }
  }
  if (input.step === 'claimed') {
    const who = input.courierName?.trim() || 'Un domiciliario'
    return {
      ...base,
      title: `Domiciliario asignado · #${input.shortCode}`,
      body: `${who} va en camino a recoger el pedido #${input.shortCode}.`,
    }
  }
  const who = input.courierName?.trim() || 'El domiciliario'
  return {
    ...base,
    title: `Pedido #${input.shortCode} recogido`,
    body: `${who} recogió el pedido y va hacia el cliente.`,
  }
}

/** To active couriers, when an order is ready and nobody has it yet. */
export function deliveryAvailableNotification(input: {
  shortCode: string
  storeName: string
}): OutgoingNotification {
  return {
    kind: 'delivery_available',
    title: 'Nuevo pedido disponible',
    body: `${input.storeName} tiene el pedido #${input.shortCode} listo para recoger.`,
    url: '/courier',
    // One tag for the pool: a new order replaces the previous alert instead
    // of stacking a dozen on the lock screen.
    tag: 'delivery-available',
  }
}

/** To the courier, when someone else closes the delivery they carry. */
export function deliveryChangedNotification(input: {
  shortCode: string
  orderId: string
  closedBy: Exclude<DeliveryClosedBy, 'code'>
}): OutgoingNotification {
  return {
    kind: 'delivery_changed',
    title: `Pedido #${input.shortCode} cerrado`,
    body:
      input.closedBy === 'customer'
        ? 'El cliente confirmó que recibió el pedido. La entrega queda registrada a tu nombre.'
        : 'El restaurante cerró la entrega desde su panel.',
    url: `/courier/${input.orderId}`,
    tag: `courier-order-${input.orderId}`,
  }
}

/** To admins, when a courier uploads an identity or road document. */
export function courierDocumentNotification(input: {
  courierName: string
  courierId: string
  documentLabel: string
  backToReview: boolean
}): OutgoingNotification {
  return {
    kind: 'courier_submitted',
    title: input.backToReview
      ? 'Documento reemplazado: perfil en revisión'
      : 'Documento nuevo por revisar',
    body: input.backToReview
      ? `${input.courierName} reemplazó su ${input.documentLabel.toLowerCase()} y su perfil vuelve a revisión.`
      : `${input.courierName} subió su ${input.documentLabel.toLowerCase()}. Revísalo en su ficha.`,
    url: `/admin/domiciliarios/${input.courierId}`,
    tag: `courier-document-${input.courierId}`,
  }
}

/** What an admin did with a delivery that got stuck. */
export type DeliveryIntervention = 'released' | 'reassigned' | 'cancelled'

/** To the courier who carried the order before the admin stepped in. */
export function courierInterventionNotification(input: {
  shortCode: string
  orderId: string
  action: DeliveryIntervention
}): OutgoingNotification {
  const bodies = {
    released:
      'El equipo de Cerquita devolvió el pedido a la bolsa. Ya no está a tu cargo.',
    reassigned:
      'El equipo de Cerquita asignó el pedido a otro domiciliario. Ya no está a tu cargo.',
    cancelled: 'El equipo de Cerquita canceló el pedido. No lo entregues.',
  } as const
  return {
    kind: 'delivery_changed',
    title: `Pedido #${input.shortCode}: cambio del equipo`,
    body: bodies[input.action],
    url: '/courier',
    tag: `courier-order-${input.orderId}`,
  }
}

/** To the courier an admin hands an order to. */
export function courierAssignedByAdminNotification(input: {
  shortCode: string
  orderId: string
  storeName: string
}): OutgoingNotification {
  return {
    kind: 'delivery_changed',
    title: `Te asignaron el pedido #${input.shortCode}`,
    body: `El equipo de Cerquita te asignó un pedido de ${input.storeName}. Ábrelo para ver la ruta.`,
    url: `/courier/${input.orderId}`,
    tag: `courier-order-${input.orderId}`,
  }
}

/** To the customer, when an admin changes who carries their order. */
export function orderInterventionNotification(input: {
  shortCode: string
  orderId: string
  action: DeliveryIntervention
}): OutgoingNotification {
  const copy = {
    released: {
      title: 'Buscamos otro domiciliario',
      body: `Tu pedido #${input.shortCode} vuelve a buscar domiciliario. Te avisamos apenas alguien lo tome.`,
    },
    reassigned: {
      title: 'Cambió tu domiciliario',
      body: `Otro domiciliario lleva ahora tu pedido #${input.shortCode}. Tu código de entrega sigue siendo el mismo.`,
    },
    cancelled: {
      title: 'Pedido cancelado',
      body: `Tu pedido #${input.shortCode} fue cancelado por el equipo de Cerquita. Escríbenos si necesitas ayuda.`,
    },
  } as const
  return {
    kind: 'order_update',
    ...copy[input.action],
    url: `/orders/${input.orderId}`,
    tag: `order-${input.orderId}`,
  }
}

/** To the restaurant, when an admin changes who carries one of its orders. */
export function storeInterventionNotification(input: {
  shortCode: string
  action: DeliveryIntervention
}): OutgoingNotification {
  const bodies = {
    released: `El pedido #${input.shortCode} vuelve a esperar domiciliario.`,
    reassigned: `Otro domiciliario lleva ahora el pedido #${input.shortCode}.`,
    cancelled: `El equipo de Cerquita canceló el pedido #${input.shortCode}.`,
  } as const
  return {
    kind: 'delivery_update',
    title: `Pedido #${input.shortCode}: cambio del equipo`,
    body: bodies[input.action],
    url: '/dashboard',
    tag: `store-order-${input.shortCode}`,
  }
}
