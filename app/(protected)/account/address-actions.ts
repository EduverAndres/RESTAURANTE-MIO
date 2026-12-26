'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { addressSchema, type AddressInput } from '@/lib/validations/checkout'
import type { Address } from '@/types/app'

export type AddressActionResult =
  { ok: true; address: Address } | { ok: false; error: string }

const SESSION_EXPIRED = 'Tu sesión expiró. Inicia sesión de nuevo.'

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
function clearOtherDefaults(supabase: Client, userId: string, keepId: string) {
  return supabase
    .from('addresses')
    .update({ is_default: false })
    .eq('user_id', userId)
    .neq('id', keepId)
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
    .select('id, line1, line2, lat, lng, is_default')
    .eq('user_id', user.id)
  if (readError) return { ok: false, error: 'No pudimos leer tus direcciones.' }
  const current = existing.find((row) => row.id === addressId)
  const values = {
    ...parsed.data,
    // The default is replaced by choosing another, never just switched off.
    is_default:
      parsed.data.is_default ||
      existing.length === 0 ||
      Boolean(current?.is_default),
  }

  if (
    current &&
    (current.line1 !== values.line1 ||
      (current.line2 ?? '') !== values.line2 ||
      current.lat !== values.lat ||
      current.lng !== values.lng)
  ) {
    const locked = await lockedByOrder(supabase, current.id)
    if (locked) return { ok: false, error: locked }
  }

  const query = addressId
    ? supabase
        .from('addresses')
        .update(values)
        .eq('id', addressId)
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
  if (data.is_default) await clearOtherDefaults(supabase, user.id, data.id)

  revalidateAddressPages()
  return { ok: true, address: data }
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
  if (
    error ||
    !data ||
    (await clearOtherDefaults(supabase, user.id, addressId)).error
  )
    return { ok: false, error: 'No pudimos actualizar la dirección.' }
  revalidateAddressPages()
  return { ok: true }
}
