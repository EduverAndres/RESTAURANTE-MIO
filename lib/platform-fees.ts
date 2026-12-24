import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { PlatformFees } from '@/lib/validations/admin'
import type { Database } from '@/types/database'

/**
 * The two fees an admin sets in /admin/tarifas. `null` when they cannot be
 * read: the caller then words its copy conditionally, or quotes 0 and lets the
 * check against the stamped order stop a surprise.
 */
export async function fetchPlatformFees(
  supabase: SupabaseClient<Database>,
): Promise<PlatformFees | null> {
  const { data, error } = await supabase
    .from('platform_settings')
    .select('service_fee, courier_fee')
    .maybeSingle()
  if (error || !data) {
    console.error('Failed to read platform fees', error)
    return null
  }
  return {
    serviceFee: Number(data.service_fee),
    courierFee: Number(data.courier_fee),
  }
}
