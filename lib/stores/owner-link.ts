import 'server-only'

import { randomBytes } from 'node:crypto'
import type { User } from '@supabase/supabase-js'
import { buildAuthRedirectUrl } from '@/lib/auth/callback'
import { setAccountRole } from '@/lib/auth/set-role'
import { isUuid } from '@/lib/dashboard/active-store'
import { logger } from '@/lib/log/logger'
import { siteUrl } from '@/lib/site-url'
import { createAdminClient } from '@/lib/supabase/admin'

// Hands a store to the person who runs it, by email.
//
// A confirmed account gets the store at once. Anyone else is invited, and the
// store stays with its current owner until they choose a password: moving it
// earlier would send the orders to nobody. Meanwhile the link waits in the
// invited account's `app_metadata.pending_stores` ({ storeId: owner when
// invited }), which only the service role can write. `user_metadata` is
// editable by its user and is never read here.

type Admin = ReturnType<typeof createAdminClient>
type Outcome<T extends object = Record<never, never>> =
  ({ ok: true } & T) | { ok: false; error: string }

const PER_PAGE = 1000
const FAILED = 'No pudimos completar la acción. Inténtalo de nuevo.'

/** Stores waiting for this account, each with its owner when invited. */
export function pendingStoreLinks(
  user: Pick<User, 'app_metadata'>,
): Record<string, string> {
  const raw: unknown = user.app_metadata?.pending_stores
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([storeId, ownerId]) =>
        isUuid(storeId) && typeof ownerId === 'string' && isUuid(ownerId),
    ),
  )
}

/** Every auth account: the admin API cannot look one up by email. */
export async function listAuthUsers(admin: Admin): Promise<User[]> {
  const users: User[] = []
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: PER_PAGE,
    })
    if (error) throw error
    users.push(...data.users)
    if (data.users.length < PER_PAGE) return users
  }
}

/** Sets (or, with null, removes) one pending store of an account. */
async function savePendingLink(
  admin: Admin,
  user: User,
  storeId: string,
  ownerId: string | null,
): Promise<boolean> {
  const links = pendingStoreLinks(user)
  if (ownerId) links[storeId] = ownerId
  else delete links[storeId]
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: {
      // Supabase Auth merges by top-level key and drops the null ones.
      pending_stores: Object.keys(links).length > 0 ? links : null,
    },
  })
  if (error) {
    logger.error('store_owner.pending_write_failed', {
      storeId,
      userId: user.id,
      code: error.code,
    })
  }
  return !error
}

async function clearPendingLinks(
  admin: Admin,
  users: User[],
  storeId: string,
): Promise<boolean> {
  let ok = true
  for (const user of users) {
    if (!pendingStoreLinks(user)[storeId]) continue
    ok = (await savePendingLink(admin, user, storeId, null)) && ok
  }
  return ok
}

async function clearAllPendingLinks(admin: Admin, user: User): Promise<void> {
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { pending_stores: null },
  })
  if (error) {
    logger.error('store_owner.pending_write_failed', {
      userId: user.id,
      code: error.code,
    })
  }
}

/** What a role change needs: is it due, and what to restore if it fails. */
interface AccountRole {
  isMerchant: boolean
  previousRole: 'customer' | 'merchant'
}

/** Whether the account may own a store, and its role today. */
async function checkAccount(
  admin: Admin,
  user: User,
): Promise<Outcome<AccountRole>> {
  const [profile, memberships] = await Promise.all([
    admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    admin
      .from('company_members')
      .select('id')
      .eq('user_id', user.id)
      .eq('active', true)
      .limit(1),
  ])
  if (profile.error || memberships.error || !profile.data) {
    logger.error(
      'store_owner.account_read_failed',
      { userId: user.id },
      profile.error ?? memberships.error,
    )
    return { ok: false, error: FAILED }
  }
  const refuse = (error: string) => ({ ok: false as const, error })
  // Either copy of the role is enough to refuse.
  const roles: unknown[] = [profile.data.role, user.app_metadata?.role]
  if (roles.includes('admin')) {
    return refuse(
      'Esa cuenta es de administración y no puede ser titular de un restaurante. Usa otro correo.',
    )
  }
  if (roles.includes('courier')) {
    return refuse(
      'Esa cuenta es de un domiciliario y perdería su acceso. Usa otro correo.',
    )
  }
  if (memberships.data.length > 0) {
    return refuse('Esa cuenta pertenece a una empresa. Usa otro correo.')
  }
  if (user.banned_until && new Date(user.banned_until) > new Date()) {
    return refuse('Esa cuenta está bloqueada. Usa otro correo.')
  }
  return {
    ok: true,
    isMerchant: roles.every((role) => role === 'merchant'),
    // When the two copies disagree, an existing merchant is never demoted.
    previousRole: roles.includes('merchant') ? 'merchant' : 'customer',
  }
}

/** Moves the store, only if `expectedOwnerId` still owns it. */
async function assignStore(
  admin: Admin,
  {
    userId,
    isMerchant,
    previousRole,
    storeId,
    expectedOwnerId,
  }: AccountRole & {
    userId: string
    storeId: string
    expectedOwnerId: string
  },
): Promise<'assigned' | 'changed' | 'failed'> {
  if (!isMerchant && !(await setAccountRole(admin, userId, 'merchant'))) {
    return 'failed'
  }
  const { data, error } = await admin
    .from('stores')
    .update({ owner_id: userId })
    .eq('id', storeId)
    .eq('owner_id', expectedOwnerId)
    .select('id')
  if (!error && data.length > 0) {
    logger.info('store_owner.changed', {
      storeId,
      from: expectedOwnerId,
      to: userId,
    })
    return 'assigned'
  }
  if (error) logger.error('store_owner.assign_failed', { storeId }, error)

  // A second submit may have won, or the answer got lost after the write:
  // taking the role back then would lock the new owner out of their panel.
  const { data: store, error: readError } = await admin
    .from('stores')
    .select('owner_id')
    .eq('id', storeId)
    .maybeSingle()
  if (readError) return 'failed'
  if (store?.owner_id === userId) return 'assigned'
  if (!isMerchant) await setAccountRole(admin, userId, previousRole)
  return error ? 'failed' : 'changed'
}

function mailErrorMessage(error: { code?: string; status?: number }): string {
  if (error.status === 429) {
    return 'Se enviaron demasiados correos y este no se envió. Espera unos minutos e inténtalo de nuevo.'
  }
  if (error.code === 'email_address_invalid') {
    return 'El servicio de correo no acepta esa dirección y no se envió nada. Revisa que esté bien escrita.'
  }
  if (error.code === 'email_exists') {
    return 'Esa cuenta se activó en este momento. Inténtalo de nuevo.'
  }
  return 'El servicio de correo falló y no se envió la invitación. El titular no cambió. Inténtalo de nuevo.'
}

/**
 * Makes the person behind `email` the owner of the store, now or once they
 * accept an invitation. Calling it again for a pending email resends it.
 */
export async function linkOwnerByEmail(
  storeId: string,
  email: string,
): Promise<Outcome<{ outcome: 'assigned' | 'invited' }>> {
  const admin = createAdminClient()
  const { data: store, error: storeError } = await admin
    .from('stores')
    .select('owner_id')
    .eq('id', storeId)
    .maybeSingle()
  if (storeError) {
    logger.error('store_owner.store_read_failed', { storeId }, storeError)
    return { ok: false, error: FAILED }
  }
  if (!store) return { ok: false, error: 'No encontramos esa tienda.' }

  let users: User[]
  try {
    users = await listAuthUsers(admin)
  } catch (error) {
    logger.error('store_owner.users_read_failed', { storeId }, error)
    return { ok: false, error: FAILED }
  }
  const target = users.find((user) => user.email?.toLowerCase() === email)
  /** What already changed, so that an error message stays true. */
  let sideEffects = ''

  if (target) {
    if (target.id === store.owner_id) {
      return { ok: false, error: 'Esa cuenta ya es la titular de la tienda.' }
    }
    const account = await checkAccount(admin, target)
    if (!account.ok) return account

    // Someone with a store pending confirmed the address but has not chosen
    // a password: they cannot get back in yet, so they get an email instead.
    if (
      target.email_confirmed_at &&
      Object.keys(pendingStoreLinks(target)).length === 0
    ) {
      const result = await assignStore(admin, {
        userId: target.id,
        isMerchant: account.isMerchant,
        previousRole: account.previousRole,
        storeId,
        expectedOwnerId: store.owner_id,
      })
      if (result === 'failed') return { ok: false, error: FAILED }
      if (result === 'changed') {
        return {
          ok: false,
          error:
            'La tienda cambió de titular mientras la revisabas. Recarga la página.',
        }
      }
      // Best effort: with another owner in place these links are void.
      await clearPendingLinks(admin, users, storeId)
      return { ok: true, outcome: 'assigned' }
    }
  }

  // One pending person per store. Before sending: if the email fails, a
  // mistyped address must not stay able to claim the store.
  const others = users.filter(
    (user) => user !== target && pendingStoreLinks(user)[storeId],
  )
  if (!(await clearPendingLinks(admin, others, storeId))) {
    return {
      ok: false,
      error:
        'No pudimos cancelar la invitación anterior, así que no enviamos la nueva. Inténtalo de nuevo.',
    }
  }
  if (others.length > 0) {
    sideEffects += ' La invitación anterior quedó cancelada.'
  }

  if (target && !target.email_confirmed_at && !target.invited_at) {
    // Whoever signed up with an address they never confirmed may not own it,
    // and the invitation would confirm the account with their password still
    // valid. Before sending, because a password change voids earlier links.
    const { error } = await admin.auth.admin.updateUserById(target.id, {
      password: randomBytes(32).toString('base64url'),
    })
    if (error) {
      logger.error('store_owner.password_reset_failed', {
        storeId,
        code: error.code,
      })
      return { ok: false, error: FAILED + sideEffects }
    }
    sideEffects +=
      ' Esa persona ya se había registrado sin confirmar su correo y su contraseña dejó de servir: para entrar necesita una invitación nueva o usar «¿Olvidaste tu contraseña?».'
  }

  const redirectTo = buildAuthRedirectUrl(siteUrl(), '/account/reset-password')
  // Supabase Auth refuses to invite an address that is already confirmed.
  const sent = target?.email_confirmed_at
    ? {
        user: target,
        error: (await admin.auth.resetPasswordForEmail(email, { redirectTo }))
          .error,
      }
    : await admin.auth.admin
        .inviteUserByEmail(email, { redirectTo })
        .then(({ data, error }) => ({ user: target ?? data.user, error }))
  const invited = sent.user
  if (sent.error || !invited) {
    // Without the error object: its message can quote the address.
    logger.error('store_owner.mail_failed', {
      storeId,
      code: sent.error?.code,
      status: sent.error?.status,
    })
    return {
      ok: false,
      error: mailErrorMessage(sent.error ?? {}) + sideEffects,
    }
  }

  if (!(await savePendingLink(admin, invited, storeId, store.owner_id))) {
    return {
      ok: false,
      error:
        'El correo se envió, pero no pudimos guardar el vínculo con el restaurante. Vuelve a vincular ese mismo correo.',
    }
  }
  return { ok: true, outcome: 'invited' }
}

/** Removes the store's pending link. The invited account is left alone. */
export async function cancelOwnerInvitation(storeId: string): Promise<Outcome> {
  const admin = createAdminClient()
  let users: User[]
  try {
    users = await listAuthUsers(admin)
  } catch (error) {
    logger.error('store_owner.users_read_failed', { storeId }, error)
    return { ok: false, error: FAILED }
  }
  const invited = users.filter((user) => pendingStoreLinks(user)[storeId])
  if (invited.length === 0) {
    return {
      ok: false,
      error: 'Esa invitación ya no está pendiente. Recarga la página.',
    }
  }
  return (await clearPendingLinks(admin, invited, storeId))
    ? { ok: true }
    : { ok: false, error: FAILED }
}

/**
 * Hands over the stores waiting for `user`, who just chose a password. Pass
 * the user as Supabase Auth returned it, not one decoded from a cookie. Safe
 * to repeat: links are removed once settled, and a store only moves away from
 * the owner recorded in the invitation.
 */
export async function completeStoreLinks(
  user: User,
): Promise<Outcome<{ assigned: boolean; notice: string | null }>> {
  const links = Object.entries(pendingStoreLinks(user))
  let assigned = false
  let notice: string | null = null
  if (links.length === 0 || !user.email_confirmed_at) {
    return { ok: true, assigned, notice }
  }

  const failed = {
    ok: false as const,
    error:
      'Tu contraseña quedó guardada, pero no pudimos entregarte el restaurante. Escribe la misma contraseña y guárdala de nuevo.',
  }
  try {
    const admin = createAdminClient()
    const account = await checkAccount(admin, user)
    if (!account.ok) {
      if (account.error === FAILED) return failed
      // Refused for good: without this, every sign-in through the callback
      // would keep landing on the password page.
      await clearAllPendingLinks(admin, user)
      return { ok: true, assigned, notice: account.error }
    }
    for (const [storeId, expectedOwnerId] of links) {
      const result = await assignStore(admin, {
        userId: user.id,
        isMerchant: account.isMerchant || assigned,
        previousRole: account.previousRole,
        storeId,
        expectedOwnerId,
      })
      if (result === 'failed') return failed
      if (result === 'assigned') assigned = true
      else {
        notice =
          'El restaurante cambió de titular después de tu invitación, así que no se te entregó. Tu cuenta quedó lista; pide una invitación nueva.'
      }
    }
    // Best effort: every link is settled, so a leftover one is void.
    await clearAllPendingLinks(admin, user)
    return { ok: true, assigned, notice }
  } catch (error) {
    logger.error('store_owner.complete_failed', { userId: user.id }, error)
    return failed
  }
}
