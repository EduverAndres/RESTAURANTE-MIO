// What the customer reads about their order right now. Pure.
//
// The order's status alone has six steps; the customer cares about two more
// moments that are not statuses: a courier taking the order (only
// `courier_id` changes) and the courier being about to arrive (the ETA is
// close). This turns the row into the eight stages the tracking page shows.

import { paymentSettled } from '@/lib/orders/transitions'
import type { OrderStatus, OrderType } from '@/types/app'

export type CustomerStageKey =
  | 'received'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'courier_assigned'
  | 'on_the_way'
  | 'arriving'
  | 'delivered'
  | 'cancelled'

export interface CustomerStage {
  key: CustomerStageKey
  label: string
  description: string
}

/** Inside this much time from the estimated arrival, the courier is "por llegar". */
export const ARRIVING_WITHIN_MS = 3 * 60_000

export interface CustomerStageInput {
  status: OrderStatus
  type: OrderType
  courier_id: string | null
  estimated_at: string | null
  /** The table page does not pass these two. */
  payment_method?: string
  payment_status?: string
}

export function customerStage(
  order: CustomerStageInput,
  courierName: string | null,
  now: Date,
): CustomerStage {
  const who = courierName?.trim() || 'Tu domiciliario'
  const { payment_method = 'cash', payment_status = '' } = order
  switch (order.status) {
    case 'pending':
      if (!paymentSettled({ payment_method, payment_status })) {
        return {
          key: 'received',
          label: 'Pago pendiente',
          description:
            'Aún no se confirma tu pago. El restaurante podrá aceptar el pedido cuando se confirme.',
        }
      }
      return {
        key: 'received',
        label: 'Pedido recibido',
        description: 'Esperando que el restaurante lo confirme.',
      }
    case 'accepted':
      return {
        key: 'accepted',
        label: 'Aceptado',
        description: 'El restaurante aceptó tu pedido.',
      }
    case 'preparing':
      return {
        key: 'preparing',
        label: 'En preparación',
        description: 'La cocina está trabajando en ello.',
      }
    case 'ready':
      if (order.type !== 'delivery') {
        return {
          key: 'ready',
          label: 'Listo',
          description:
            order.type === 'pickup'
              ? 'Ya puedes pasar a recogerlo.'
              : 'Ya sale para tu mesa.',
        }
      }
      return order.courier_id
        ? {
            key: 'courier_assigned',
            label: 'Domiciliario asignado',
            description: `${who} va al restaurante por tu pedido.`,
          }
        : {
            key: 'ready',
            label: 'Listo',
            description: 'Tu pedido está listo. Estamos buscando domiciliario.',
          }
    case 'picked_up': {
      if (order.type !== 'delivery') {
        return {
          key: 'on_the_way',
          label: 'En camino',
          description: 'Tu pedido va en camino.',
        }
      }
      const eta = order.estimated_at ? Date.parse(order.estimated_at) : NaN
      const arriving =
        Number.isFinite(eta) && eta - now.getTime() <= ARRIVING_WITHIN_MS
      return arriving
        ? {
            key: 'arriving',
            label: 'Por llegar',
            // A restaurant's own rider never asks for a code.
            description: `${who} está por llegar.${order.courier_id ? ' Ten a mano tu código de entrega.' : ''}`,
          }
        : {
            key: 'on_the_way',
            label: 'En camino',
            description: `${who} recogió tu pedido y va hacia ti.`,
          }
    }
    case 'delivered':
      return {
        key: 'delivered',
        label: 'Entregado',
        description: '¡Entregado! Buen provecho.',
      }
    case 'cancelled':
      return {
        key: 'cancelled',
        label: 'Cancelado',
        description: 'El pedido fue cancelado.',
      }
  }
}
