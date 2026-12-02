import { NextResponse, type NextRequest } from 'next/server'
import { requestOrigin } from '@/lib/http/request-origin'
import { logger } from '@/lib/log/logger'
import { siteUrl } from '@/lib/site-url'
import { createClient } from '@/lib/supabase/server'
import { deletePushSubscriptionSchema } from '@/lib/validations/push'

/**
 * The push endpoint of the browser signing out, when the sign-out form sent
 * one (`components/auth/sign-out-form.tsx`). Anything else — no body, a body
 * that is not a form, a value that is not a URL — means there is nothing to
 * forget.
 */
async function pushEndpointOf(request: NextRequest): Promise<string | null> {
  try {
    const form = await request.formData()
    const parsed = deletePushSubscriptionSchema.safeParse({
      endpoint: form.get('push_endpoint'),
    })
    return parsed.success ? parsed.data.endpoint : null
  } catch {
    return null
  }
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()

  // This browser stops getting the account's notifications: a shared phone
  // or a shop's tablet kept showing the previous user's orders after they
  // signed out. Deleted while the session still exists (RLS: own rows), and
  // only this endpoint — the account's other devices keep theirs.
  const endpoint = await pushEndpointOf(request)
  if (endpoint) {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (user) {
      const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', user.id)
        .eq('endpoint', endpoint)
      if (error) logger.warn('auth.sign_out.push_delete_failed', {}, error)
    }
  }

  // Revokes this session in Supabase Auth (not just this browser's cookies),
  // and the server client clears the auth cookies on the response.
  //
  // Only this one: supabase-js defaults to `scope: 'global'`, which ends
  // every session of the account on every device. The other browsers kept
  // looking signed in until their next server request, often a live refresh
  // (a store answering a reservation), and then landed on the login page.
  await supabase.auth.signOut({ scope: 'local' })
  // The site's own origin (see lib/site-url): never a stale or foreign host.
  const origin = requestOrigin(request.headers, siteUrl())
  // 303 turns the POST into a GET on the landing page.
  const response = NextResponse.redirect(new URL('/', origin), 303)
  response.headers.set('Cache-Control', 'no-store')
  return response
}
