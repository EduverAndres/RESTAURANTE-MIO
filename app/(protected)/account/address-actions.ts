'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { addressSchema, type AddressInput } from '@/lib/validations/checkout'
import type { Address } from '@/types/app'

export type AddressActionResult =
  { ok: true; address: Address; notice?: string } | { ok: false; error: string }

const SESSION_EXPIRED = 'Tu sesión expiró. Inicia sesión de nuevo.'
const TWO_DEFAULTS =
  'La dirección quedó guardada como principal, pero la anterior también sigue marcada. Elige tu dirección principal en «Mi cuenta» para dejar solo una.'

type Client = Awaited<ReturnType<typeof createClient>>

/** Why the address cannot change: the courier of an open order goes there. */
async function lockedByOrder(supabase: Client, addressId: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('id')
    .eq('address_id', addressId)
    .neq('status', 'delivered')
    .neq('status', 'cancelled')
    .neq('payment_status', 'refunded')
    .limit(1)
  if (error) {
    console.error('Failed to check the orders of an address', error)
    return 'No pudimos revisar si un pedido la usa. Inténtalo de nuevo.'
  }
  return data.length > 0
    ? 'Un pedido en curso va a esta dirección. Podrás cambiarla o eliminarla cuando se entregue o se cancele.'
    : null
}

/** Runs once the new default is saved, so a failure never leaves none. */
async function clearOtherDefaults(
  supabase: Client,
  userId: string,
  keepId: string,
) {
  const { error } = await supabase
    .from('addresses')
    .update({ is_default: false })
    .eq('user_id', userId)
    .neq('id', keepId)
  if (error) console.error('Failed to clear the previous default', error)
  return error ? TWO_DEFAULTS : null
}

/** The newest address takes over when the default one is gone. */
async function ensureDefault(supabase: Client, userId: string) {
  const { data: next, error: readError } = await supabase
    .from('addresses')
    .select('id, is_default')
    .eq('user_id', userId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const { error } =
    next && !next.is_default
      ? await supabase
          .from('addresses')
          .update({ is_default: true })
          .eq('id', next.id)
          .eq('user_id', userId)
      : { error: readError }
  if (error) console.error('Failed to promote another default address', error)
}

function revalidateAddressPages() {
  revalidatePath('/account')
  revalidatePath('/checkout')
}

export async function saveAddress(
  input: AddressInput,
  addressId?: string,
): Promise<AddressActionResult> {
  const parsed = addressSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revisa la dirección.',
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  const { data: existing, error: readError } = await supabase
    .from('addresses')
    .select('id, label, line1, line2, lat, lng, is_default')
    .eq('user_id', user.id)
  if (readError) return { ok: false, error: 'No pudimos leer tus direcciones.' }
  const samePlace = (row: (typeof existing)[number]) =>
    row.line1 === parsed.data.line1 &&
    (row.line2 ?? '') === parsed.data.line2 &&
    row.lat === parsed.data.lat &&
    row.lng === parsed.data.lng
  // A new address they already have is a retry whose first answer was lost.
  // shortcut: two requests at the same instant still insert twice, add a
  // unique index if it ever happens.
  const current = existing.find((row) =>
    addressId
      ? row.id === addressId
      : row.label === parsed.data.label && samePlace(row),
  )
  const savedId = addressId ?? current?.id
  const values = {
    ...parsed.data,
    // The default is replaced by choosing another, never just switched off.
    is_default:
      parsed.data.is_default ||
      existing.length === 0 ||
      Boolean(current?.is_default),
  }

  if (current && !samePlace(current)) {
    const locked = await lockedByOrder(supabase, current.id)
    if (locked) return { ok: false, error: locked }
  }

  const query = savedId
    ? supabase
        .from('addresses')
        .update(values)
        .eq('id', savedId)
        .eq('user_id', user.id)
        .select('*')
        .single()
    : supabase
        .from('addresses')
        .insert({ ...values, user_id: user.id })
        .select('*')
        .single()

  const { data, error } = await query
  if (error || !data) {
    console.error('Failed to save address', error)
    return {
      ok: false,
      error: 'No pudimos guardar la dirección. Inténtalo de nuevo.',
    }
  }
  const replacesDefault =
    data.is_default &&
    existing.some((row) => row.is_default && row.id !== data.id)
  const leftover = replacesDefault
    ? await clearOtherDefaults(supabase, user.id, data.id)
    : null

  revalidateAddressPages()
  // It was saved: checkout must select it even if two stay marked.
  return { ok: true, address: data, ...(leftover && { notice: leftover }) }
}

export async function deleteAddress(
  addressId: string,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  const locked = await lockedByOrder(supabase, addressId)
  if (locked) return { ok: false, error: locked }

  const { error } = await supabase
    .from('addresses')
    .delete()
    .eq('id', addressId)
    .eq('user_id', user.id)
  if (error) {
    console.error('Failed to delete address', error)
    return { ok: false, error: 'No pudimos eliminar la dirección.' }
  }
  await ensureDefault(supabase, user.id)
  revalidateAddressPages()
  return { ok: true }
}

export async function setDefaultAddress(
  addressId: string,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  const { data, error } = await supabase
    .from('addresses')
    .update({ is_default: true })
    .eq('id', addressId)
    .eq('user_id', user.id)
    .select('id')
    .single()
  if (error || !data)
    return { ok: false, error: 'No pudimos actualizar la dirección.' }
  const leftover = await clearOtherDefaults(supabase, user.id, addressId)
  revalidateAddressPages()
  return leftover ? { ok: false, error: leftover } : { ok: true }
}
