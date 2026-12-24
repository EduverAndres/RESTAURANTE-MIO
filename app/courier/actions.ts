'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { resolveUserRole } from '@/lib/auth/resolve-role'
import {
  bogotaToday,
  courierBlockReason,
  documentLocked,
  statusAfterEdit,
} from '@/lib/couriers/profile'
import {
  COURIER_DOCUMENTS_BUCKET,
  COURIER_DOCUMENT_COLUMNS,
  COURIER_DOCUMENT_LABELS,
  checkDocumentFile,
  documentObjectPath,
  isCourierDocumentKind,
  type CourierDocumentKind,
} from '@/lib/couriers/documents'
import type { CourierStatus, VehicleType } from '@/lib/couriers/vocabulary'
import { etaFromRoute, isFreshPosition } from '@/lib/courier/eta'
import {
  fetchAddressesById,
  fetchCourierPosition,
  type CourierPosition,
} from '@/lib/courier/server'
import { isUuid } from '@/lib/dashboard/active-store'
import { latLngOf, type LatLng } from '@/lib/geo'
import { logger } from '@/lib/log/logger'
import {
  courierDocumentNotification,
  courierSubmittedNotification,
} from '@/lib/notifications/messages'
import { notify } from '@/lib/notifications/send'
import { canCourierTransition } from '@/lib/orders/status'
import {
  announceClaim,
  announceDelivered,
  announcePickup,
} from '@/lib/orders/delivery-events'
import { deliveryCodeMessage, orderStatusMessage } from '@/lib/push/messages'
import { sendPushToUsers } from '@/lib/push/send'
import { estimateRoute } from '@/lib/routing'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import {
  DELIVERY_CODE_LOCK_MINUTES,
  MAX_DELIVERY_CODE_ATTEMPTS,
  lockedMessage,
  mismatchMessage,
} from '@/lib/tracking/delivery-attempts'
import { generateDeliveryCode } from '@/lib/tracking/delivery-code'
import {
  advanceOrderInputSchema,
  courierPositionSchema,
  courierProfileSchema,
  type AdvanceOrderInput,
  type CourierPositionInput,
  type CourierProfileInput,
} from '@/lib/validations/courier'
import type { OrderStatus } from '@/types/app'

export type CourierActionResult = { ok: true } | { ok: false; error: string }

const SESSION_EXPIRED = 'Tu sesión expiró. Inicia sesión de nuevo.'
const COURIERS_ONLY = 'Solo los domiciliarios pueden tomar pedidos.'
const INVALID_ORDER = 'Pedido inválido.'
const CODE_REQUIRED = 'Ingresa el código de entrega que te da el cliente.'
const CODE_MISMATCH = 'El código no coincide. Pídeselo al cliente.'
const CODE_LOCKED =
  'Demasiados intentos. Espera unos minutos; mientras tanto el cliente puede confirmar la entrega desde su pedido.'
const CODE_CHECK_FAILED = 'No pudimos verificar el código. Inténtalo de nuevo.'
const UPDATE_FAILED = 'No pudimos actualizar el pedido.'
const CASH_CAP_REACHED =
  'Tienes mucho efectivo pendiente por consignar. Consígnalo para seguir tomando pedidos en efectivo; los pagados en línea sí los puedes tomar.'
const STATUS_CHANGED =
  'El pedido cambió de estado en otro dispositivo. Se actualizará.'
const GO_ONLINE_FIRST =
  'Activa "En línea" y permite tu ubicación para tomar pedidos: el cliente te seguirá en el mapa.'
const COURIERS_ONLY_LOCATION = 'Solo los domiciliarios comparten su ubicación.'
const NOT_CLAIMABLE =
  'Este pedido ya no está disponible. Puede que esté esperando la confirmación del pago o que haya cambiado.'

/** Routes from -> to on the server and returns the ISO arrival time, or null. */
async function estimatedArrival(
  from: LatLng | null,
  to: LatLng | null,
): Promise<string | null> {
  if (!from || !to) return null
  try {
    const route = await estimateRoute(from, to)
    return etaFromRoute({ durationMin: route.durationMin }).toISOString()
  } catch (error) {
    console.error('Failed to estimate delivery route', error)
    return null
  }
}

async function destinationOf(addressId: string | null): Promise<LatLng | null> {
  if (!addressId) return null
  const addresses = await fetchAddressesById([addressId])
  return latLngOf(addresses.get(addressId))
}

function revalidateOrder(orderId: string) {
  revalidatePath('/courier')
  revalidatePath(`/courier/${orderId}`)
  revalidatePath(`/orders/${orderId}`)
}

/**
 * Assigns a pool order to the current courier. The update is guarded by the
 * pool conditions so two couriers cannot both win; zero rows means someone
 * else was faster (or the merchant moved the order).
 */
export async function claimOrder(
  orderId: string,
  /** The platform fee the card showed. */
  shownFee = 0,
): Promise<CourierActionResult> {
  if (!isUuid(orderId)) return { ok: false, error: INVALID_ORDER }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }
  // /courier is open to admins for oversight, and their RLS lets them update
  // any order: without this an admin's tap took the delivery away from the
  // couriers.
  if ((await resolveUserRole(supabase, user)) !== 'courier') {
    return { ok: false, error: COURIERS_ONLY }
  }

  // RLS already hides the pool from a courier who is not active
  // (`is_active_courier()`), so the update below would simply match nothing.
  // Reading their own profile first turns that into the actual reason.
  const { data: profile, error: profileError } = await supabase
    .from('courier_profiles')
    .select('status, vehicle_type, license_expires_on, soat_expires_on')
    .eq('user_id', user.id)
    .maybeSingle()
  if (profileError) {
    console.error('Failed to read courier profile', profileError)
    return { ok: false, error: 'No pudimos verificar tu perfil.' }
  }
  const blocked = courierBlockReason(
    profile
      ? {
          ...profile,
          status: profile.status as CourierStatus,
          vehicle_type: profile.vehicle_type as VehicleType | null,
        }
      : null,
    bogotaToday(),
  )
  if (blocked) return { ok: false, error: blocked }

  // Taking an order means being online: the customer will be told a courier
  // is coming and will look for them on the map. A real, recent fix is the
  // proof — the app never invents one.
  const position = await fetchCourierPosition(supabase, user.id)
  if (!isFreshPosition(position?.updatedAt ?? null, new Date())) {
    return { ok: false, error: GO_ONLINE_FIRST }
  }

  const { data, error } = await supabase
    .from('orders')
    .update({ courier_id: user.id })
    .eq('id', orderId)
    .is('courier_id', null)
    .eq('status', 'ready')
    .eq('type', 'delivery')
    .select(
      'id, address_id, short_code, customer_id, store_id, courier_fee, stores(lat, lng)',
    )
  if (error) {
    // `guard_courier_cash_cap` refuses a cash order that would put the
    // courier over their cash debt cap.
    if (error.message?.includes('courier_cash_cap')) {
      return { ok: false, error: CASH_CAP_REACHED }
    }
    // `guard_order_transition` refuses a claim the pool no longer offers:
    // an online payment still unconfirmed, or a change between the read
    // and the tap.
    if (error.code === '42501') {
      return { ok: false, error: NOT_CLAIMABLE }
    }
    console.error('Failed to claim order', error)
    return {
      ok: false,
      error: 'No pudimos tomar el pedido. Inténtalo de nuevo.',
    }
  }
  const claimed = data?.[0]
  if (!claimed) {
    return { ok: false, error: 'Otro domiciliario tomó este pedido.' }
  }

  // The database stamps the fee: when it is higher than the one the card
  // showed, the courier decides again. Only the server can release an order.
  if (Number(claimed.courier_fee) > shownFee) {
    const { error: releaseError } = await createAdminClient()
      .from('orders')
      .update({ courier_id: null })
      .eq('id', orderId)
      .eq('courier_id', user.id)
      .eq('status', 'ready')
    if (releaseError) {
      // Still theirs: carry on, so the customer and the store know.
      console.error('Failed to release a claim with a new fee', releaseError)
    } else {
      return {
        ok: false,
        error:
          'La tarifa por entrega cambió. Revisa lo que ganas y vuelve a tomar el pedido.',
      }
    }
  }

  // The customer learns who is coming, the restaurant who to hand it to.
  after(() =>
    announceClaim({
      orderId,
      shortCode: claimed.short_code,
      storeId: claimed.store_id,
      customerId: claimed.customer_id,
      courierId: user.id,
    }),
  )

  // The ETA is best-effort: the claim already succeeded.
  const estimatedAt = await estimatedArrival(
    latLngOf(claimed.stores),
    await destinationOf(claimed.address_id),
  )
  if (estimatedAt) {
    const { error: etaError } = await supabase
      .from('orders')
      .update({ estimated_at: estimatedAt })
      .eq('id', orderId)
      .eq('courier_id', user.id)
    if (etaError) console.error('Failed to store claim ETA', etaError)
  }

  revalidateOrder(orderId)
  return { ok: true }
}

/**
 * Issues the handover code for a delivery the courier is about to pick up.
 * Written with the service role: couriers have no policy on the table, on
 * purpose. Idempotent through the upsert, so a retried pickup keeps the code
 * the customer may already be looking at.
 */
async function issueDeliveryCode(orderId: string): Promise<boolean> {
  try {
    const { error } = await createAdminClient()
      .from('delivery_codes')
      .upsert(
        { order_id: orderId, code: generateDeliveryCode() },
        { onConflict: 'order_id', ignoreDuplicates: true },
      )
    if (error) throw error
    return true
  } catch (error) {
    logger.error('courier.delivery_code.issue_failed', { orderId }, error)
    return false
  }
}

/**
 * Closes a delivery once the courier types the code the customer reads out.
 * Everything happens in one database transaction
 * (`confirm_delivery_with_code`): the order row is locked, it must still be
 * this courier's and on its way, the code is compared and counted, and on a
 * match the order is marked delivered by the code — so a second tap, a
 * reassigned order or a burst of parallel guesses can never deliver twice
 * or slip past the attempt limit. The code itself never leaves the database.
 *
 * After MAX_DELIVERY_CODE_ATTEMPTS misses the code pauses for
 * DELIVERY_CODE_LOCK_MINUTES; meanwhile the customer can still confirm from
 * their order page.
 */
async function deliverWithCode(
  orderId: string,
  courierId: string,
  enteredCode: string,
): Promise<CourierActionResult> {
  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (error) {
    logger.error('courier.delivery_code.admin_unavailable', { orderId }, error)
    return { ok: false, error: CODE_CHECK_FAILED }
  }

  const { data: rows, error } = await admin.rpc('confirm_delivery_with_code', {
    p_order_id: orderId,
    p_courier_id: courierId,
    p_code: enteredCode.replace(/\D/g, ''),
    p_max_attempts: MAX_DELIVERY_CODE_ATTEMPTS,
    p_lock_minutes: DELIVERY_CODE_LOCK_MINUTES,
  })
  if (error) {
    logger.error('courier.delivery_code.check_failed', { orderId }, error)
    return { ok: false, error: CODE_CHECK_FAILED }
  }
  const result = (Array.isArray(rows) ? rows[0] : rows) as
    { outcome: string; attempts: number; retry_at: string | null } | undefined

  switch (result?.outcome) {
    case 'ok':
    case 'already_delivered':
      // A second confirmation of the same delivery is a success, not an
      // error: the order is closed exactly once either way.
      return { ok: true }
    case 'locked':
      logger.warn('courier.delivery_code.locked', { orderId, courierId })
      return {
        ok: false,
        error: result.retry_at
          ? lockedMessage(new Date(result.retry_at))
          : CODE_LOCKED,
      }
    case 'mismatch':
      logger.warn('courier.delivery_code.mismatch', { orderId, courierId })
      return { ok: false, error: mismatchMessage(result.attempts) }
    case 'wrong_state':
    case 'not_found':
      return { ok: false, error: STATUS_CHANGED }
    default:
      // 'none': no code was ever issued for this order.
      logger.warn('courier.delivery_code.missing', { orderId, courierId })
      return { ok: false, error: CODE_MISMATCH }
  }
}

/**
 * Moves an assigned order along the courier flow (ready -> picked_up ->
 * delivered). On pickup the ETA is recomputed from the courier's last known
 * position (or the store) to the customer and, for a delivery, the handover
 * code is issued. Delivering a delivery order requires that code in `input`.
 */
export async function advanceOrder(
  orderId: string,
  to: OrderStatus,
  input?: AdvanceOrderInput,
): Promise<CourierActionResult> {
  if (!isUuid(orderId)) return { ok: false, error: INVALID_ORDER }
  const parsedInput = advanceOrderInputSchema.safeParse(input)
  if (!parsedInput.success) {
    return {
      ok: false,
      error: parsedInput.error.issues[0]?.message ?? CODE_REQUIRED,
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  const { data: order } = await supabase
    .from('orders')
    .select(
      'id, status, type, address_id, short_code, customer_id, store_id, stores(lat, lng)',
    )
    .eq('id', orderId)
    .eq('courier_id', user.id)
    .maybeSingle()
  if (!order) return { ok: false, error: 'No encontramos el pedido.' }

  if (!canCourierTransition(order.status, to)) {
    return {
      ok: false,
      error: 'Ese cambio de estado no está permitido para este pedido.',
    }
  }

  const isDelivery = order.type === 'delivery'

  if (to === 'delivered' && isDelivery) {
    const code = parsedInput.data?.code
    if (!code) return { ok: false, error: CODE_REQUIRED }
    const delivered = await deliverWithCode(orderId, user.id, code)
    if (!delivered.ok) return delivered
  } else {
    const patch: { status: OrderStatus; estimated_at?: string } = { status: to }
    if (to === 'picked_up') {
      const position = await fetchCourierPosition(supabase, user.id)
      const origin = position
        ? { lat: position.lat, lng: position.lng }
        : latLngOf(order.stores)
      const estimatedAt = await estimatedArrival(
        origin,
        await destinationOf(order.address_id),
      )
      if (estimatedAt) patch.estimated_at = estimatedAt

      // Without a code the courier could never complete this delivery, so a
      // failed issue aborts the pickup instead of leaving the order stuck.
      if (isDelivery && !(await issueDeliveryCode(orderId))) {
        return { ok: false, error: UPDATE_FAILED }
      }
    }

    const { data, error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', orderId)
      .eq('courier_id', user.id)
      .eq('status', order.status)
      .select('id')
    if (error) {
      logger.error('courier.advance.update_failed', { orderId, to }, error)
      return { ok: false, error: UPDATE_FAILED }
    }
    if (!data || data.length === 0) return { ok: false, error: STATUS_CHANGED }
  }

  revalidateOrder(orderId)

  const ref = {
    orderId,
    shortCode: order.short_code,
    storeId: order.store_id,
    customerId: order.customer_id,
    courierId: user.id,
  }
  if (isDelivery && to === 'picked_up') {
    after(() => announcePickup(ref))
    if (order.customer_id) {
      const customerId = order.customer_id
      // Its own tag, so it does not replace the "en camino" notification.
      const codeMessage = deliveryCodeMessage(orderId)
      after(() => sendPushToUsers([customerId], codeMessage))
    }
  } else if (isDelivery && to === 'delivered') {
    after(() => announceDelivered({ ...ref, closedBy: 'code' }))
  } else if (order.customer_id) {
    const customerId = order.customer_id
    const message = orderStatusMessage(to, order.short_code, orderId)
    if (message) after(() => sendPushToUsers([customerId], message))
  }

  return { ok: true }
}

/**
 * Polling fallback for the courier's own map when realtime is quiet or
 * down. Reads the caller's own `courier_locations` row under RLS.
 */
export async function getOwnPosition(): Promise<CourierPosition | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null
  return fetchCourierPosition(supabase, user.id)
}

/**
 * Upserts the courier's live position. Called frequently from the browser,
 * so it does not revalidate any path: readers follow it through realtime.
 */
export async function publishLocation(
  input: CourierPositionInput,
): Promise<CourierActionResult> {
  const parsed = courierPositionSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Ubicación inválida.' }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }
  // Only couriers broadcast a position (the database refuses anyone else
  // too); an admin supervising /courier never does.
  if ((await resolveUserRole(supabase, user)) !== 'courier') {
    return { ok: false, error: COURIERS_ONLY_LOCATION }
  }

  const { error } = await supabase.from('courier_locations').upsert(
    {
      courier_id: user.id,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      heading: parsed.data.heading,
      accuracy_m: parsed.data.accuracyM,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'courier_id' },
  )
  if (error) {
    logger.error('courier.location.publish_failed', undefined, error)
    return { ok: false, error: 'No pudimos compartir tu ubicación.' }
  }
  return { ok: true }
}

export type SaveCourierProfileResult =
  | { ok: true; status: CourierStatus }
  | { ok: false; error: string; field?: string }

/**
 * The courier's own profile: vehicle, plate, identity document and the
 * expiry of their licence and SOAT.
 *
 * Written with the service role: `courier_profiles` has no write policy for
 * browser sessions, so a courier can never set their own `status`. What the
 * status becomes is decided here by `statusAfterEdit`: a new profile goes to
 * review, renewing papers keeps an approval, changing vehicle, plate or
 * document sends it back to review, and a suspension is never lifted.
 */
export async function saveCourierProfile(
  input: CourierProfileInput,
): Promise<SaveCourierProfileResult> {
  const parsed = courierProfileSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      error: issue?.message ?? 'Revisa los datos de tu perfil.',
      field: String(issue?.path[0] ?? ''),
    }
  }
  const values = parsed.data

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }
  if ((await resolveUserRole(supabase, user)) !== 'courier') {
    return { ok: false, error: 'Solo los domiciliarios tienen este perfil.' }
  }

  const admin = createAdminClient()
  const { data: previous, error: readError } = await admin
    .from('courier_profiles')
    .select(
      'status, vehicle_type, plate, document_number, license_expires_on, soat_expires_on, approved_at',
    )
    .eq('user_id', user.id)
    .maybeSingle()
  if (readError) {
    logger.error('courier.profile_read_failed', { userId: user.id }, readError)
    return {
      ok: false,
      error: 'No pudimos guardar tu perfil. Inténtalo de nuevo.',
    }
  }

  if (
    documentLocked(previous) &&
    previous?.document_number !== values.documentNumber
  ) {
    return {
      ok: false,
      error:
        'Tu número de documento ya fue verificado. Para cambiarlo, escríbenos y lo revisamos contigo.',
      field: 'documentNumber',
    }
  }

  const next = {
    vehicle_type: values.vehicleType,
    // A bicycle or a courier on foot has no plate or road documents.
    plate: values.plate,
    document_number: values.documentNumber,
    license_expires_on: values.licenseExpiresOn,
    soat_expires_on: values.soatExpiresOn,
  }
  const status = statusAfterEdit(
    previous
      ? {
          ...previous,
          status: previous.status as CourierStatus,
          vehicle_type: previous.vehicle_type as VehicleType | null,
        }
      : null,
    next,
  )
  const backToReview = previous?.status === 'approved' && status === 'pending'

  const row = {
    user_id: user.id,
    status,
    ...next,
    city: values.city,
    zone: values.zone,
    submitted_at: new Date().toISOString(),
    ...(backToReview ? { approved_at: null, approved_by: null } : {}),
  }
  // An existing profile is updated only if its status is still the one read
  // above: an admin suspending (or approving) in between must win, not be
  // overwritten by this save.
  const { data: written, error } = previous
    ? await admin
        .from('courier_profiles')
        .update(row)
        .eq('user_id', user.id)
        .eq('status', previous.status)
        .select('user_id')
    : await admin.from('courier_profiles').insert(row).select('user_id')
  if (error) {
    if (error.code === '23505') {
      return {
        ok: false,
        error: 'Ese número de documento ya está registrado con otra cuenta.',
        field: 'documentNumber',
      }
    }
    logger.error('courier.profile_save_failed', { userId: user.id }, error)
    return {
      ok: false,
      error: 'No pudimos guardar tu perfil. Inténtalo de nuevo.',
    }
  }
  if (!written || written.length === 0) {
    return {
      ok: false,
      error:
        'Tu perfil cambió mientras lo editabas (un administrador lo revisó). Recarga la página y vuelve a intentarlo.',
    }
  }

  revalidatePath('/courier')
  revalidatePath('/courier/perfil')
  revalidatePath('/admin/domiciliarios')
  // A first profile, or an approved courier whose identity changed, waits for
  // an admin. Edits to a profile already waiting do not ring again.
  if (!previous || backToReview) {
    after(notifyCourierSubmitted(user.id, backToReview))
  }
  return { ok: true, status }
}

/**
 * Tells the admins a courier profile waits for review. Passed to `after()`
 * as a running promise, so it starts now, not once the response has finished.
 */
async function notifyCourierSubmitted(userId: string, again: boolean) {
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle()
  await notify(
    { admins: true },
    courierSubmittedNotification({
      courierName: profile?.full_name?.trim() || 'Un domiciliario',
      again,
    }),
  )
}

/**
 * The courier went offline. Their published position is deleted, so nobody
 * keeps seeing where they are once they stop working — unless a delivery is
 * still in progress, in which case the customer keeps the last known
 * position (and its age) until the order is closed.
 */
export async function stopSharingLocation(): Promise<CourierActionResult> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  const { count, error: countError } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('courier_id', user.id)
    .in('status', ['ready', 'picked_up'])
  if (countError) {
    logger.error('courier.location.stop_count_failed', undefined, countError)
    return { ok: false, error: UPDATE_FAILED }
  }
  if ((count ?? 0) > 0) return { ok: true }

  const { error } = await supabase
    .from('courier_locations')
    .delete()
    .eq('courier_id', user.id)
  if (error) {
    logger.error('courier.location.stop_failed', undefined, error)
    return { ok: false, error: UPDATE_FAILED }
  }
  return { ok: true }
}

/**
 * A courier uploads one of their documents (identity, licence, SOAT) to the
 * private bucket, through their own session: the storage policy only lets
 * them write into their own folder. The profile then points at the new file
 * (written with the service role: couriers cannot write their profile).
 *
 * Replacing a document an admin already saw sends an approved profile back
 * to review: the new file has not been verified. A first upload on an
 * approved profile keeps the courier working and asks an admin to look.
 */
export async function uploadCourierDocument(
  formData: FormData,
): Promise<CourierActionResult> {
  const kind = formData.get('kind')
  const file = formData.get('file')
  if (!isCourierDocumentKind(kind)) {
    return { ok: false, error: 'Documento inválido.' }
  }
  if (!(file instanceof File)) {
    return { ok: false, error: 'Elige un archivo.' }
  }
  const check = checkDocumentFile(file)
  if (!check.ok) return { ok: false, error: check.error }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }
  if ((await resolveUserRole(supabase, user)) !== 'courier') {
    return { ok: false, error: 'Solo los domiciliarios suben documentos.' }
  }

  const admin = createAdminClient()
  const column = COURIER_DOCUMENT_COLUMNS[kind]
  const { data: previous, error: readError } = await admin
    .from('courier_profiles')
    .select(
      'status, id_document_path, license_document_path, soat_document_path',
    )
    .eq('user_id', user.id)
    .maybeSingle()
  if (readError) {
    logger.error(
      'courier.documents.read_failed',
      { userId: user.id },
      readError,
    )
    return { ok: false, error: UPDATE_FAILED }
  }
  if (!previous) {
    return {
      ok: false,
      error:
        'Guarda primero los datos de tu perfil y luego sube tus documentos.',
    }
  }

  const path = documentObjectPath(user.id, kind, check.extension, Date.now())
  const { error: uploadError } = await supabase.storage
    .from(COURIER_DOCUMENTS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploadError) {
    logger.error('courier.documents.upload_failed', { kind }, uploadError)
    return {
      ok: false,
      error: 'No pudimos subir el archivo. Inténtalo de nuevo.',
    }
  }

  const replacing = Boolean(previous[column])
  const backToReview = previous.status === 'approved' && replacing
  const patch = {
    ...(kind === 'id'
      ? { id_document_path: path }
      : kind === 'license'
        ? { license_document_path: path }
        : { soat_document_path: path }),
    ...(backToReview
      ? {
          status: 'pending',
          approved_at: null,
          approved_by: null,
          submitted_at: new Date().toISOString(),
        }
      : {}),
  }
  // Conditional on the status read above: an admin's decision in between wins.
  const { data: written, error: writeError } = await admin
    .from('courier_profiles')
    .update(patch)
    .eq('user_id', user.id)
    .eq('status', previous.status)
    .select('user_id')
  if (writeError) {
    logger.error('courier.documents.link_failed', { kind }, writeError)
    return { ok: false, error: 'Subimos el archivo pero no pudimos guardarlo.' }
  }
  if (!written || written.length === 0) {
    return {
      ok: false,
      error:
        'Tu perfil cambió mientras subías el archivo. Recarga la página y vuelve a intentarlo.',
    }
  }

  revalidatePath('/courier/perfil')
  revalidatePath('/courier')
  revalidatePath('/admin/domiciliarios')
  revalidatePath(`/admin/domiciliarios/${user.id}`)
  if (previous.status !== 'suspended') {
    after(notifyCourierDocument(user.id, kind, backToReview))
  }
  return { ok: true }
}

async function notifyCourierDocument(
  userId: string,
  kind: CourierDocumentKind,
  backToReview: boolean,
) {
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle()
  await notify(
    { admins: true },
    courierDocumentNotification({
      courierName: profile?.full_name?.trim() || 'Un domiciliario',
      courierId: userId,
      documentLabel: COURIER_DOCUMENT_LABELS[kind],
      backToReview,
    }),
  )
}
