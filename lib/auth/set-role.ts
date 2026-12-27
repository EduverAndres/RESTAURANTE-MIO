import 'server-only'

import type { createAdminClient } from '@/lib/supabase/admin'
import type { UserRole } from '@/types/app'

/**
 * Changes an account's role in the two places it lives. The caller must have
 * authorised the change. False means the change did not complete: the account
 * keeps its previous role, unless putting the claim back failed too. That is
 * logged, and leaves the new claim over the old profile role.
 *
 * The role claim used by middleware lives in auth.users.app_metadata, but
 * every read in the app goes through profiles.role, so both must move
 * together or the two views of "who is this user" fall out of sync. The
 * JWT claim is written first because middleware trusts it; if the profile
 * write then fails, the claim is rolled back to what it was.
 */
export async function setAccountRole(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  role: UserRole,
): Promise<boolean> {
  const { data: current, error: readError } =
    await admin.auth.admin.getUserById(userId)
  if (readError || !current.user) {
    console.error('Failed to read current auth role claim', readError)
    return false
  }
  const previousRole =
    (current.user.app_metadata as { role?: unknown } | null)?.role ?? null

  const { error: authError } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { role },
  })
  if (authError) {
    console.error('Failed to update auth role claim', authError)
    return false
  }

  const { error: profileError } = await admin
    .from('profiles')
    .update({ role })
    .eq('id', userId)
  if (profileError) {
    console.error('Failed to update profile role', profileError)
    const { error: rollbackError } = await admin.auth.admin.updateUserById(
      userId,
      { app_metadata: { role: previousRole } },
    )
    if (rollbackError) {
      console.error('Failed to restore previous auth role claim', {
        userId,
        previousRole,
        rollbackError,
      })
    }
    return false
  }
  return true
}
