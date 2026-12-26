import 'server-only'

import { bogotaToday, isCourierActive } from '@/lib/couriers/profile'
import type { CourierStatus, VehicleType } from '@/lib/couriers/vocabulary'
import { logger } from '@/lib/log/logger'
import {
  deliveryAvailableNotification,
  deliveryChangedNotification,
  fromPush,
  orderCourierAssignedNotification,
  orderPickedUpNotification,
  storeDeliveryNotification,
  type DeliveryClosedBy,
} from '@/lib/notifications/messages'
import { notify } from '@/lib/notifications/send'
import { orderStatusMessage } from '@/lib/push/messages'
import { firstNameOnly } from '@/lib/reviews/dish-rating'
import { createAdminClient } from '@/lib/supabase/admin'

// Who hears about each step of a delivery, in one place. Every server path
// that moves a delivery (the courier's actions, the customer's "Ya lo
// recibí", the merchant's board) calls exactly one of these after the move
// succeeded, so each party is told once per step: an inbox row (live through
// Realtime, recoverable after a missed push) plus a web push when VAPID is
// configured. The state itself always lives in the order row; these only
// point people at it.
//
// Best effort, never throws: the move already happened. Call inside after().

interface DeliveryRef {
  orderId: string
  shortCode: string
  storeId: string
  customerId: string | null
  courierId: string | null
}

/** The courier's first name, as the customer and the restaurant see it. */
async function courierFirstName(
  courierId: string | null,
): Promise<string | null> {
  if (!courierId) return null
  try {
    const { data } = await createAdminClient()
      .from('profiles')
      .select('full_name')
      .eq('id', courierId)
      .maybeSingle()
    return firstNameOnly(data?.full_name)
  } catch (error) {
    logger.warn('delivery.courier_name.failed', { courierId }, error)
    return null
  }
}

/** A courier took the order from the pool. */
export async function announceClaim(ref: DeliveryRef): Promise<void> {
  const courierName = await courierFirstName(ref.courierId)
  await Promise.all([
    ref.customerId
      ? notify(
          { userIds: [ref.customerId] },
          orderCourierAssignedNotification({
            shortCode: ref.shortCode,
            orderId: ref.orderId,
            courierName,
          }),
        )
      : null,
    notify(
      { storeOwner: ref.storeId },
      storeDeliveryNotification({
        step: 'claimed',
        shortCode: ref.shortCode,
        courierName,
      }),
    ),
  ])
}

/** The courier collected the order and heads to the customer. */
export async function announcePickup(ref: DeliveryRef): Promise<void> {
  const courierName = await courierFirstName(ref.courierId)
  await Promise.all([
    ref.customerId
      ? notify(
          { userIds: [ref.customerId] },
          orderPickedUpNotification({
            shortCode: ref.shortCode,
            orderId: ref.orderId,
            courierName,
          }),
        )
      : null,
    notify(
      { storeOwner: ref.storeId },
      storeDeliveryNotification({
        step: 'picked_up',
        shortCode: ref.shortCode,
        courierName,
      }),
    ),
  ])
}

/**
 * The delivery was closed. Nobody is told about their own action: the
 * customer who tapped "Ya lo recibí" is looking at it, the merchant who
 * closed it from the board too. The courier hears when someone else closed
 * the order they carry.
 */
export async function announceDelivered(
  ref: DeliveryRef & { closedBy: DeliveryClosedBy },
): Promise<void> {
  const tasks: Promise<unknown>[] = []
  if (ref.customerId && ref.closedBy !== 'customer') {
    const delivered = orderStatusMessage(
      'delivered',
      ref.shortCode,
      ref.orderId,
    )
    if (delivered)
      tasks.push(
        notify(
          { userIds: [ref.customerId] },
          fromPush('order_update', delivered),
        ),
      )
  }
  if (ref.closedBy !== 'merchant') {
    tasks.push(
      notify(
        { storeOwner: ref.storeId },
        storeDeliveryNotification({
          step: 'delivered',
          shortCode: ref.shortCode,
          closedBy: ref.closedBy,
        }),
      ),
    )
  }
  if (ref.courierId && ref.closedBy !== 'code') {
    tasks.push(
      notify(
        { userIds: [ref.courierId] },
        deliveryChangedNotification({
          shortCode: ref.shortCode,
          orderId: ref.orderId,
          closedBy: ref.closedBy,
        }),
      ),
    )
  }
  await Promise.all(tasks)
}

/**
 * Couriers who may take an order right now: approved, with their papers in
 * date (`isCourierActive`, the rule `is_active_courier()` mirrors).
 */
async function activeCourierIds(): Promise<string[]> {
  const { data, error } = await createAdminClient()
    .from('courier_profiles')
    .select(
      'user_id, status, vehicle_type, license_expires_on, soat_expires_on',
    )
    .eq('status', 'approved')
  if (error) throw error
  const today = bogotaToday()
  return (data ?? [])
    .filter((row) =>
      isCourierActive(
        {
          status: row.status as CourierStatus,
          vehicle_type: row.vehicle_type as VehicleType | null,
          license_expires_on: row.license_expires_on,
          soat_expires_on: row.soat_expires_on,
        },
        today,
      ),
    )
    .map((row) => row.user_id)
}

/** An order is ready and waiting in the pool. */
export async function announcePoolOrder(input: {
  shortCode: string
  storeId: string
}): Promise<void> {
  try {
    const admin = createAdminClient()
    const [{ data: store }, couriers] = await Promise.all([
      admin.from('stores').select('name').eq('id', input.storeId).maybeSingle(),
      activeCourierIds(),
    ])
    if (couriers.length === 0) return
    await notify(
      { userIds: couriers },
      deliveryAvailableNotification({
        shortCode: input.shortCode,
        storeName: store?.name ?? 'Un restaurante',
      }),
    )
  } catch (error) {
    logger.error(
      'delivery.pool_announce.failed',
      { storeId: input.storeId },
      error,
    )
  }
}
