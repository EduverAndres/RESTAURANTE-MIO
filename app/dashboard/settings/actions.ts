'use server'

import { revalidatePath } from 'next/cache'
import { isUuid } from '@/lib/dashboard/active-store'
import { planOfStore } from '@/lib/plans'
import { createClient } from '@/lib/supabase/server'
import { normalizeTheme } from '@/lib/theme'
import {
  isOwnStoreImage,
  themeImages,
  withStoreImages,
} from '@/lib/theme/images'
import { checkThemeForPlan } from '@/lib/theme/plan-gate'
import { storeThemeSchema, type StoreThemeInput } from '@/lib/validations/theme'

type Result = { ok: true } | { ok: false; error: string }

const SESSION_EXPIRED = 'Tu sesión expiró. Inicia sesión de nuevo.'

/** Validates and writes the complete theme object to `stores.theme`. */
export async function updateStoreTheme(
  storeId: string,
  input: StoreThemeInput,
  opened: { logoUrl: string | null; coverUrl: string | null },
): Promise<Result> {
  if (!isUuid(storeId)) return { ok: false, error: 'Tienda inválida.' }
  const parsed = storeThemeSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revisa los datos del tema.',
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: SESSION_EXPIRED }

  // What the plan allows is decided here, on the server: the editor only
  // locks controls, and a request can skip the editor.
  const { data: store } = await supabase
    .from('stores')
    .select('theme, plan, founder_until, logo_url, cover_url')
    .eq('id', storeId)
    .eq('owner_id', user.id)
    .maybeSingle()
  if (!store) return { ok: false, error: 'No encontramos la tienda.' }
  const current = withStoreImages(normalizeTheme(store.theme), store)
  // Not changed in this editor: Tienda may have a newer one, so keep that.
  if (input.logoUrl === opened.logoUrl) parsed.data.logoUrl = current.logoUrl
  if (input.banner?.imageUrl === opened.coverUrl)
    parsed.data.banner.imageUrl = current.banner.imageUrl
  const check = checkThemeForPlan(
    normalizeTheme(parsed.data),
    current,
    planOfStore(store),
  )
  if (!check.ok) return { ok: false, error: check.error }
  const next = check.theme

  // Photos already in the theme stay, wherever they came from.
  const known = new Set(themeImages(current))
  if (
    themeImages(next).some(
      (url) => !known.has(url) && !isOwnStoreImage(url, storeId),
    )
  )
    return {
      ok: false,
      error: 'Hay una foto que no es de tu tienda. Quítala y súbela aquí.',
    }

  // The listings and the printed QR read the columns: a logo or cover changed
  // or removed here changes there too, and one nobody touched stays as it is.
  const logoChanged = next.logoUrl !== current.logoUrl
  const coverChanged = next.banner.imageUrl !== current.banner.imageUrl

  const { data, error } = await supabase
    .from('stores')
    .update({
      theme: storeThemeSchema.parse(next),
      ...(logoChanged ? { logo_url: next.logoUrl } : {}),
      ...(coverChanged ? { cover_url: next.banner.imageUrl } : {}),
    })
    .eq('id', storeId)
    .eq('owner_id', user.id)
    .select('slug')
  if (error) {
    console.error('Failed to update store theme', error)
    return {
      ok: false,
      error: 'No pudimos guardar el tema. Inténtalo de nuevo.',
    }
  }
  if (!data || data.length === 0)
    return { ok: false, error: 'No encontramos la tienda.' }

  revalidatePath('/dashboard/settings')
  revalidatePath(`/t/${data[0].slug}`)
  return { ok: true }
}
